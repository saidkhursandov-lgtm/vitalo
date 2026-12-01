import { Body, ConflictException, Controller, Get, HttpCode, Injectable, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { AD_CODE_RE } from '../ads/ad-attribution';
import { CustomerWebLoginService } from '../auth/web-login';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { PAID_STATUSES } from './dashboard';
import { CurrentStaff, RequirePermission, StaffContext, StaffGuard } from './staff-auth';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class AdsQuery {
  @ApiPropertyOptional({ enum: [7, 30, 90], default: 30 }) @IsOptional() @Type(() => Number) @IsIn([7, 30, 90]) days: number = 30;
}

export class AdLinkDto {
  @ApiProperty({ example: 'ig-dec-creatine', description: 'a-z, 0-9, "-", 2–40 символов; станет частью ссылки' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @Matches(AD_CODE_RE, { message: 'Код: латиница a-z, цифры и «-», от 2 до 40 символов' })
  code!: string;
  @ApiProperty({ example: 'Reels креатин, декабрь' }) @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @ApiPropertyOptional({ description: 'Товар, который откроет бот; пусто — главная магазина' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() product_id?: string | null;
}

export class AdLinkArchiveDto {
  @ApiProperty() @IsBoolean() archived!: boolean;
}

export interface AdRow {
  source: string;
  name: string | null;
  product: { id: string; name: string; sku: string } | null;
  link: string | null;
  archived: boolean;
  /** people who pressed «Start» on the link in the period (unique Telegram accounts) */
  starts: number;
  /** customers from this ad who opened the shop (Mini App) in the period */
  opened_shop: number;
  /** orders of those customers created in the period, test and cancelled ones aside */
  orders: number;
  /** paid orders among them and their sum */
  paid_orders: number;
  paid_uzs: number;
}

/**
 * #180 «Аналитика → Реклама»: ad links and what each one brought.
 * A customer belongs to the FIRST ad they came through (users.ad_source); their orders after that count for the ad.
 * View: admin, manager, marketer (dashboard.view); new links and archiving: admin, marketer (ads.manage).
 * Money in the report is the customers' paid order totals, not the shop's revenue rule (that stays in «Аналитика»).
 */
@Injectable()
export class AdminAdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly webLogin: CustomerWebLoginService,
  ) {}

  private async linkFor(code: string): Promise<string | null> {
    const bot = await this.webLogin.bot();
    return bot ? `https://t.me/${bot}?start=ad_${code}` : null;
  }

  async report(days: number, now = new Date()): Promise<{ days: number; from: string; rows: AdRow[] }> {
    const from = new Date(now.getTime() - days * 86_400_000);
    const paid = PAID_STATUSES as string[];
    const [links, starts, opened, orders] = await Promise.all([
      this.prisma.ad_links.findMany({ orderBy: { created_at: 'desc' } }),
      this.prisma.$queryRaw<{ source: string; n: bigint }[]>`
        SELECT source, COUNT(DISTINCT telegram_user_id) AS n FROM ad_touches WHERE created_at >= ${from} GROUP BY source`,
      this.prisma.$queryRaw<{ source: string; n: bigint }[]>`
        SELECT u.ad_source AS source, COUNT(DISTINCT u.id) AS n FROM users u
        WHERE u.ad_source IS NOT NULL AND u.is_test = false
          AND EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id = u.id AND e.event = 'app_open'
                      AND e.created_at >= GREATEST(u.ad_source_at, ${from}))
        GROUP BY 1`,
      this.prisma.$queryRaw<{ source: string; orders: bigint; paid_orders: bigint; paid_uzs: bigint }[]>`
        SELECT u.ad_source AS source, COUNT(o.id) AS orders,
          COUNT(o.id) FILTER (WHERE o.status::text = ANY(${paid}::text[])) AS paid_orders,
          COALESCE(SUM(o.total_uzs) FILTER (WHERE o.status::text = ANY(${paid}::text[])), 0)::bigint AS paid_uzs
        FROM orders o JOIN users u ON u.id = o.user_id
        WHERE u.ad_source IS NOT NULL AND u.is_test = false AND o.is_test = false AND o.status <> 'cancelled'
          AND o.created_at >= GREATEST(u.ad_source_at, ${from})
        GROUP BY 1`,
    ]);
    const productIds = links.map((l) => l.product_id).filter((x): x is string => !!x);
    const products = productIds.length ? await this.prisma.products.findMany({ where: { id: { in: productIds } }, select: { id: true, name_ru: true, sku: true } }) : [];
    const num = (rows: { source: string; n: bigint }[], s: string) => Number(rows.find((r) => r.source === s)?.n ?? 0);

    // every link made in the admin, plus hand-made codes that brought someone in the period
    const sources = [...links.map((l) => l.code)];
    for (const r of [...starts, ...opened, ...orders]) if (!sources.includes(r.source)) sources.push(r.source);

    const rows: AdRow[] = [];
    for (const source of sources) {
      const link = links.find((l) => l.code === source);
      const p = link?.product_id ? products.find((x) => x.id === link.product_id) : undefined;
      const o = orders.find((r) => r.source === source);
      rows.push({
        source,
        name: link?.name ?? null,
        product: p ? { id: p.id, name: p.name_ru, sku: p.sku } : null,
        link: await this.linkFor(source),
        archived: !!link?.archived_at,
        starts: num(starts, source),
        opened_shop: num(opened, source),
        orders: Number(o?.orders ?? 0),
        paid_orders: Number(o?.paid_orders ?? 0),
        paid_uzs: Number(o?.paid_uzs ?? 0),
      });
    }
    // archived links with nothing in the period stay out of the way
    return { days, from: from.toISOString(), rows: rows.filter((r) => !r.archived || r.starts || r.orders) };
  }

  async create(staffId: string, dto: AdLinkDto) {
    if (await this.prisma.ad_links.findUnique({ where: { code: dto.code } })) throw new ConflictException({ code: 'AD_CODE_TAKEN', message: 'Такой код уже есть — придумайте другой' });
    if (dto.product_id && !(await this.prisma.products.findUnique({ where: { id: dto.product_id }, select: { id: true } }))) throw new NotFoundException('Товар не найден');
    await this.prisma.$transaction(async (tx) => {
      await tx.ad_links.create({ data: { code: dto.code, name: dto.name, product_id: dto.product_id ?? null, created_by: staffId } });
      await this.audit.log({ staffId, action: 'ad_link.created', entityType: 'ad_link', after: dto }, tx);
    });
    return { code: dto.code, link: await this.linkFor(dto.code) };
  }

  async archive(staffId: string, code: string, archived: boolean) {
    const before = await this.prisma.ad_links.findUnique({ where: { code } });
    if (!before) throw new NotFoundException('Ссылка не найдена');
    await this.prisma.$transaction(async (tx) => {
      await tx.ad_links.update({ where: { code }, data: { archived_at: archived ? (before.archived_at ?? new Date()) : null } });
      await this.audit.log({ staffId, action: archived ? 'ad_link.archived' : 'ad_link.restored', entityType: 'ad_link', before: { code }, after: { code, archived } }, tx);
    });
    return { code, archived };
  }
}

@ApiTags('staff: ads')
@ApiBearerAuth()
@UseGuards(StaffGuard)
@Controller('staff/ads')
export class AdminAdsController {
  constructor(private readonly ads: AdminAdsService) {}

  @Get()
  @RequirePermission('dashboard.view')
  report(@Query() q: AdsQuery) {
    return this.ads.report(q.days);
  }

  @Post('links')
  @RequirePermission('ads.manage')
  create(@CurrentStaff() me: StaffContext, @Body() dto: AdLinkDto) {
    return this.ads.create(me.staff.id, dto);
  }

  @Post('links/:code/archive')
  @HttpCode(200)
  @RequirePermission('ads.manage')
  archive(@CurrentStaff() me: StaffContext, @Param('code') code: string, @Body() dto: AdLinkArchiveDto) {
    return this.ads.archive(me.staff.id, code, dto.archived);
  }
}
