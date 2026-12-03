-- «Свой баннер акции»: a sale may have its own picture for the home carousel (RU and/or UZ, 3:1, WebP + JPEG).
-- No picture — the shop keeps drawing the slide from the template. Only ADDS nullable columns (rules for the production database).
ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "banner_ru_url" TEXT;
ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "banner_ru_jpeg" TEXT;
ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "banner_uz_url" TEXT;
ALTER TABLE "promotions" ADD COLUMN IF NOT EXISTS "banner_uz_jpeg" TEXT;
