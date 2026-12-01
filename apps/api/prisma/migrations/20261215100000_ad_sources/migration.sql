-- #180 «Реклама»: which ad link brought a customer. Only ADDS things (rules for the production database): two new
-- tables, two new nullable columns, indexes. Nothing is changed, renamed or deleted.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ad_source" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ad_source_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ad_links" (
  "code"        TEXT         NOT NULL,
  "name"        TEXT         NOT NULL,
  "product_id"  UUID,
  "created_by"  UUID,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archived_at" TIMESTAMP(3),
  CONSTRAINT "ad_links_pkey" PRIMARY KEY ("code")
);

CREATE TABLE IF NOT EXISTS "ad_touches" (
  "id"               UUID         NOT NULL,
  "telegram_user_id" BIGINT       NOT NULL,
  "source"           TEXT         NOT NULL,
  "via"              TEXT         NOT NULL DEFAULT 'bot',
  "created_at"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ad_touches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ad_touches_source_created_at_idx" ON "ad_touches"("source", "created_at");
CREATE INDEX IF NOT EXISTS "ad_touches_telegram_user_id_created_at_idx" ON "ad_touches"("telegram_user_id", "created_at");
CREATE INDEX IF NOT EXISTS "users_ad_source_idx" ON "users"("ad_source") WHERE "ad_source" IS NOT NULL;
