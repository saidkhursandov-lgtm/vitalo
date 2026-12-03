import { Controller, Get, Injectable, Module, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { toShopArticle, toShopCard, type ArticleLang } from './articles';

const PUBLISHED = (now: Date) => ({ status: 'published', published_at: { lte: now } });

@Injectable()
export class ArticlesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Published articles, newest first. */
  async list(lang: ArticleLang, now = new Date()) {
    const rows = await this.prisma.articles.findMany({ where: PUBLISHED(now), orderBy: { published_at: 'desc' }, take: 100 });
    return rows.map((a) => toShopCard(a, lang));
  }

  /** One published article by its address; a draft or an archived one is «not found». */
  async get(slug: string, lang: ArticleLang, now = new Date()) {
    const a = await this.prisma.articles.findFirst({ where: { slug, ...PUBLISHED(now) } });
    if (!a) throw new NotFoundException('Article not found');
    return toShopArticle(a, lang);
  }
}

const langOf = (lang?: string): ArticleLang => (lang === 'uz' ? 'uz' : 'ru');

@ApiTags('articles')
@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  @ApiQuery({ name: 'lang', required: false, enum: ['ru', 'uz'] })
  list(@Query('lang') lang?: string) {
    return this.articles.list(langOf(lang));
  }

  @Get(':slug')
  @ApiQuery({ name: 'lang', required: false, enum: ['ru', 'uz'] })
  get(@Param('slug') slug: string, @Query('lang') lang?: string) {
    return this.articles.get(slug, langOf(lang));
  }
}

@Module({ controllers: [ArticlesController], providers: [ArticlesService] })
export class ArticlesModule {}
