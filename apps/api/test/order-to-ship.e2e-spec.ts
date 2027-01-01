import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { renderNotification } from '../src/notifications/notification-templates';
import { OrderLifecycleService } from '../src/orders/order-lifecycle.service';
import { ReservationExpiryService } from '../src/orders/reservation-expiry.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { archiveTestProducts, bearer, createTestApp, createTestProduct, loginCustomer, loginStaff, seededAddresses } from './helpers';

const PII = { name: 'Получатель Тайный', phone: '+998935550177', address: 'ул. Скрытая, дом 9' };

describe('Delivery, stage 1: «пора отправлять» and the daily «не отправлены» (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: ReservationExpiryService;
  let addr: Awaited<ReturnType<typeof seededAddresses>>;
  let manager: string;
  let tg = 986_000_000 + (Date.now() % 100_000) * 10;
  const http = () => request(app.getHttpServer());

  async function order(): Promise<{ id: string; number: string }> {
    const token = await loginCustomer(app, ++tg);
    const p = await createTestProduct(prisma, { price: 60_000, stock: 5 });
    const body = { source: 'buy_now', buy_now: { product_id: p.id, qty: 2 }, recipient_name: PII.name, recipient_phone: PII.phone, ...addr.tashkent, address_text: PII.address, payment_method: 'bank_transfer' };
    const res = await http().post('/api/orders').set(bearer(token)).set('Idempotency-Key', randomUUID()).send(body).expect(201);
    return { id: res.body.id, number: res.body.order_number };
  }
  const confirm = (id: string) => http().post(`/api/staff/orders/${id}/confirm-payment`).set(bearer(manager)).send({}).expect(200);
  const toShip = async (number: string) =>
    prisma.notifications.findMany({ where: { template: 'staff.order_to_ship', payload: { path: ['order_number'], equals: number } }, include: { staff: true } });
  const rolesOf = (rows: { staff: { role: string } | null }[]) => [...new Set(rows.map((r) => r.staff!.role))].sort();
  const paidAt = (id: string, at: string) => prisma.order_status_history.updateMany({ where: { order_id: id, to_status: 'paid' }, data: { created_at: new Date(at) } });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    jobs = app.get(ReservationExpiryService);
    addr = await seededAddresses(prisma);
    manager = await loginStaff(app, 222_222_222);
  });
  afterAll(async () => {
    await archiveTestProducts(prisma);
    await app.close();
  });

  it('a manager confirms the transfer: only the warehouse is told; a second click tells nobody again', async () => {
    const o = await order();
    expect(await toShip(o.number)).toHaveLength(0);
    await confirm(o.id);
    await confirm(o.id);
    const rows = await toShip(o.number);
    expect(rolesOf(rows)).toEqual(['warehouse']);
    expect(new Set(rows.map((r) => r.staff_user_id)).size).toBe(rows.length);
    const text = renderNotification('staff.order_to_ship', rows[0].payload as never);
    expect(text).toContain(`Заказ ${o.number} оплачен`);
    expect(text).toContain('× 2');
    for (const v of Object.values(PII)) expect(JSON.stringify(rows[0].payload) + text).not.toContain(v);
  });

  it('an online payment: admins, managers and the warehouse are told', async () => {
    const o = await order();
    const lifecycle = app.get(OrderLifecycleService);
    const payment = await prisma.payments.findFirstOrThrow({ where: { order_id: o.id } });
    for (let i = 0; i < 2; i++) await prisma.$transaction(async (tx) => lifecycle.confirmOnlinePayment(tx, await lifecycle.lockOrder(tx, o.id), payment.id));
    const rows = await toShip(o.number);
    expect(rolesOf(rows)).toEqual(['admin', 'manager', 'warehouse']);
    expect(new Set(rows.map((r) => r.staff_user_id)).size).toBe(rows.length);
  });

  it('the daily summary: after 24 hours, from 10:00 Tashkent, once a day, until the order is handed over', async () => {
    const o = await order();
    await confirm(o.id);
    await paidAt(o.id, '2024-03-04T06:00:00Z');
    const summaries = async (day: string) =>
      (await prisma.notifications.findMany({ where: { template: 'staff.orders_not_shipped', dedup_key: { startsWith: `not-shipped:${day}:` } }, include: { staff: true } }));
    const mentions = async (day: string) => (await summaries(day)).filter((r) => (r.payload as { items: string }).items.includes(o.number));

    await jobs.remindNotShippedOnce(new Date('2024-03-05T05:30:00Z')); // 23.5 hours
    expect(await mentions('2024-03-05')).toHaveLength(0);
    expect(await jobs.remindNotShippedOnce(new Date('2024-03-06T04:59:00Z'))).toBe(0); // 09:59
    expect(await jobs.remindNotShippedOnce(new Date('2024-03-06T05:00:00Z'))).toBeGreaterThan(0); // 10:00
    expect(await jobs.remindNotShippedOnce(new Date('2024-03-06T09:00:00Z'))).toBe(0); // the same day
    const rows = await mentions('2024-03-06');
    expect(rolesOf(rows)).toEqual(['admin', 'manager', 'warehouse']);
    expect(renderNotification('staff.orders_not_shipped', rows[0].payload as never)).toMatch(new RegExp(`${o.number} — .+, ждёт 1 день`));

    await prisma.orders.update({ where: { id: o.id }, data: { status: 'handed_to_delivery' } });
    await jobs.remindNotShippedOnce(new Date('2024-03-07T06:00:00Z'));
    expect(await mentions('2024-03-07')).toHaveLength(0);
  });

  it('an order waiting for goods «под заказ» is not in the summary until they arrive', async () => {
    const o = await order();
    await confirm(o.id);
    await paidAt(o.id, '2024-04-01T06:00:00Z');
    await prisma.order_items.updateMany({ where: { order_id: o.id }, data: { source: 'cross_border' } });
    const listed = async (day: string) =>
      (await prisma.notifications.findMany({ where: { template: 'staff.orders_not_shipped', dedup_key: { startsWith: `not-shipped:${day}:` } } })).some((r) => (r.payload as { items: string }).items.includes(o.number));
    await jobs.remindNotShippedOnce(new Date('2024-04-10T06:00:00Z'));
    expect(await listed('2024-04-10')).toBe(false);
    await prisma.order_items.updateMany({ where: { order_id: o.id }, data: { arrived_at: new Date('2024-04-10T07:00:00Z') } });
    await jobs.remindNotShippedOnce(new Date('2024-04-11T06:00:00Z')); // arrived 23 hours ago
    expect(await listed('2024-04-11')).toBe(false);
    await jobs.remindNotShippedOnce(new Date('2024-04-12T06:00:00Z'));
    expect(await listed('2024-04-12')).toBe(true);
  });
});
