import { INestApplication } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { PopularityService } from '../src/catalog/popularity.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { archiveTestProducts, bearer, createTestApp, createTestProduct, loginCustomer, seededAddresses } from './helpers';
import request from 'supertest';
import { randomUUID } from 'crypto';

/** 26.12.2026: «Популярные» is counted from the real orders of the last 30 days. */
describe('Popularity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: PopularityService;
  let addr: Awaited<ReturnType<typeof seededAddresses>>;
  let tg = 858_000_000 + (Date.now() % 100_000) * 10;
  const before = new Map<string, number>();

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    job = app.get(PopularityService);
    addr = await seededAddresses(prisma);
    for (const p of await prisma.products.findMany({ select: { id: true, popularity_30d: true } })) before.set(p.id, p.popularity_30d);
  });
  afterAll(async () => {
    // the other suites expect the seeded numbers
    for (const [id, popularity_30d] of before) await prisma.products.update({ where: { id }, data: { popularity_30d } });
    await archiveTestProducts(prisma);
    await app.close();
  });

  async function order(productId: string, qty: number, data: { status: OrderStatus; created_at?: Date; is_test?: boolean }) {
    const token = await loginCustomer(app, ++tg);
    const body = {
      source: 'buy_now', buy_now: { product_id: productId, qty }, recipient_name: 'Тест', recipient_phone: '+998901234567',
      ...addr.tashkent, address_text: 'ул. Тестовая, 1', payment_method: 'card_transfer',
    };
    const res = await request(app.getHttpServer()).post('/api/orders').set(bearer(token)).set('Idempotency-Key', randomUUID()).send(body).expect(201);
    await prisma.orders.update({ where: { id: res.body.id }, data });
  }

  it('counts jars of paid and delivered orders; not cancelled, unpaid, old or test ones; a second run changes nothing', async () => {
    const p = await createTestProduct(prisma, { price: 50_000, stock: 50, name: 'Популярность ' });
    const none = await createTestProduct(prisma, { price: 50_000, stock: 5, name: 'Без продаж ' });
    await prisma.products.update({ where: { id: none.id }, data: { popularity_30d: 77 } });
    await order(p.id, 2, { status: 'delivered' });
    await order(p.id, 3, { status: 'paid' });
    await order(p.id, 1, { status: 'cancelled' });
    await order(p.id, 1, { status: 'awaiting_payment' });
    await order(p.id, 1, { status: 'delivered', created_at: new Date(Date.now() - 40 * 86_400_000) });
    await order(p.id, 1, { status: 'delivered', is_test: true });
    const { updated_at } = await prisma.products.findUniqueOrThrow({ where: { id: p.id } });

    await job.run();
    const after = await prisma.products.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.popularity_30d).toBe(5);
    expect(after.updated_at).toEqual(updated_at);
    expect((await prisma.products.findUniqueOrThrow({ where: { id: none.id } })).popularity_30d).toBe(0);
    expect(await job.run()).toBe(0);
  });
});
