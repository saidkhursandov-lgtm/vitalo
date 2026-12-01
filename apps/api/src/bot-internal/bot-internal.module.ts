import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Module,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { SETTING_DEFAULTS, supportLink } from '../settings/settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { AD_CODE_RE, attributeAdSource, recordAdTouch } from '../ads/ad-attribution';

/** Settings keys the bot reads (editable in the `settings` table). */
export const BOT_SETTING_KEYS = { support: 'support_contact', aboutRu: 'about_ru', aboutUz: 'about_uz' } as const;

const DEFAULT_ABOUT_RU =
  'VITALO — интернет-магазин витаминов и БАДов с доставкой по всему Узбекистану. ' +
  'Только оригинальная продукция, понятные составы и бережная доставка.';
const DEFAULT_ABOUT_UZ =
  'VITALO — butun O‘zbekiston bo‘ylab yetkazib beriladigan vitaminlar va biologik faol qo‘shimchalar do‘koni. ' +
  'Faqat original mahsulotlar, tushunarli tarkib va ehtiyotkor yetkazib berish.';

/**
 * Only the bot process may call /api/internal/bot/*: it sends header `X-Bot-Secret` = BOT_API_SECRET
 * (both read from apps/api/.env). Compared in constant time; without a configured secret everything is refused.
 */
@Injectable()
export class BotSecretGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const expected = this.config.get<string>('BOT_API_SECRET');
    if (!expected || expected.length < 32) throw new ServiceUnavailableException('BOT_API_SECRET is not configured');
    const given = ctx.switchToHttp().getRequest<Request>().header('x-bot-secret') ?? '';
    const digest = (s: string) => createHash('sha256').update(s).digest();
    if (!timingSafeEqual(digest(given), digest(expected))) throw new UnauthorizedException();
    return true;
  }
}

function telegramId(raw: string): bigint {
  if (!/^\d{1,20}$/.test(raw)) throw new BadRequestException('telegram id must be digits');
  return BigInt(raw);
}

@ApiExcludeController()
@UseGuards(BotSecretGuard)
@Controller('internal/bot')
export class BotInternalController {
  constructor(private readonly prisma: PrismaService) {}

  /** What the bot shows in "Мои заказы" / "Мой профиль". Unknown users get { registered: false }. */
  @Get('users/:telegramId')
  async user(@Param('telegramId') raw: string) {
    const u = await this.prisma.users.findUnique({
      where: { telegram_user_id: telegramId(raw) },
      include: {
        bonus_account: true,
        orders: { orderBy: { created_at: 'desc' }, take: 5, include: { payments: { include: { manual: true, method: { select: { code: true } } } } } },
        _count: { select: { orders: true, favorites: true, addresses: { where: { deleted_at: null } } } },
      },
    });
    if (!u || u.status !== 'active') return { registered: false, blocked: u?.status === 'blocked' };
    return {
      registered: true,
      blocked: false,
      first_name: u.first_name,
      language: u.language,
      bonus_balance_uzs: Number(u.bonus_account?.balance_uzs ?? 0n),
      orders_total: u._count.orders,
      favorites_count: u._count.favorites,
      addresses_count: u._count.addresses,
      orders: u.orders.map((o) => ({
        id: o.id,
        order_number: o.order_number,
        status: o.status,
        // "Я оплатил(а)" pressed, manager has not confirmed yet -> the bot shows "🔵 Оплата проверяется"
        payment_reported: o.payment_status === 'payment_pending' && o.payments.some((p) => p.manual.some((m) => m.customer_confirmed_at)),
        // «Оплата при получении»: a new order is «Ожидает подтверждения», not «Ожидает оплаты»
        payment_method: o.payments[0]?.method.code ?? null,
        total_uzs: Number(o.total_uzs),
        created_at: o.created_at,
      })),
    };
  }

