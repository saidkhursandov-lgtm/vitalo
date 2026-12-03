-- «О здоровье»: health articles with photos. Only ADDS things (rules for the production database): one new table and
-- its indexes. Nothing is changed, renamed or deleted.
CREATE TABLE IF NOT EXISTS "articles" (
  "id"           UUID         NOT NULL,
  "slug"         TEXT         NOT NULL,
  "title_ru"     TEXT         NOT NULL,
  "title_uz"     TEXT,
  "summary_ru"   TEXT,
  "summary_uz"   TEXT,
  "cover_url"    TEXT,
  "cover_jpeg"   TEXT,
  "blocks"       JSONB        NOT NULL DEFAULT '[]',
  "status"       TEXT         NOT NULL DEFAULT 'draft',
  "published_at" TIMESTAMP(3),
  "created_by"   UUID,
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "articles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "articles_slug_key" ON "articles"("slug");
CREATE INDEX IF NOT EXISTS "articles_status_published_at_idx" ON "articles"("status", "published_at");
