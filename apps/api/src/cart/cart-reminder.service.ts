import { Injectable, Logger, Module } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { isTashkentWorkingHours } from '../common/tashkent';
import { availableQty } from '../catalog/product.mapper';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SETTING_DEFAULTS, SETTING_KEYS, supportLink } from '../settings/settings.service';
import { productTitle } from '../waitlist/waitlist';

const HOUR_MS = 3_600_000;
/** The cart is «left» this long after the last change. */
export const CART_REMINDER_AFTER_HOURS = 1;
/** Older carts are not reminded about (the customer has moved on). */
export const CART_REMINDER_MAX_HOURS = 72;
/** At most one cart reminder per customer in this many days. */
export const CART_REMINDER_EVERY_DAYS = 7;
/** Names shown in the message; the rest is «и ещё N». */
const NAMES = 2;

export const cartDedupKey = (cartId: string, changedAt: Date) => `cart.reminder:${cartId}:${changedAt.getTime()}`;

/**
 * «Довести до заказа»: the customer put things in the cart and left without an order. One message in the daytime,
 * 1–72 hours after the last change of the cart, with «Открыть корзину» and «Написать в поддержку».
 * Not sent: nothing in the cart is in stock, the customer ordered after the change, a test or blocked customer,
 * or a cart reminder already went to them in the last 7 days. A service message about their own cart (not a promo).
 */
@Injectable()
export class CartReminderService {
  private readonly logger = new Logger(CartReminderService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Interval('cart-reminder', 10 * 60_000)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.run();
      if (n) this.logger.log(`Cart reminders: ${n} queued`);
    } catch (e) {
      this.logger.error('Cart reminders failed', e as Error);
    } finally {
      this.running = false;
    }
  }

  async run(now = new Date()): Promise<number> {
    if (!isTashkentWorkingHours(now)) return 0;
    const newest = new Date(now.getTime() - CART_REMINDER_AFTER_HOURS * HOUR_MS);
    const oldest = new Date(now.getTime() - CART_REMINDER_MAX_HOURS * HOUR_MS);
    const carts = await this.prisma.carts.findMany({
      where: {
        status: 'active',
        items: { some: { updated_at: { gte: oldest } } },
        user: { status: 'active', is_test: false, deleted_at: null },
      },
      select: {
        id: true,
        user_id: true,
        user: { select: { telegram_user_id: true, language: true } },
        items: {
          orderBy: { created_at: 'asc' },
          select: {
            updated_at: true,
            product: {
              select: { status: true, name_ru: true, name_uz: true, short_name_ru: true, short_name_uz: true, inventory: { select: { actual_qty: true, reserved_qty: true } } },
            },
          },
        },
      },
    });
    if (!carts.length) return 0;
    const support = (await this.prisma.settings.findUnique({ where: { key: SETTING_KEYS.supportContact } }))?.value as string | undefined;
    const supportUrl = supportLink(support ?? SETTING_DEFAULTS.support_contact);

    let queued = 0;
    for (const c of carts) {
      const changedAt = new Date(Math.max(...c.items.map((i) => i.updated_at.getTime())));
      if (changedAt > newest || changedAt < oldest) continue;
      const sellable = c.items.filter((i) => i.product.status === 'active' && availableQty(i.product.inventory) > 0);
      if (!sellable.length) continue;
      // ordered after the last change (any order, even a cancelled one: they know the way to the checkout)
      if (await this.prisma.orders.count({ where: { user_id: c.user_id, created_at: { gte: changedAt } } })) continue;
      const recent = await this.prisma.notifications.count({
        where: { user_id: c.user_id, template: 'cart.reminder', created_at: { gte: new Date(now.getTime() - CART_REMINDER_EVERY_DAYS * 24 * HOUR_MS) } },
      });
      if (recent) continue;

      const lang = c.user.language === 'uz' ? 'uz' : 'ru';
      const names = sellable.slice(0, NAMES).map((i) => `«${productTitle(i.product, lang)}»`);
      const more = sellable.length - names.length;
      const product = more > 0 ? `${names.join(', ')} ${lang === 'uz' ? `va yana ${more} ta` : `и ещё ${more}`}` : names.join(', ');
      const ok = await this.notifications.toCustomer(this.prisma, {
        userId: c.user_id,
        chatId: c.user.telegram_user_id,
        template: 'cart.reminder',
        payload: { order_number: '', lang, product, open_path: '/cart', open_button: 'cart', ...(supportUrl && { support_url: supportUrl }) },
        dedupKey: cartDedupKey(c.id, changedAt),
      });
      if (ok) {
        queued++;
        await this.prisma.analytics_events.create({ data: { user_id: c.user_id, event: 'cart_reminder_sent', props: { cart_id: c.id, items: sellable.length } } });
      }
    }
    return queued;
  }
}

@Module({ providers: [CartReminderService], exports: [CartReminderService] })
export class CartReminderModule {}
