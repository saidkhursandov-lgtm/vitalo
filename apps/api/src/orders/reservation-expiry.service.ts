import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { isTashkentWorkingHours, tashkentDateString } from '../common/tashkent';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemErrorsService } from '../notifications/system-errors';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { PAYME_TX_TIMEOUT_MS } from '../payments/payme/payme-config';
import { CLICK_PREPARE_HOLD_MS } from '../payments/click/click-config';

const BATCH = 100;
const COD_REMINDER_HOURS = 3;
const DAY_MS = 24 * 3600_000;
/** «Не отправлены» goes out from 10:00 Tashkent (05:00 UTC). */
const NOT_SHIPPED_FROM_UTC_HOUR = 5;

/**
 * Background job (every minute): cancels unpaid orders whose reservation expired and releases stock.
 * Orders where the customer pressed "Я оплатил" are NOT auto-cancelled: money may already be on the
 * way, so they wait for the manager (the open bank_transfer_check task).
 * Safe to run on several API instances at once: each order is re-checked under its row lock.
 */
@Injectable()
export class ReservationExpiryService {
  private readonly logger = new Logger(ReservationExpiryService.name);
  private running = false;
  private notShippedDay: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: OrderLifecycleService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly errors: SystemErrorsService,
  ) {}

  @Interval('reservation-expiry', 60_000)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const reminded = await this.remindOnce();
      if (reminded) this.logger.log(`Payment reminder for ${reminded} order(s)`);
      const overdue = await this.remindStaffOnce();
      if (overdue) this.logger.log(`Payment check overdue: staff reminded about ${overdue} order(s)`);
      const codOverdue = await this.remindCodOnce();
      if (codOverdue) this.logger.log(`Cash on delivery not confirmed: staff reminded about ${codOverdue} order(s)`);
      const notShipped = await this.remindNotShippedOnce();
      if (notShipped) this.logger.log(`Orders not handed over: ${notShipped} staff message(s)`);
      const cancelled = await this.runOnce();
      if (cancelled) this.logger.log(`Cancelled ${cancelled} expired order(s)`);
      await this.prisma.idempotency_keys.deleteMany({ where: { expires_at: { lt: new Date() } } });
    } catch (e) {
      this.logger.error('Reservation expiry failed', e as Error);
      await this.errors.record({ level: 'error', service: 'orders', message: `Reservation job failed: ${(e as Error).message}`, context: { job: 'reservation-expiry' } });
    } finally {
      this.running = false;
    }
  }

  /**
   * D3: "Заказ №… ждёт оплаты до …" N hours (settings, default 3) before the automatic cancellation.
   * Only unpaid orders without «Я оплатил(а)», at most once per order (payment_reminder_sent_at).
   * Returns how many reminders were queued. Exposed for tests and manual runs.
   */
  async remindOnce(now = new Date()): Promise<number> {
    const hours = Number(await this.settings.getOrDefault('payment_reminder_hours')) || 3;
    const until = new Date(now.getTime() + hours * 3600_000);
    const candidates = await this.prisma.orders.findMany({
      where: {
        status: { in: ['new', 'awaiting_payment'] },
        payment_status: 'payment_pending',
        payment_reminder_sent_at: null,
        reserved_until: { gt: now, lte: until },
        payments: { none: { manual: { some: { customer_confirmed_at: { not: null } } } } },
      },
      select: { id: true },
      orderBy: { reserved_until: 'asc' },
      take: BATCH,
    });
    let sent = 0;
    for (const { id } of candidates) {
      const queued = await this.prisma.$transaction(async (tx) => {
        const order = await this.lifecycle.lockOrder(tx, id);
        const reported = await tx.manual_payment_confirmations.count({ where: { payment: { order_id: id }, customer_confirmed_at: { not: null } } });
        const fresh = await tx.orders.findUniqueOrThrow({ where: { id }, select: { payment_reminder_sent_at: true } });
        const due =
          (order.status === 'new' || order.status === 'awaiting_payment') &&
          order.payment_status === 'payment_pending' &&
          !fresh.payment_reminder_sent_at &&
          reported === 0;
        if (!due) return false;
        await this.notifications.paymentReminder(tx, id);
        await tx.orders.update({ where: { id }, data: { payment_reminder_sent_at: now } });
        return true;
      });
      if (queued) sent++;
    }
    return sent;
  }

  /**
   * Stage 0.2: the customer pressed «Я оплатил(а)», and the payment is still unconfirmed after N hours
   * (settings, default 3) -> one message to admins and managers. The order is not cancelled and its
   * reservation is not touched. At most once per order (payment_check_reminder_sent_at), re-checked under the
   * order row lock, so repeated runs and several API instances never queue it twice.
   * Returns how many orders got a reminder. Exposed for tests and manual runs.
   */
  async remindStaffOnce(now = new Date()): Promise<number> {
    const hours = Number(await this.settings.getOrDefault('payment_check_reminder_hours')) || 3;
    const reportedBefore = new Date(now.getTime() - hours * 3600_000);
    const candidates = await this.prisma.orders.findMany({
      where: {
        status: { in: ['new', 'awaiting_payment'] },
        payment_status: 'payment_pending',
        payment_check_reminder_sent_at: null,
        payments: { some: { status: 'payment_pending', manual: { some: { customer_confirmed_at: { lte: reportedBefore } } } } },
      },
      select: { id: true },
      orderBy: { created_at: 'asc' },
      take: BATCH,
    });
    let sent = 0;
    for (const { id } of candidates) {
      const queued = await this.prisma.$transaction(async (tx) => {
        const order = await this.lifecycle.lockOrder(tx, id);
        const fresh = await tx.orders.findUniqueOrThrow({ where: { id }, select: { payment_check_reminder_sent_at: true } });
        const first = await tx.manual_payment_confirmations.findFirst({
          where: { payment: { order_id: id, status: 'payment_pending' }, customer_confirmed_at: { not: null } },
          orderBy: { customer_confirmed_at: 'asc' },
          select: { customer_confirmed_at: true },
        });
        const reportedAt = first?.customer_confirmed_at ?? null;
        const due =
          (order.status === 'new' || order.status === 'awaiting_payment') &&
          order.payment_status === 'payment_pending' &&
          !fresh.payment_check_reminder_sent_at &&
          reportedAt !== null &&
          reportedAt <= reportedBefore;
        if (!due) return false;
        await this.notifications.paymentCheckOverdue(tx, id, Math.floor((now.getTime() - reportedAt.getTime()) / 3600_000));
        await tx.orders.update({ where: { id }, data: { payment_check_reminder_sent_at: now } });
        return true;
      });
      if (queued) sent++;
    }
    return sent;
  }

  /**
   * Release 1 (D-18): a «Оплата при получении» order has no deadline and is never cancelled automatically. If the
   * manager has not confirmed it 3 hours after it was placed, admins and managers get one reminder — only during
   * working hours (8:00–22:00 Tashkent); an order whose 3 hours end at night is reminded at 8:00. At most once per
   * order (payment_check_reminder_sent_at, re-checked under the order row lock). Returns how many orders were reminded.
   */
  async remindCodOnce(now = new Date()): Promise<number> {
    if (!isTashkentWorkingHours(now)) return 0;
    const placedBefore = new Date(now.getTime() - COD_REMINDER_HOURS * 3600_000);
    const candidates = await this.prisma.orders.findMany({
      where: {
        status: 'new',
        payment_status: 'payment_pending',
        payment_check_reminder_sent_at: null,
        created_at: { lte: placedBefore },
        payments: { some: { status: 'payment_pending', method: { code: 'cod' } } },
      },
      select: { id: true },
      orderBy: { created_at: 'asc' },
      take: BATCH,
    });
    let sent = 0;
    for (const { id } of candidates) {
      const queued = await this.prisma.$transaction(async (tx) => {
        const order = await this.lifecycle.lockOrder(tx, id);
        const fresh = await tx.orders.findUniqueOrThrow({ where: { id }, select: { payment_check_reminder_sent_at: true, created_at: true } });
        const due = order.status === 'new' && order.payment_status === 'payment_pending' && !fresh.payment_check_reminder_sent_at && fresh.created_at <= placedBefore;
        if (!due) return false;
        await this.notifications.codConfirmOverdue(tx, id, Math.floor((now.getTime() - fresh.created_at.getTime()) / 3600_000));
        await tx.orders.update({ where: { id }, data: { payment_check_reminder_sent_at: now } });
        return true;
      });
      if (queued) sent++;
    }
    return sent;
  }

  /**
   * Delivery, stage 1: orders paid (or confirmed, cash on delivery) more than 24 hours ago and still not handed over —
   * one summary a day to admins, managers and the warehouse, 10:00–22:00 Tashkent. Orders waiting for a «под заказ»
   * line are left out until it arrives (they have their own overdue reminder); test orders too.
   * Returns how many messages were queued. Exposed for tests and manual runs.
   */
  async remindNotShippedOnce(now = new Date()): Promise<number> {
    if (!isTashkentWorkingHours(now) || now.getUTCHours() < NOT_SHIPPED_FROM_UTC_HOUR) return 0;
    const day = tashkentDateString(now);
    if (this.notShippedDay === day) return 0; // already sent by this instance; the dedup key covers the others
    const rows = await this.prisma.orders.findMany({
      where: {
        status: { in: ['paid', 'picking'] },
        is_test: false,
        items: { none: { source: 'cross_border', arrived_at: null } },
        history: { some: { to_status: 'paid', created_at: { lte: new Date(now.getTime() - DAY_MS) } } },
      },
      select: {
        order_number: true,
        region: { select: { name_ru: true } },
        city: { select: { name_ru: true } },
        items: { select: { arrived_at: true } },
        history: { where: { to_status: 'paid' }, orderBy: { created_at: 'desc' }, take: 1, select: { created_at: true } },
      },
    });
    const waiting = rows
      .map((o) => {
        // an order with goods «под заказ» can go only since its last line arrived
        const since = Math.max(o.history[0].created_at.getTime(), ...o.items.map((i) => i.arrived_at?.getTime() ?? 0));
        return { order_number: o.order_number, place: `${o.region.name_ru}, ${o.city.name_ru}`, days: Math.floor((now.getTime() - since) / DAY_MS) };
      })
      .filter((o) => o.days >= 1)
      .sort((a, b) => b.days - a.days);
    if (!waiting.length) return 0;
    const sent = await this.notifications.notShippedSummary(this.prisma, day, waiting);
    this.notShippedDay = day;
    return sent;
  }

  /** Returns how many orders were cancelled. Exposed for tests and manual runs. */
  async runOnce(now = new Date()): Promise<number> {
    const candidates = await this.prisma.orders.findMany({
      where: {
        status: { in: ['new', 'awaiting_payment'] },
        payment_status: 'payment_pending',
        reserved_until: { lt: now },
        payments: { none: { manual: { some: { customer_confirmed_at: { not: null } } } } },
        // Payme holds the customer's money (CreateTransaction) and is about to confirm or cancel it: wait for it
        // (at most 12 hours, then Payme's own rule cancels the transaction)
        payme_txs: { none: { state: 1, created_at: { gt: new Date(now.getTime() - PAYME_TX_TIMEOUT_MS) } } },
        // Click has prepared a payment (Prepare) and its Complete is coming in a few minutes: wait for it (30 min at most)
        click_txs: { none: { state: 0, created_at: { gt: new Date(now.getTime() - CLICK_PREPARE_HOLD_MS) } } },
      },
      select: { id: true },
      orderBy: { reserved_until: 'asc' },
      take: BATCH,
    });

    let cancelled = 0;
    for (const { id } of candidates) {
      const result = await this.prisma.$transaction(async (tx) => {
        const order = await this.lifecycle.lockOrder(tx, id);
        // Re-check under the lock: it may have been paid, cancelled or reported as paid meanwhile.
        const reported =
          (await tx.manual_payment_confirmations.count({
            where: { payment: { order_id: id }, customer_confirmed_at: { not: null } },
          })) +
          (await tx.payme_transactions.count({ where: { order_id: id, state: 1, created_at: { gt: new Date(now.getTime() - PAYME_TX_TIMEOUT_MS) } } })) +
          (await tx.click_transactions.count({ where: { order_id: id, state: 0, created_at: { gt: new Date(now.getTime() - CLICK_PREPARE_HOLD_MS) } } }));
        const stillExpired =
          (order.status === 'new' || order.status === 'awaiting_payment') &&
          order.payment_status === 'payment_pending' &&
          order.reserved_until !== null &&
          order.reserved_until < now &&
          reported === 0;
        if (!stillExpired) return 'skipped';
        return this.lifecycle.cancelUnpaid(tx, order, { type: 'system', id: null }, 'Reservation expired: not paid in time');
      });
      if (result === 'cancelled') cancelled++;
    }
    return cancelled;
  }
}
