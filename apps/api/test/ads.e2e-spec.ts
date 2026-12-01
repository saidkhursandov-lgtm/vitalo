import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { archiveTestProducts, bearer, createTestApp, createTestProduct, loginStaff, makeInitData, seededAddresses } from './helpers';
import { TEST_ENV } from './test-env';

/** #180 «Реклама»: ad links t.me/<bot>?start=ad_<code>, the first ad of a customer and the report. */
describe('Ad links and the ads report (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let warehouse: string;
  let addr: Awaited<ReturnType<typeof seededAddresses>>;
  const http = () => request(app.getHttpServer());
  const touch = (tg: number, source: string) => http().post(`/api/internal/bot/users/${tg}/ad-touch`).set('x-bot-secret', TEST_ENV.BOT_API_SECRET).send({ source });
  const login = async (tg: number, startParam?: string) =>
    (await http().post('/api/auth/telegram').send({ initData: makeInitData({ id: tg, first_name: `Ad${tg}` }), ...(startParam && { start_param: startParam }) }).expect(200)).body.token as string;
  const report = async (days = 30) => (await http().get(`/api/staff/ads?days=${days}`).set(bearer(admin)).expect(200)).body.rows as { source: string; starts: number; opened_shop: number; orders: number; paid_orders: number; paid_uzs: number; link: string | null; product: unknown }[];
  const row = async (source: string) => (await report()).find((r) => r.source === source);
  const appOpen = (token: string) => http().post('/api/analytics/events').set(bearer(token)).send({ event: 'app_open' }).expect(202);

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    addr = await seededAddresses(prisma);
    admin = await loginStaff(app, 222_222_221);
    warehouse = await loginStaff(app, 222_222_223);
  });
  afterAll(async () => {
    await archiveTestProducts(prisma);
    await app.close();
  });

  it('a link is made in the admin; the bot gets its product; wrong codes and duplicates are refused', async () => {
    const p = await createTestProduct(prisma, { price: 50_000, stock: 5 });
    const made = (await http().post('/api/staff/ads/links').set(bearer(admin)).send({ code: 'E2E-Reel-1', name: 'Reels тест', product_id: p.id }).expect(201)).body;
    expect(made).toEqual({ code: 'e2e-reel-1', link: `https://t.me/${TEST_ENV.TELEGRAM_BOT_USERNAME}?start=ad_e2e-reel-1` });
    await http().post('/api/staff/ads/links').set(bearer(admin)).send({ code: 'e2e-reel-1', name: 'Ещё раз' }).expect(409);
    await http().post('/api/staff/ads/links').set(bearer(admin)).send({ code: 'плохой код', name: 'x1' }).expect(400);
    await http().post('/api/staff/ads/links').set(bearer(warehouse)).send({ code: 'e2e-wh', name: 'Склад' }).expect(403);
    await http().get('/api/staff/ads').set(bearer(warehouse)).expect(403);

    const fresh = await prisma.products.findUniqueOrThrow({ where: { id: p.id } });
    expect((await touch(970_000_001, 'e2e-reel-1').expect(200)).body).toEqual({ saved: true, product: fresh.slug ?? fresh.id });
    // a hand-made code without a row still counts, and opens the shop's home screen
    expect((await touch(970_000_001, 'e2e-hand').expect(200)).body).toEqual({ saved: true, product: null });
    await touch(970_000_001, 'BAD CODE').expect(400);
    await http().post('/api/internal/bot/users/970000001/ad-touch').send({ source: 'e2e-reel-1' }).expect(401);
  });

  it('the first ad wins: the customer keeps it after a later ad', async () => {
    await touch(970_000_002, 'e2e-first').expect(200);
    await touch(970_000_002, 'e2e-second').expect(200);
    await login(970_000_002, 'ad_e2e-second');
    const u = await prisma.users.findUniqueOrThrow({ where: { telegram_user_id: 970_000_002n } });
    expect(u.ad_source).toBe('e2e-first');
  });

  it('a direct Mini App link (startapp=ad_…) counts as a touch and gives the customer the ad', async () => {
    await login(970_000_003, 'ad_e2e-direct');
    expect((await prisma.users.findUniqueOrThrow({ where: { telegram_user_id: 970_000_003n } })).ad_source).toBe('e2e-direct');
    expect(await prisma.ad_touches.count({ where: { telegram_user_id: 970_000_003n, source: 'e2e-direct', via: 'miniapp' } })).toBe(1);
    // the same login again does not add a second touch
    await login(970_000_003, 'ad_e2e-direct');
    expect(await prisma.ad_touches.count({ where: { telegram_user_id: 970_000_003n } })).toBe(1);
  });

  it('a referral code or garbage in start_param is not an ad; a login never fails because of it', async () => {
    await login(970_000_004, 'FRIEND_42');
    await login(970_000_004, 'ad_');
    expect((await prisma.users.findUniqueOrThrow({ where: { telegram_user_id: 970_000_004n } })).ad_source).toBeNull();
  });

  it('an existing customer who presses an ad link gets that ad at once (no new login needed)', async () => {
    await login(970_000_005);
    await touch(970_000_005, 'e2e-return').expect(200);
    expect((await prisma.users.findUniqueOrThrow({ where: { telegram_user_id: 970_000_005n } })).ad_source).toBe('e2e-return');
  });

  it('the report: starts, opened shop, orders and paid orders of the ad customers; test orders are left out', async () => {
    await http().post('/api/staff/ads/links').set(bearer(admin)).send({ code: 'e2e-report', name: 'Отчёт' }).expect(201);
    // three people press «Start», two open the shop, one orders, the manager confirms the payment
    for (const tg of [970_000_011, 970_000_012, 970_000_013]) await touch(tg, 'e2e-report').expect(200);
    await touch(970_000_011, 'e2e-report').expect(200); // twice the same person = one start
    const buyer = await login(970_000_011, 'ad_e2e-report');
    const looker = await login(970_000_012, 'ad_e2e-report');
    await appOpen(buyer);
    await appOpen(looker);

    const p = await createTestProduct(prisma, { price: 90_000, stock: 10 });
    const body = { source: 'buy_now', buy_now: { product_id: p.id, qty: 1 }, recipient_name: 'Тест Реклама', recipient_phone: '90 123-45-67', ...addr.samarkand, address_text: 'ул. Тестовая, 1', payment_method: 'card_transfer' };
    const order = (await http().post('/api/orders').set(bearer(buyer)).set('Idempotency-Key', randomUUID()).send(body).expect(201)).body;
    const second = (await http().post('/api/orders').set(bearer(buyer)).set('Idempotency-Key', randomUUID()).send(body).expect(201)).body;
    await prisma.orders.update({ where: { id: second.id }, data: { is_test: true } });

    let r = await row('e2e-report');
    expect(r).toMatchObject({ starts: 3, opened_shop: 2, orders: 1, paid_orders: 0, paid_uzs: 0 });

    await prisma.orders.update({ where: { id: order.id }, data: { status: 'paid', payment_status: 'payment_success' } });
    r = await row('e2e-report');
    expect(r).toMatchObject({ orders: 1, paid_orders: 1 });
    expect(r!.paid_uzs).toBe(Number((await prisma.orders.findUniqueOrThrow({ where: { id: order.id } })).total_uzs));
  });

  it('archived links leave the report when nothing happened; they can come back', async () => {
    await http().post('/api/staff/ads/links').set(bearer(admin)).send({ code: 'e2e-old', name: 'Старая' }).expect(201);
    await http().post('/api/staff/ads/links/e2e-old/archive').set(bearer(admin)).send({ archived: true }).expect(200);
    expect(await row('e2e-old')).toBeUndefined();
    await http().post('/api/staff/ads/links/e2e-old/archive').set(bearer(admin)).send({ archived: false }).expect(200);
    expect(await row('e2e-old')).toMatchObject({ starts: 0, orders: 0 });
    await http().post('/api/staff/ads/links/e2e-none/archive').set(bearer(admin)).send({ archived: true }).expect(404);
  });
});
