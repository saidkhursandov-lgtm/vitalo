import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { CartReminderService } from '../src/cart/cart-reminder.service';
import { renderNotification } from '../src/notifications/notification-templates';
import { PrismaService } from '../src/prisma/prisma.service';
import { archiveTestProducts, bearer, createTestApp, createTestProduct, loginCustomer, seededAddresses, setStock } from './helpers';

const HOUR = 3_600_000;
/** 12:00 in Tashkent */
const NOW = new Date('2027-04-12T07:00:00Z');

/** «Довести до заказа»: a reminder about a cart left without an order. */
describe('Cart reminder (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: CartReminderService;
  let addr: Awaited<ReturnType<typeof seededAddresses>>;
  let tg = 847_000_000 + (Date.now() % 100_000) * 10;
  const http = () => request(app.getHttpServer());

  async function customer(language: 'ru' | 'uz' = 'ru') {
    const token = await loginCustomer(app, ++tg);
    const user = await prisma.users.update({ where: { telegram_user_id: BigInt(tg) }, data: { language } });
    return { token, user };
  }

  /** A cart with these products, last changed `hoursAgo` before NOW. */
  async function cart(userId: string, productIds: string[], hoursAgo: number) {
    const at = new Date(NOW.getTime() - hoursAgo * HOUR);
    const c = (await prisma.carts.findFirst({ where: { user_id: userId, status: 'active' } })) ?? (await prisma.carts.create({ data: { user_id: userId } }));
    for (const product_id of productIds)
      await prisma.cart_items.create({ data: { cart_id: c.id, product_id, qty: 1, unit_price_snapshot_uzs: 50_000n, created_at: at, updated_at: at } });
    return c;
  }

  const reminders = (userId: string) => prisma.notifications.findMany({ where: { user_id: userId, template: 'cart.reminder' } });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    job = app.get(CartReminderService);
    addr = await seededAddresses(prisma);
  });
  afterAll(async () => {
    await archiveTestProducts(prisma);
    await app.close();
  });

  it('a cart left 2 hours ago gets one reminder with the products, the cart button and support; never twice', async () => {
    const { user } = await customer('ru');
    const a = await createTestProduct(prisma, { price: 50_000, stock: 5, name: 'Корзина тест А' });
    const b = await createTestProduct(prisma, { price: 50_000, stock: 5, name: 'Корзина тест Б' });
    const c = await createTestProduct(prisma, { price: 50_000, stock: 5, name: 'Корзина тест В' });
    await cart(user.id, [a.id, b.id, c.id], 2);

    await job.run(NOW);
    const [n, ...rest] = await reminders(user.id);
    expect(rest).toHaveLength(0);
    expect(n.kind).toBe('service');
    expect(n.category).toBeNull(); // bot only, not the Mini App centre
    const payload = n.payload as { open_path: string; open_button: string; product: string };
    expect(payload).toMatchObject({ open_path: '/cart', open_button: 'cart' });
    expect(payload.product).toBe('«Корзина тест А», «Корзина тест Б» и ещё 1');
    expect(renderNotification('cart.reminder', n.payload as never)).toContain('Корзина сохранена');

    await job.run(new Date(NOW.getTime() + HOUR));
    expect(await reminders(user.id)).toHaveLength(1);
  });

  it('too fresh, too old, at night, out of stock, a test customer: no reminder', async () => {
    const p = await createTestProduct(prisma, { price: 50_000, stock: 5, name: 'Корзина тест Г' });
    const fresh = await customer();
    await cart(fresh.user.id, [p.id], 0.5);
    const old = await customer();
    await cart(old.user.id, [p.id], 80);
    const tester = await customer();
    await prisma.users.update({ where: { id: tester.user.id }, data: { is_test: true } });
    await cart(tester.user.id, [p.id], 2);
    const gone = await customer();
    const empty = await createTestProduct(prisma, { price: 50_000, stock: 1, name: 'Корзина тест Д' });
    await setStock(prisma, empty.id, 0);
    await cart(gone.user.id, [empty.id], 2);

    await job.run(new Date('2027-04-12T20:00:00Z')); // 01:00 in Tashkent
    await job.run(NOW);
    for (const u of [fresh, old, tester, gone]) expect(await reminders(u.user.id)).toHaveLength(0);
  });

  it('an order after the cart change, or a reminder in the last 7 days: no reminder', async () => {
    const p = await createTestProduct(prisma, { price: 60_000, stock: 10, name: 'Корзина тест Е' });
    const buyer = await customer('uz');
    await cart(buyer.user.id, [p.id], 3);
    const order = await http()
      .post('/api/orders')
      .set(bearer(buyer.token))
      .set('Idempotency-Key', randomUUID())
      .send({ source: 'buy_now', buy_now: { product_id: p.id, qty: 1 }, recipient_name: 'Тест Корзина', recipient_phone: '90 765-43-29', ...addr.samarkand, address_text: 'ул. Тестовая, 1', payment_method: 'card_transfer' })
      .expect(201);
    // the order came an hour after the cart change at NOW − 3 h
    await prisma.orders.update({ where: { id: order.body.id ?? order.body.order?.id }, data: { created_at: new Date(NOW.getTime() - HOUR) } });
    await job.run(NOW);
    expect(await reminders(buyer.user.id)).toHaveLength(0);

    const again = await customer('uz');
    const c = await cart(again.user.id, [p.id], 2);
    await job.run(NOW);
    const [first] = await reminders(again.user.id);
    expect((first.payload as { product: string }).product).toBe('«Корзина тест Е»');
    expect(renderNotification('cart.reminder', first.payload as never)).toContain('savatingizda');
    // a new change of the cart three days later: still inside the 7 days, no second message
    const later = new Date(NOW.getTime() + 72 * HOUR);
    await prisma.cart_items.updateMany({ where: { cart_id: c.id }, data: { qty: 2, updated_at: new Date(later.getTime() - 2 * HOUR) } });
    await prisma.notifications.update({ where: { id: first.id }, data: { created_at: NOW } });
    await job.run(later);
    expect(await reminders(again.user.id)).toHaveLength(1);
  });
});
