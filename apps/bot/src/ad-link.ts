/**
 * Ad links (PROGRESS #180): every ad gets its own link to the bot, so the shop knows which ad brought the customer.
 *
 *   t.me/<bot>?start=ad_<code>
 *
 * <code> is the ad's short name: a-z, 0-9 and "-", 2–40 characters (for example ig-dec-creatine). The links are made in
 * the admin panel («Аналитика → Реклама»), where a link can point to a product: the API then tells the bot which product
 * to open. Product slugs are too long for Telegram's 64 characters, so the product lives in the admin, not in the link.
 */
export const AD_LINK_RE = /^ad_([a-z0-9-]{2,40})$/;

export function parseAdLink(payload: string): string | null {
  return AD_LINK_RE.exec(payload)?.[1] ?? null;
}

/** What the Mini App gets as startapp, so a login from that button carries the ad too (same format as the API checks). */
export const adStartParam = (source: string) => `ad_${source}`;
