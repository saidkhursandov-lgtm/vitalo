import { BadRequestException } from '@nestjs/common';
import type { articles } from '@prisma/client';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { FileStorage } from '../storage/file-storage';

/**
 * «О здоровье» / «Salomatlik haqida»: health articles with photos. The marketer writes them in the admin panel
 * (Маркетинг → Статьи) as a list of blocks — a paragraph or a photo with a caption — and the Mini App shows them in the
 * fourth tab of «Уведомления» and on the page /articles/<slug>. Articles are never deleted, only moved to the archive.
 */
export type ArticleLang = 'ru' | 'uz';
export const ARTICLE_STATUSES = ['draft', 'published', 'archived'] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

export interface TextBlock {
  type: 'text';
  ru: string;
  uz?: string | null;
}
export interface ImageBlock {
  type: 'image';
  url: string;
  jpeg?: string | null;
  width?: number | null;
  height?: number | null;
  caption_ru?: string | null;
  caption_uz?: string | null;
}
export type ArticleBlock = TextBlock | ImageBlock;

export const MAX_BLOCKS = 60;
export const MAX_TEXT = 5000;
export const MAX_CAPTION = 200;

/** Cover: 16:9, up to 1200 × 675 (cut from the centre). Photos inside the text: up to 1200 wide, never cut. */
export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 675;
export const PHOTO_WIDTH = 1200;

/** A photo URL must be one our upload returned (articles/<article id>/<file>), never an outside address. */
const OWN_PHOTO = /\/articles\/[0-9a-f-]{36}\/[0-9a-f-]{36}-(cover|photo)\.(webp|jpg)$/;

const bad = (message: string) => new BadRequestException({ code: 'ARTICLE_BLOCKS_INVALID', message });
const str = (v: unknown, max: number, what: string): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw bad(`${what}: нужен текст`);
  const s = v.trim();
  if (s.length > max) throw bad(`${what}: не длиннее ${max} знаков`);
  return s || null;
};

/** Checks and cleans the blocks sent by the admin panel; empty paragraphs are dropped. */
export function cleanBlocks(input: unknown): ArticleBlock[] {
  if (!Array.isArray(input)) throw bad('Блоки статьи — это список');
  if (input.length > MAX_BLOCKS) throw bad(`Не больше ${MAX_BLOCKS} блоков в статье`);
  const out: ArticleBlock[] = [];
  input.forEach((raw: unknown, i) => {
    const b = (raw ?? {}) as Record<string, unknown>;
    const n = `Блок ${i + 1}`;
    if (b.type === 'text') {
      const ru = str(b.ru, MAX_TEXT, `${n} (RU)`);
      const uz = str(b.uz, MAX_TEXT, `${n} (UZ)`);
      if (!ru && !uz) return;
      out.push({ type: 'text', ru: ru ?? '', uz });
    } else if (b.type === 'image') {
      const url = typeof b.url === 'string' ? b.url : '';
      const jpeg = typeof b.jpeg === 'string' ? b.jpeg : null;
      if (!OWN_PHOTO.test(url) || (jpeg && !OWN_PHOTO.test(jpeg))) throw bad(`${n}: фото нужно загрузить кнопкой «Добавить фото»`);
      const size = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 10_000 ? v : null);
      out.push({ type: 'image', url, jpeg, width: size(b.width), height: size(b.height), caption_ru: str(b.caption_ru, MAX_CAPTION, `${n}, подпись RU`), caption_uz: str(b.caption_uz, MAX_CAPTION, `${n}, подпись UZ`) });
    } else {
      throw bad(`${n}: неизвестный тип`);
    }
  });
  return out;
}

const pick = (ru: string | null | undefined, uz: string | null | undefined, lang: ArticleLang) => (lang === 'uz' ? uz || ru : ru || uz) || '';

/** A card in the list: title, short text, cover, date (UZ falls back to RU where the UZ text is empty). */
export function toShopCard(a: articles, lang: ArticleLang) {
  return {
    id: a.id,
    slug: a.slug,
    title: pick(a.title_ru, a.title_uz, lang),
    summary: pick(a.summary_ru, a.summary_uz, lang) || null,
    cover: a.cover_url ? { webp: a.cover_url, jpeg: a.cover_jpeg, width: COVER_WIDTH, height: COVER_HEIGHT } : null,
    published_at: a.published_at,
  };
}

/** The full article in one language: paragraphs and photos in the order the marketer put them. */
export type ShopBlock = { type: 'text'; text: string } | { type: 'image'; image: { webp: string; jpeg: string | null; width: number | null; height: number | null }; caption: string | null };

export function toShopArticle(a: articles, lang: ArticleLang) {
  const blocks = ((a.blocks ?? []) as unknown as ArticleBlock[]).flatMap((b): ShopBlock[] => {
    if (b.type === 'text') {
      const text = pick(b.ru, b.uz, lang);
      return text ? [{ type: 'text' as const, text }] : [];
    }
    return [{ type: 'image' as const, image: { webp: b.url, jpeg: b.jpeg ?? null, width: b.width ?? null, height: b.height ?? null }, caption: pick(b.caption_ru, b.caption_uz, lang) || null }];
  });
  return { ...toShopCard(a, lang), blocks };
}

/** WebP + JPEG, EXIF rotation applied, metadata dropped. The cover is cut to 16:9, other photos keep their shape. */
export async function storeArticleImage(storage: FileStorage, articleId: string, kind: 'cover' | 'photo', input: Buffer) {
  const base =
    kind === 'cover'
      ? sharp(input, { failOn: 'error' }).rotate().resize({ width: COVER_WIDTH, height: COVER_HEIGHT, fit: 'cover', position: 'centre', withoutEnlargement: true })
      : sharp(input, { failOn: 'error' }).rotate().resize({ width: PHOTO_WIDTH, withoutEnlargement: true });
  const webp = await base.clone().webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  const jpeg = await base.clone().flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  const key = `articles/${articleId}/${randomUUID()}-${kind}`;
  return {
    url: await storage.save(`${key}.webp`, webp.data, 'image/webp'),
    jpeg: await storage.save(`${key}.jpg`, jpeg, 'image/jpeg'),
    width: webp.info.width,
    height: webp.info.height,
  };
}
