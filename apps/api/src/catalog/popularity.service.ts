import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

/** «Популярные» counts the jars sold in this many days. */
export const POPULARITY_DAYS = 30;

/**
 * 26.12.2026: products.popularity_30d — jars in real orders of the last 30 days. Nothing filled it before, so
 * «Популярные» showed the newest products. Counted: orders paid or being delivered, not cancelled, returned or test
 * ones. Only changed rows are written; updated_at is left alone (the product itself did not change).
 */
@Injectable()
export class PopularityService {
  private readonly logger = new Logger(PopularityService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  @Interval('popularity', 60 * 60_000)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.run();
      if (n) this.logger.log(`Popularity: ${n} product(s) updated`);
    } catch (e) {
      this.logger.error('Popularity failed', e as Error);
    } finally {
      this.running = false;
    }
  }

  async run(now = new Date()): Promise<number> {
    const since = new Date(now.getTime() - POPULARITY_DAYS * 86_400_000);
    return this.prisma.$executeRaw`
      UPDATE products p SET popularity_30d = s.sold
      FROM (
        SELECT p2.id, COALESCE(SUM(i.qty) FILTER (WHERE o.id IS NOT NULL), 0)::int AS sold
        FROM products p2
        LEFT JOIN order_items i ON i.product_id = p2.id
        LEFT JOIN orders o ON o.id = i.order_id AND o.created_at >= ${since} AND NOT o.is_test
          AND o.status::text IN ('paid', 'picking', 'handed_to_delivery', 'in_transit', 'delivered')
        GROUP BY p2.id
      ) s
      WHERE s.id = p.id AND p.popularity_30d IS DISTINCT FROM s.sold`;
  }
}
