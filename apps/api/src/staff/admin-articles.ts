import { BadRequestException, Body, ConflictException, Controller, Get, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Prisma, type articles } from '@prisma/client';
import { IsArray, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { memoryStorage } from 'multer';
import { ARTICLE_STATUSES, cleanBlocks, COVER_HEIGHT, COVER_WIDTH, storeArticleImage, type ArticleBlock, type ArticleStatus } from '../articles/articles';
import { slugify } from '../catalog/brand-names';
import { PrismaService } from '../prisma/prisma.service';
import { FILE_STORAGE, type FileStorage } from '../storage/file-storage';
import { detectImage, MAX_PHOTO_BYTES } from './admin-products';
import { AuditService } from './audit.service';
import { CurrentStaff, RequirePermission, StaffContext, StaffGuard } from './staff-auth';

export class CreateArticleDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(140) title_ru!: string;
}

export class UpdateArticleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(140) title_ru?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(140) title_uz?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) summary_ru?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) summary_uz?: string;
  @ApiPropertyOptional({ description: 'Адрес: латиница, цифры и дефис' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'Адрес — только латинские буквы, цифры и дефис' })
  @MaxLength(80)
  slug?: string;
  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } }) @IsOptional() @IsArray() blocks?: unknown[];
  @ApiPropertyOptional({ enum: ARTICLE_STATUSES }) @IsOptional() @IsIn(ARTICLE_STATUSES) status?: ArticleStatus;
}

const clean = (s?: string) => (s === undefined ? undefined : s.trim() || null);

