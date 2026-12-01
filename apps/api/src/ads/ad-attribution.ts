import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * #180 «Реклама»: which ad link brought a customer.
 *
 * Each ad gets its own link t.me/<bot>?start=ad_<code> (made in «Аналитика → Реклама»). Pressing «Start» writes an
 * `ad_touches` row (counted even if the person never opens the shop). When the person opens the Mini App, the customer
 * gets `users.ad_source` = the FIRST ad touch of the last 30 days, and it is never overwritten: «first ad wins».
 * The report then follows that customer's orders.
 */
export const AD_CODE_RE = /^[a-z0-9-]{2,40}$/;
/** startapp the bot puts on its Mini App button after an ad link */
export const AD_START_PARAM_RE = /^ad_([a-z0-9-]{2,40})$/;
/** an ad touch older than this does not make the customer «from the ad» */
export const AD_WINDOW_DAYS = 30;

type Db = Prisma.TransactionClient | PrismaService;

export function adCodeFromStartParam(startParam: string | null | undefined): string | null {
  return (startParam && AD_START_PARAM_RE.exec(startParam)?.[1]) || null;
}

export async function recordAdTouch(db: Db, telegramUserId: bigint, source: string, via: 'bot' | 'miniapp'): Promise<void> {
  if (!AD_CODE_RE.test(source)) return;
  await db.ad_touches.create({ data: { telegram_user_id: telegramUserId, source, via } });
}

/**
 * Gives the customer their ad source when they have none yet: the first ad touch of the last 30 days.
 * Returns the source that the customer has after the call (null when none).
 */
export async function attributeAdSource(db: Db, user: { id: string; telegram_user_id: bigint; ad_source: string | null }, now = new Date()): Promise<string | null> {
  if (user.ad_source) return user.ad_source;
  const first = await db.ad_touches.findFirst({
    where: { telegram_user_id: user.telegram_user_id, created_at: { gte: new Date(now.getTime() - AD_WINDOW_DAYS * 86_400_000), lte: now } },
    orderBy: { created_at: 'asc' },
  });
  if (!first) return null;
  // `ad_source: null` in the filter keeps «first ad wins» even when two logins race
  await db.users.updateMany({ where: { id: user.id, ad_source: null }, data: { ad_source: first.source, ad_source_at: first.created_at } });
  return first.source;
}

/** Login to the Mini App: an ad from startapp is a touch too, then the customer gets their first ad. Never fails the login. */
export async function adOnLogin(db: Db, user: { id: string; telegram_user_id: bigint; ad_source: string | null }, startParam: string | null): Promise<void> {
  try {
    const code = adCodeFromStartParam(startParam);
    // The bot already wrote a touch for its own button; only a direct Mini App link (startapp=ad_…) adds one here.
    if (code) {
      const recent = await db.ad_touches.findFirst({ where: { telegram_user_id: user.telegram_user_id, source: code, created_at: { gte: new Date(Date.now() - 86_400_000) } } });
      if (!recent) await recordAdTouch(db, user.telegram_user_id, code, 'miniapp');
    }
    await attributeAdSource(db, user);
  } catch {
    // ads must not break the login
  }
}