  /**
   * Phone shared with the bot ("Поделиться номером" in checkout -> Telegram sends the contact to the bot).
   * Saved only when the contact is the sender's own number.
   */
  @Post('users/:telegramId/contact')
  @HttpCode(200)
  async contact(@Param('telegramId') raw: string, @Body() body: { phone?: unknown; contact_user_id?: unknown }) {
    const id = telegramId(raw);
    if (String(body.contact_user_id ?? '') !== id.toString()) throw new BadRequestException('Only your own contact can be saved');
    const digits = String(body.phone ?? '').replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) throw new BadRequestException('phone: 9-15 digits');
    const phone = digits.length === 9 ? `+998${digits}` : `+${digits}`;
    const res = await this.prisma.users.updateMany({ where: { telegram_user_id: id, status: 'active' }, data: { phone } });
    return { saved: res.count > 0, phone };
  }

  /** 4.2: «Не напоминать» under «Курс заканчивается» (switched back on in the Mini App profile). */
  @Post('users/:telegramId/course-reminders')
  @HttpCode(200)
  async courseReminders(@Param('telegramId') raw: string, @Body() body: { on?: unknown }) {
    if (typeof body.on !== 'boolean') throw new BadRequestException('on: boolean');
    const res = await this.prisma.users.updateMany({ where: { telegram_user_id: telegramId(raw) }, data: { course_reminders: body.on } });
    return { saved: res.count > 0, on: body.on };
  }

  /**
   * #180: /start ad_<code>. Counts the touch, gives an existing customer their first ad, and tells the bot which product
   * the link opens (set in «Аналитика → Реклама»; null = the shop's home screen, also for a hand-made link without a row).
   */
  @Post('users/:telegramId/ad-touch')
  @HttpCode(200)
  async adTouch(@Param('telegramId') raw: string, @Body() body: { source?: unknown }) {
    const id = telegramId(raw);
    const source = String(body.source ?? '');
    if (!AD_CODE_RE.test(source)) throw new BadRequestException('source: a-z, 0-9, "-", 2-40 characters');
    await recordAdTouch(this.prisma, id, source, 'bot');
    const user = await this.prisma.users.findUnique({ where: { telegram_user_id: id }, select: { id: true, telegram_user_id: true, ad_source: true } });
    if (user) await attributeAdSource(this.prisma, user);
    const link = await this.prisma.ad_links.findUnique({ where: { code: source } });
    const product =
      link?.product_id && !link.archived_at
        ? await this.prisma.products.findFirst({ where: { id: link.product_id, status: 'active' }, select: { id: true, slug: true } })
        : null;
    return { saved: true, product: product ? (product.slug ?? product.id) : null };
  }

  /** For /admin: only active employees get the admin panel button. */
  @Get('staff/:telegramId')
  async staff(@Param('telegramId') raw: string) {
    const s = await this.prisma.staff_users.findUnique({ where: { telegram_user_id: telegramId(raw) } });
    return s && s.status === 'active' ? { is_staff: true, role: s.role, name: s.name } : { is_staff: false };
  }

  /**
   * Dev tunnel: who gets «Новые адреса VITALO» when the tunnel addresses change. Only active admins and
   * managers (they open the admin panel) — never customers, warehouse or marketer accounts.
   */
  @Get('staff-notify')
  async staffNotify() {
    const rows = await this.prisma.staff_users.findMany({
      where: { status: 'active', role: { in: ['admin', 'manager'] } },
      select: { telegram_user_id: true, role: true },
      orderBy: { created_at: 'asc' },
    });
    return { recipients: rows.map((r) => ({ telegram_id: r.telegram_user_id.toString(), role: r.role })) };
  }

  @Get('info')
  async info() {
    const rows = await this.prisma.settings.findMany({ where: { key: { in: [...Object.values(BOT_SETTING_KEYS), 'bonus_teaser'] } } });
    const get = (key: string) => {
      const v = rows.find((r) => r.key === key)?.value;
      return typeof v === 'string' && v.trim() ? v : null;
    };
    return {
      support_contact: get(BOT_SETTING_KEYS.support) ?? SETTING_DEFAULTS.support_contact,
      support_url: supportLink(get(BOT_SETTING_KEYS.support) ?? SETTING_DEFAULTS.support_contact),
      bonus_teaser: ((rows.find((r) => r.key === 'bonus_teaser')?.value as { enabled?: boolean } | undefined) ?? SETTING_DEFAULTS.bonus_teaser).enabled !== false,
      about_ru: get(BOT_SETTING_KEYS.aboutRu) ?? DEFAULT_ABOUT_RU,
      about_uz: get(BOT_SETTING_KEYS.aboutUz) ?? DEFAULT_ABOUT_UZ,
    };
  }
}

@Module({ controllers: [BotInternalController], providers: [BotSecretGuard] })
export class BotInternalModule {}