/** Маркетинг → Статьи: drafts, photos, publish, archive (never delete). */
@Injectable()
export class AdminArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  list() {
    return this.prisma.articles.findMany({ orderBy: [{ updated_at: 'desc' }], take: 200 });
  }

  async get(id: string): Promise<articles> {
    const a = await this.prisma.articles.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Article not found');
    return a;
  }

  private async freeSlug(title: string, own?: string) {
    const base = slugify(title) || 'article';
    const taken = new Set((await this.prisma.articles.findMany({ where: { slug: { startsWith: base }, ...(own && { id: { not: own } }) }, select: { slug: true } })).map((r) => r.slug));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  }

  /** A new article starts as a draft with one empty paragraph; nobody sees it until it is published. */
  async create(staffId: string, dto: CreateArticleDto) {
    const a = await this.prisma.articles.create({
      data: { title_ru: dto.title_ru.trim(), slug: await this.freeSlug(dto.title_ru), created_by: staffId, blocks: [{ type: 'text', ru: '', uz: '' }] },
    });
    await this.audit.log({ staffId, action: 'article.created', entityType: 'article', entityId: a.id, after: { title_ru: a.title_ru, slug: a.slug } });
    return a;
  }

  async update(staffId: string, id: string, dto: UpdateArticleDto) {
    const before = await this.get(id);
    const blocks = dto.blocks === undefined ? undefined : cleanBlocks(dto.blocks);
    const next = {
      title_ru: dto.title_ru?.trim() ?? before.title_ru,
      blocks: blocks ?? (before.blocks as unknown as ArticleBlock[]),
      status: dto.status ?? before.status,
    };
    if (next.status === 'published' && !next.blocks.some((b) => b.type === 'text' && (b.ru || b.uz))) {
      throw new BadRequestException({ code: 'ARTICLE_EMPTY', message: 'В статье нет текста — допишите её, потом публикуйте.' });
    }
    if (dto.slug && dto.slug !== before.slug && (await this.prisma.articles.count({ where: { slug: dto.slug, id: { not: id } } }))) {
      throw new ConflictException({ code: 'ARTICLE_SLUG_TAKEN', message: 'Такой адрес уже занят другой статьёй.' });
    }
    // the first publish sets the date (it stays when the article is fixed later or comes back from the archive)
    const publishedAt = next.status === 'published' && !before.published_at ? new Date() : undefined;
    const a = await this.prisma.articles.update({
      where: { id },
      data: {
        title_ru: next.title_ru,
        title_uz: clean(dto.title_uz),
        summary_ru: clean(dto.summary_ru),
        summary_uz: clean(dto.summary_uz),
        slug: dto.slug,
        status: next.status,
        ...(blocks && { blocks: blocks as unknown as Prisma.InputJsonArray }),
        ...(publishedAt && { published_at: publishedAt }),
      },
    });
    const action = before.status !== a.status ? `article.${a.status}` : 'article.updated';
    await this.audit.log({ staffId, action, entityType: 'article', entityId: id, before: { status: before.status, title_ru: before.title_ru }, after: { status: a.status, title_ru: a.title_ru } });
    return a;
  }

  private file(file: Pick<Express.Multer.File, 'buffer'> | undefined) {
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Send the image in the "file" field' });
    if (!detectImage(file.buffer)) throw new BadRequestException({ code: 'UNSUPPORTED_IMAGE', message: 'Только JPG, PNG или WebP' });
    return file.buffer;
  }

  private store(id: string, kind: 'cover' | 'photo', buffer: Buffer) {
    return storeArticleImage(this.storage, id, kind, buffer).catch(() => {
      throw new BadRequestException({ code: 'UNSUPPORTED_IMAGE', message: 'Картинку не удалось прочитать' });
    });
  }

  async uploadCover(staffId: string, id: string, file: Pick<Express.Multer.File, 'buffer'> | undefined) {
    const before = await this.get(id);
    const stored = await this.store(id, 'cover', this.file(file));
    const a = await this.prisma.articles.update({ where: { id }, data: { cover_url: stored.url, cover_jpeg: stored.jpeg } });
    for (const u of [before.cover_url, before.cover_jpeg]) if (u) await this.storage.remove(u).catch(() => undefined);
    await this.audit.log({ staffId, action: 'article.cover_uploaded', entityType: 'article', entityId: id, after: { url: stored.url } });
    return a;
  }

  async removeCover(staffId: string, id: string) {
    const before = await this.get(id);
    const a = await this.prisma.articles.update({ where: { id }, data: { cover_url: null, cover_jpeg: null } });
    for (const u of [before.cover_url, before.cover_jpeg]) if (u) await this.storage.remove(u).catch(() => undefined);
    await this.audit.log({ staffId, action: 'article.cover_removed', entityType: 'article', entityId: id });
    return a;
  }

  /** A photo for the text: stored and returned; the admin panel puts it into the blocks and saves the article. */
  async uploadPhoto(id: string, file: Pick<Express.Multer.File, 'buffer'> | undefined) {
    await this.get(id);
    return this.store(id, 'photo', this.file(file));
  }
}

const upload = () => UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } }));
const fileBody = () => ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } });

@ApiTags('staff: articles')
@ApiBearerAuth()
@UseGuards(StaffGuard)
@RequirePermission('marketing.content')
@Controller('staff/articles')
export class AdminArticlesController {
  constructor(private readonly articles: AdminArticlesService) {}

  @Get()
  async list() {
    return { items: await this.articles.list(), cover: { width: COVER_WIDTH, height: COVER_HEIGHT } };
  }

  @Post()
  create(@CurrentStaff() me: StaffContext, @Body() dto: CreateArticleDto) {
    return this.articles.create(me.staff.id, dto);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.articles.get(id);
  }

  @Patch(':id')
  update(@CurrentStaff() me: StaffContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateArticleDto) {
    return this.articles.update(me.staff.id, id, dto);
  }

  @Post(':id/cover')
  @ApiConsumes('multipart/form-data')
  @fileBody()
  @upload()
  uploadCover(@CurrentStaff() me: StaffContext, @Param('id', new ParseUUIDPipe()) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.articles.uploadCover(me.staff.id, id, file);
  }

  @Post(':id/cover/remove')
  removeCover(@CurrentStaff() me: StaffContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.articles.removeCover(me.staff.id, id);
  }

  @Post(':id/photos')
  @ApiConsumes('multipart/form-data')
  @fileBody()
  @upload()
  uploadPhoto(@Param('id', new ParseUUIDPipe()) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.articles.uploadPhoto(id, file);
  }
}
