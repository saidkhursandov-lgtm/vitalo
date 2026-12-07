import type { Lang } from './types';

/**
 * The shop's contacts for «Контакты», the footer and «Оплата и доставка» (audit В-1).
 * They live in the site's environment (`apps/site/.env` locally, the service file on the server), not in the code:
 * the owner fills them in once and the site shows only what is filled. Nothing is invented — an empty value hides
 * its block. Format of SITE_PHONES: "+998901234567|Офис|Ofis; +998931112233|Менеджер|Menejer".
 */
export interface ShopContacts {
  phones: { tel: string; pretty: string; label: string | null }[];
  address: string | null;
  hours: string | null;
  mapUrl: string | null;
  instagram: string | null;
  supportTelegram: string | null;
}

const clean = (v: string | undefined) => (v ?? '').trim() || null;
const pick = (lang: Lang, base: string) => clean(process.env[`${base}_${lang.toUpperCase()}`]) ?? clean(process.env[`${base}_RU`]) ?? clean(process.env[base]);

/** +998901234567 -> +998 (90) 123-45-67; anything else stays as written. */
export function prettyTel(tel: string): string {
  const d = tel.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('998')) return `+998 (${d.slice(3, 5)}) ${d.slice(5, 8)}-${d.slice(8, 10)}-${d.slice(10)}`;
  return tel.trim();
}

export function parsePhones(raw: string | null | undefined, lang: Lang): ShopContacts['phones'] {
  if (!raw) return [];
  return raw
    .split(';')
    .map((part) => part.split('|').map((x) => x.trim()))
    .filter(([tel]) => !!tel && tel.replace(/\D/g, '').length >= 7)
    .map(([tel, ru, uz]) => ({ tel: `+${tel.replace(/\D/g, '')}`, pretty: prettyTel(tel), label: (lang === 'uz' ? uz || ru : ru) || null }));
}

/** A bare handle, @handle or a full t.me / instagram.com link -> the handle. */
export const handleOf = (v: string | null) => (v ? v.replace(/^https?:\/\/(www\.)?(t\.me|instagram\.com)\//i, '').replace(/^@/, '').replace(/\/+$/, '') || null : null);

export function shopContacts(lang: Lang): ShopContacts {
  return {
    phones: parsePhones(clean(process.env.SITE_PHONES), lang),
    address: pick(lang, 'SITE_ADDRESS'),
    hours: pick(lang, 'SITE_HOURS'),
    mapUrl: clean(process.env.SITE_MAP_URL),
    instagram: handleOf(clean(process.env.SITE_INSTAGRAM)),
    supportTelegram: handleOf(clean(process.env.SITE_SUPPORT_TELEGRAM)),
  };
}
