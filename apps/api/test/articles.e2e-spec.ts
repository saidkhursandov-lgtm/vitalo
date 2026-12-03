import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, createTestApp, loginCustomer, loginStaff } from './helpers';

const ADMIN_TG = 222_222_221;
const MARKETER_TG = 222_222_224;
const WAREHOUSE_TG = 222_222_223;

/** «О здоровье»: health articles with photos (Маркетинг → Статьи → Mini App). */
describe('Health articles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let marketer: string;
  let png: Buffer;
  const http = () => request(app.getHttpServer());
  const base = '/api/staff/articles';

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    marketer = await loginStaff(app, MARKETER_TG);
    png = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#002d62' } }).png().toBuffer();
    await prisma.articles.deleteMany({});
  });
  afterAll(async () => {
    await prisma.articles.deleteMany({});
    await app.close();
  });

  it('only admin and marketer write articles', async () => {
    const warehouse = await loginStaff(app, WAREHOUSE_TG);
    await http().get(base).set(bearer(warehouse)).expect(403);
    await http().get(base).set(bearer(await loginStaff(app, ADMIN_TG))).expect(200);
  });

  it('draft → photos → publish: the Mini App gets the cover, paragraphs and photos in order, UZ falls back to RU', async () => {
    const a = (await http().post(base).set(bearer(marketer)).send({ title_ru: 'Зачем витамин D зимой' }).expect(201)).body;
    expect(a).toMatchObject({ slug: 'zachem-vitamin-d-zimoi', status: 'draft', published_at: null });
    // a draft is invisible
    expect((await http().get('/api/articles').expect(200)).body).toEqual([]);
    await http().get(`/api/articles/${a.slug}`).expect(404);
    // publishing an empty article is refused
    expect((await http().patch(`${base}/${a.id}`).set(bearer(marketer)).send({ status: 'published' }).expect(400)).body.code).toBe('ARTICLE_EMPTY');

    const cover = (await http().post(`${base}/${a.id}/cover`).set(bearer(marketer)).attach('file', png, 'c.png').expect(201)).body;
    expect(cover.cover_url).toMatch(/\/articles\/.+-cover\.webp$/);
    const photo = (await http().post(`${base}/${a.id}/photos`).set(bearer(marketer)).attach('file', png, 'p.png').expect(201)).body;
    expect(photo).toMatchObject({ width: 1200, height: 900 });
    expect(photo.url).toMatch(/-photo\.webp$/);
    expect(photo.jpeg).toMatch(/-photo\.jpg$/);

    const blocks = [
      { type: 'text', ru: 'Первый абзац.', uz: 'Birinchi xatboshi.' },
      { type: 'image', ...photo, caption_ru: 'Солнце', caption_uz: '' },
      { type: 'text', ru: '   ', uz: '' }, // empty paragraphs are dropped
      { type: 'text', ru: 'Второй абзац.' },
    ];
    const saved = (await http().patch(`${base}/${a.id}`).set(bearer(marketer)).send({ title_uz: 'Qishda D vitamini', summary_ru: 'Коротко', blocks, status: 'published' }).expect(200)).body;
    expect(saved.status).toBe('published');
    expect(saved.published_at).toBeTruthy();
    expect(saved.blocks).toHaveLength(3);

    const list = (await http().get('/api/articles?lang=uz').expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ slug: a.slug, title: 'Qishda D vitamini', summary: 'Коротко', cover: expect.objectContaining({ webp: cover.cover_url, jpeg: cover.cover_jpeg }) })]);
    const ru = (await http().get(`/api/articles/${a.slug}?lang=ru`).expect(200)).body;
    expect(ru.blocks).toEqual([
      { type: 'text', text: 'Первый абзац.' },
      { type: 'image', image: { webp: photo.url, jpeg: photo.jpeg, width: 1200, height: 900 }, caption: 'Солнце' },
      { type: 'text', text: 'Второй абзац.' },
    ]);
    const uz = (await http().get(`/api/articles/${a.slug}?lang=uz`).expect(200)).body;
    expect(uz.blocks.map((b: { text?: string; caption?: string }) => b.text ?? b.caption)).toEqual(['Birinchi xatboshi.', 'Солнце', 'Второй абзац.']);

    // archive: hidden from customers, never deleted; the first publish date stays when it comes back
    await http().patch(`${base}/${a.id}`).set(bearer(marketer)).send({ status: 'archived' }).expect(200);
    await http().get(`/api/articles/${a.slug}`).expect(404);
    const back = (await http().patch(`${base}/${a.id}`).set(bearer(marketer)).send({ status: 'published' }).expect(200)).body;
    expect(back.published_at).toBe(saved.published_at);
    expect(await prisma.audit_logs.count({ where: { entity_type: 'article', entity_id: a.id } })).toBeGreaterThanOrEqual(5);
  });

  it('a photo must be one we uploaded; the address is unique', async () => {
    const a = (await http().post(base).set(bearer(marketer)).send({ title_ru: 'Омега-3' }).expect(201)).body;
    const b = (await http().post(base).set(bearer(marketer)).send({ title_ru: 'Омега-3' }).expect(201)).body;
    expect(b.slug).toBe(`${a.slug}-2`);
    const bad = await http().patch(`${base}/${a.id}`).set(bearer(marketer)).send({ blocks: [{ type: 'image', url: 'https://evil.example/x.jpg' }] }).expect(400);
    expect(bad.body.code).toBe('ARTICLE_BLOCKS_INVALID');
    expect((await http().patch(`${base}/${b.id}`).set(bearer(marketer)).send({ slug: a.slug }).expect(409)).body.code).toBe('ARTICLE_SLUG_TAKEN');
    await http().post(`${base}/${a.id}/photos`).set(bearer(marketer)).attach('file', Buffer.from('not an image'), 'x.png').expect(400);
  });

  it('a promo can lead to an article', async () => {
    const admin = await loginStaff(app, ADMIN_TG);
    const tg = 976_100_000 + Math.floor(Math.random() * 90_000);
    await loginCustomer(app, tg);
    const r = (await http().post('/api/staff/promo').set(bearer(admin)).send({ to_me: true, title_ru: 'Новая статья', text_ru: 'Читайте', link: { type: 'article', value: 'vitamin-d' } }).expect(200)).body;
    expect(r.to_me).toBe(true);
    const n = await prisma.notifications.findFirstOrThrow({ where: { template: 'promo.message' }, orderBy: { created_at: 'desc' } });
    expect((n.payload as { open_path: string }).open_path).toBe('/articles/vitamin-d');
  });
});
