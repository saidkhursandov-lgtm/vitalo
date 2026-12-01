import { Bot, Context, InlineKeyboard, Keyboard } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import type { UserSummary, VitaloApi } from './api-client';
import { installReceipts } from './receipts';
import { installCompat } from './compat';
import { installStaffLogin } from './staff-login';
import { installCourse } from './course';
import { SITE_LINK_RE, siteLoginHandler } from './site-login';
import { adStartParam, parseAdLink } from './ad-link';
import { bothLangs, langFromTelegram, money, t, type Lang, type TextKey } from './texts';

/** Used when the API has no contact saved (the admin edits it in Настройки). */
export const DEFAULT_SUPPORT = '@VITALO_support';

/** "@VITALO_support" / "t.me/VITALO_support" -> https://t.me/VITALO_support */
export function supportUrl(contact: string): string | null {
  const m = contact.trim().match(/^(?:https?:\/\/)?(?:t\.me\/|@)?([A-Za-z0-9_]{5,32})$/);
  return m ? `https://t.me/${m[1]}` : null;
}

export interface BotDeps {
  token: string;
  api: VitaloApi;
  /** Current https URLs (they change with every dev tunnel, so they are read on each use). */
  urls: { miniApp: () => string | null; admin: () => string | null };
  /** Pass in tests to skip the getMe call. */
  botInfo?: UserFromGetMe;
  /** 3.1: downloads a file the customer sent (a receipt); tests pass a fake. */
  download?: (fileId: string) => Promise<Uint8Array>;
}

/** Same names as the Mini App order screen and the notifications; "Я оплатил(а)" pressed -> checking. */
export function statusLabel(lang: Lang, o: { status: string; payment_reported?: boolean; payment_method?: string | null }): string {
  // «Оплата при получении»: a new order waits for the manager's confirmation, not for a payment
  // D-53: «Оплата при получении» — «Ожидает подтверждения», then «Подтверждён» (never «Оплачен»)
  const cod = o.payment_method === 'cod';
  const key = o.payment_reported && (o.status === 'awaiting_payment' || o.status === 'new') ? 'checking' : cod && (o.status === 'new' || o.status === 'awaiting_payment') ? 'codWaiting' : cod && o.status === 'paid' ? 'codConfirmed' : o.status;
  return t(lang, `status.${key}` as TextKey);
}

/** Telegram allows these characters in deep-link payloads; anything else is ignored. */
export const REFERRAL_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Mini App URL for a page, with the referral code as ?startapp= (the Mini App forwards it as start_param). */
export function miniAppLink(base: string, path = '/', startParam?: string): string {
  const url = new URL(path, `${base}/`);
  if (startParam && REFERRAL_RE.test(startParam)) url.searchParams.set('startapp', startParam);
  return url.toString();
}

/**
 * Main menu (Appendix 2, §2): Магазин, Мои заказы, Акции, Мой профиль, Поддержка, О VITALO.
 * "Магазин" opens the Mini App through an inline web_app button: unlike reply-keyboard buttons it gives
 * the Mini App full, signed initData. The menu button (bottom-left) is set by the tunnel script.
 */
export function createBot({ token, api, urls, botInfo, download }: BotDeps): Bot {
  const bot = new Bot(token, botInfo ? { botInfo } : undefined);

  /** Language: the one chosen in the shop, else Telegram's. */
  async function context(ctx: Context): Promise<{ lang: Lang; user: UserSummary | null }> {
    const fallback = langFromTelegram(ctx.from?.language_code);
    if (!ctx.from) return { lang: fallback, user: null };
    try {
      const user = await api.user(ctx.from.id);
      return { lang: user.registered && user.language ? user.language : fallback, user };
    } catch {
      return { lang: fallback, user: null };
    }
  }

  const menu = (lang: Lang) =>
    new Keyboard()
      .text(t(lang, 'menu.shop'))
      .text(t(lang, 'menu.orders'))
      .row()
      .text(t(lang, 'menu.promos'))
      .text(t(lang, 'menu.profile'))
      .row()
      .text(t(lang, 'menu.support'))
      .text(t(lang, 'menu.about'))
      .resized()
      .persistent();

  /** Inline button opening the Mini App on `path`; null when no https URL is known yet. */
  const shopButton = (lang: Lang, label: TextKey, path = '/', startParam?: string) => {
    const base = urls.miniApp();
    return base ? new InlineKeyboard().webApp(t(lang, label), miniAppLink(base, path, startParam)) : null;
  };

  // 3.1: receipts (photos, PDFs, the managers' buttons) go before the menu handlers
  const receipts = installReceipts(bot, {
    api,
    lang: async (ctx) => (await context(ctx)).lang,
    download:
      download ??
      (async (fileId) => {
        const file = await bot.api.getFile(fileId);
        const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`Telegram file download -> HTTP ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      }),
  });

  // 3.4: the specialist's answers to «Проверить совместимость» (buttons and own text)
  installCompat(bot, { api });
  installStaffLogin(bot, { api });
  installCourse(bot, { api });
  const siteLogin = siteLoginHandler(api);

  async function replyWithShop(ctx: Context, lang: Lang, text: string, label: TextKey = 'openShop', path = '/', startParam?: string) {
    const kb = shopButton(lang, label, path, startParam);
    if (kb) await ctx.reply(text, { reply_markup: kb });
    else await ctx.reply(`${text}\n\n${t(lang, 'shopUnavailable')}`);
  }

  bot.command('start', async (ctx) => {
    const { lang } = await context(ctx);
    const payload = ctx.match.trim(); // /start <referral code>, or rc_<order> from «Отправить скриншот чека в бот»
    if (await receipts.start(ctx, payload)) return;
    if (await siteLogin(ctx, payload)) return;
    // Release 6: «Продолжить в Telegram» on vitalo.uz — the same product or the cart in the Mini App
    const site = SITE_LINK_RE.exec(payload);
    if (site) {
      if (payload === 'cart') return replyWithShop(ctx, lang, t(lang, 'siteCart'), 'openCart', '/cart');
      if (site[2]) return replyWithShop(ctx, lang, t(lang, 'siteOrder'), 'openOrder', `/orders/${site[2]}`);
      return replyWithShop(ctx, lang, t(lang, 'siteProduct'), 'openProduct', `/product/${site[1]}`);
    }
    // #180: a link from an ad — remember the ad (never blocks the answer), then its product or the shop
    const ad = parseAdLink(payload);
    if (ad) {
      const touch = ctx.from && api.adTouch ? await api.adTouch(ctx.from.id, ad).catch(() => null) : null;
      await ctx.reply(t(lang, 'welcome', { name: ctx.from?.first_name ?? '' }), { reply_markup: menu(lang) });
      if (touch?.product) return replyWithShop(ctx, lang, t(lang, 'adProduct'), 'openProduct', `/product/${encodeURIComponent(touch.product)}`, adStartParam(ad));
      return replyWithShop(ctx, lang, t(lang, 'openShopHint'), 'openShop', '/', adStartParam(ad));
    }
    const ref = REFERRAL_RE.test(payload) ? payload : undefined;
    await ctx.reply(t(lang, 'welcome', { name: ctx.from?.first_name ?? '' }), { reply_markup: menu(lang) });
    await replyWithShop(ctx, lang, t(lang, 'openShopHint'), 'openShop', '/', ref);
  });

  const showShop = async (ctx: Context) => {
    const { lang } = await context(ctx);
    await replyWithShop(ctx, lang, t(lang, 'openShopHint'));
  };

  const showOrders = async (ctx: Context) => {
    const { lang, user } = await context(ctx);
    if (!user) return void (await ctx.reply(t(lang, 'apiDown')));
    if (user.blocked) return void (await ctx.reply(t(lang, 'blocked')));
    if (!user.registered) return replyWithShop(ctx, lang, t(lang, 'notRegistered'));
    if (!user.orders?.length) return replyWithShop(ctx, lang, t(lang, 'ordersEmpty'));
    const lines = user.orders.map((o) => `• №${o.order_number} — ${statusLabel(lang, o)}, ${money(o.total_uzs, lang)}`);
    await replyWithShop(ctx, lang, `${t(lang, 'ordersTitle')}\n${lines.join('\n')}`, 'allOrders', '/orders');
  };

  const showProfile = async (ctx: Context) => {
    const { lang, user } = await context(ctx);
    if (!user) return void (await ctx.reply(t(lang, 'apiDown')));
    if (user.blocked) return void (await ctx.reply(t(lang, 'blocked')));
    if (!user.registered) return replyWithShop(ctx, lang, t(lang, 'notRegistered'));
    const text = t(lang, 'profile', {
      name: user.first_name ?? '',
      orders: user.orders_total ?? 0,
      favorites: user.favorites_count ?? 0,
      addresses: user.addresses_count ?? 0,
    });
    // Bonuses are not launched yet: no balance, only "скоро" (if switched on in the admin panel).
    const bonus = await api.info().then((i) => i.bonus_teaser !== false, () => true);
    const withBonus = bonus ? text.replace('\n', `\n${t(lang, 'bonusSoon')}\n`) : text;
    const recent = (user.orders ?? []).slice(0, 3).map((o) => `• №${o.order_number} — ${statusLabel(lang, o)}`);
    await replyWithShop(ctx, lang, recent.length ? `${withBonus}\n\n${recent.join('\n')}` : withBonus, 'openProfile', '/profile');
  };

  const showSupport = async (ctx: Context) => {
    const { lang } = await context(ctx);
    try {
      const info = await api.info();
      const contact = info.support_contact || DEFAULT_SUPPORT;
      const url = info.support_url ?? supportUrl(contact);
      await ctx.reply(t(lang, 'support', { contact }), url ? { reply_markup: new InlineKeyboard().url(t(lang, 'supportButton'), url) } : undefined);
    } catch {
      await ctx.reply(t(lang, 'apiDown'));
    }
  };

  const showAbout = async (ctx: Context) => {
    const { lang } = await context(ctx);
    try {
      const info = await api.info();
      await replyWithShop(ctx, lang, lang === 'uz' ? info.about_uz : info.about_ru);
    } catch {
      await ctx.reply(t(lang, 'apiDown'));
    }
  };

  bot.hears(bothLangs('menu.shop'), showShop);
  bot.hears(bothLangs('menu.orders'), showOrders);
  bot.hears(bothLangs('menu.promos'), async (ctx) => {
    const { lang } = await context(ctx);
    await replyWithShop(ctx, lang, t(lang, 'promos'));
  });
  bot.hears(bothLangs('menu.profile'), showProfile);
  bot.hears(bothLangs('menu.support'), showSupport);
  bot.hears(bothLangs('menu.about'), showAbout);
  bot.command('orders', showOrders);
  bot.command('profile', showProfile);
  bot.command('help', showSupport);

  /** Hidden command: employees get a button that opens the admin panel inside Telegram (staff login by initData). */
  bot.command('admin', async (ctx) => {
    const { lang } = await context(ctx);
    let staff;
    try {
      staff = await api.staff(ctx.from!.id);
    } catch {
      return void (await ctx.reply(t(lang, 'apiDown')));
    }
    if (!staff.is_staff) return void (await ctx.reply(t(lang, 'adminOnly')));
    const url = urls.admin();
    if (!url) return void (await ctx.reply(t(lang, 'adminUnavailable')));
    await ctx.reply(t(lang, 'adminOpen', { role: t(lang, `role.${staff.role}` as TextKey) }), {
      reply_markup: new InlineKeyboard().webApp(t(lang, 'adminButton'), `${url}/`),
    });
  });

  // "Поделиться номером из Telegram" in the Mini App: Telegram sends the contact to this chat.
  bot.on('message:contact', async (ctx) => {
    const { lang } = await context(ctx);
    const c = ctx.message.contact;
    if (!ctx.from || c.user_id !== ctx.from.id) return void (await ctx.reply(t(lang, 'contactNotOwn')));
    try {
      await api.saveContact(ctx.from.id, c.phone_number, c.user_id);
      await ctx.reply(t(lang, 'contactSaved'));
    } catch {
      await ctx.reply(t(lang, 'apiDown'));
    }
  });

  bot.on('message', async (ctx) => {
    const { lang } = await context(ctx);
    await ctx.reply(t(lang, 'useMenu'), { reply_markup: menu(lang) });
  });

  return bot;
}

/** Command lists shown by Telegram, per language. */
export function commandsFor(lang: Lang) {
  return (['start', 'orders', 'profile', 'help'] as const).map((c) => ({ command: c, description: t(lang, `cmd.${c}`) }));
}
