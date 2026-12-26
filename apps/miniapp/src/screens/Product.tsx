import { useEffect, useState } from 'react';
import { ProductCashback } from '../components/Bonus';
import { track } from '../lib/analytics';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { countryName, formLabel, money, pricePerDay, shortNameOf, textOf } from '../lib/format';
import { PromoLabelBadge } from '../components/Campaign';
import { pluralForm, useI18n, type MessageKey } from '../lib/i18n';
import { usePageMeta } from '../lib/seo';
import { daysText } from '../lib/shop';
import { useCart, useProduct, useShopTexts } from '../lib/queries';
import { useQuickCart } from '../lib/quick-cart';
import { QuickAdd, useQuickNotify, WaitlistButton } from '../components/QuickAdd';
import { BioIcon, CartIcon, ChevronIcon, DoctorIcon, LeafIcon, ShieldIcon, TestedIcon, type Icon } from '../components/Icons';
import { useSheets } from '../components/Sheets';
import type { ProductCard } from '../lib/types';
import { useUnderOrderDays, useUnderOrderText } from '../components/CrossBorder';
import { tapHaptic } from '../lib/telegram';
import { Picture, SafeImg } from '../components/Picture';
import { ClampText } from '../components/ClampText';
import { ProductReviewsBlock, RatingLine } from '../components/Reviews';
import { PerfectPair } from '../components/PerfectPair';
import { VariantChips } from '../components/Variants';
import { Empty, ErrorState, FavoriteButton, Loading, Price, ProductStrip } from '../components/ui';

/** The verdict folds earlier than other long texts: about four lines on a phone (D-83). */
const VERDICT_CHARS = 170;

/** D-83: «Как принимать», «Состав», «Противопоказания» — folded rows; a row with nothing to say is not shown. */
const FOLDS: [title: MessageKey, fields: string[]][] = [
  ['product.howToTake', ['directions']],
  ['product.composition', ['composition', 'nutrition']],
  ['product.warnings', ['warnings']],
];

/**
 * Product detail (Master TZ §5, Flow §5). D-83: the first screen is the photo, the name, the price, when it comes and the
 * verdict; everything else is one tap away in folded rows.
 */
export function Product() {
  const { id = '' } = useParams();
  const { t, lang } = useI18n();
  const uo = useUnderOrderText();
  const uoDays = useUnderOrderDays();
  const product = useProduct(id);
  const texts = useShopTexts();
  const [imageIdx, setImageIdx] = useState(0);
  const productId = product.data?.id;
  useEffect(() => {
    if (productId) track('product_view', { product_id: productId }); // the address may be a slug (release 6)
  }, [productId]);
  useEffect(() => setImageIdx(0), [id]); // D-79: another pack size is another product — its photos start from the first

  // release 6: «Магний B6 Щит — Evalar — VITALO» in the tab and in Google
  const d = product.data;
  usePageMeta(d ? [shortNameOf(d, lang), (lang === 'uz' && d.brand_name_uz) || d.brand_name_ru || d.brand].filter(Boolean).join(' — ') : null, d ? textOf(d, 'doctor_verdict', lang) : null);

  if (product.isPending) return <div className="page"><Loading variant="product" /></div>;
  if (product.isError) {
    if (product.error instanceof ApiError && product.error.status === 404) return <Empty>{t('product.notFound')}</Empty>;
    return <ErrorState error={product.error} onRetry={() => void product.refetch()} />;
  }

  const p = product.data;
  const images = p.media.filter((m) => m.type === 'image');
  const documents = p.media.filter((m) => m.type === 'document');
  const short = shortNameOf(p, lang);
  const substance = textOf(p, 'substance_form', lang);
  const dayWord = (n: number) => t(`card.day.${pluralForm(n)}` as MessageKey);
  const verdict = textOf(p, 'doctor_verdict', lang);
  const shell = textOf(p, 'shell', lang);
  const brandName = (lang === 'uz' && p.brand_name_uz) || p.brand_name_ru || p.brand;
  const about = textOf(p, 'short_description', lang);
  const terms = p.cross_border_terms ?? p.under_order;
  const guarantee = terms?.guarantee_days ?? 21;
  const eta = texts.data?.delivery_terms?.tashkent;
  const tashkent = eta && daysText(eta.min_days, eta.max_days, texts.data?.delivery_days_label, lang);
  const brandWhy = (lang === 'uz' && p.brand_why_uz) || p.brand_why_ru;

  return (
    <div className="page product">
      <div className="gallery">
        {images[imageIdx] && (
          <Picture
            src={{ webp: images[imageIdx].url, jpeg: images[imageIdx].url_jpeg, width: images[imageIdx].width, height: images[imageIdx].height }}
            alt={short}
            eager={imageIdx === 0}
          />
        )}
        <FavoriteButton productId={p.id} className="gallery-fav" />
        {/* 6а-В: the manual promo label (a running sale shows its own prices instead) */}
        {p.promo_label && !p.campaign && <PromoLabelBadge label={p.promo_label} className="gallery-label" />}
      </div>
      {images.length > 1 && (
        <div className="thumbs">
          {images.map((m, i) => (
            <button key={m.url} className={i === imageIdx ? 'is-on' : ''} onClick={() => setImageIdx(i)}>
              <SafeImg src={m.thumb_url ?? m.url} alt="" width={56} height={56} loading="lazy" decoding="async" />
            </button>
          ))}
        </div>
      )}

      {/* 2.3: the short name; the substance form and the brand are in «О товаре и бренде» (D-83) */}
      <h1 className="product-title">{short}</h1>
      {/* 3.10-Б: «★ 4,8 (18 отзывов)» — only verified buyers' reviews */}
      <RatingLine rating={p.rating} />
      <div className="price-line">
        <Price price={p.price_uzs} old={p.old_price_uzs} size="lg" campaign={p.campaign} />
        {p.in_stock ? (
          <div className="stock is-in">{tashkent ? t('product.inStockTerm', { days: tashkent }) : t('product.inStock')}</div>
        ) : p.cross_border ? (
          <div className="stock is-usa">{uoDays(terms)}</div>
        ) : (
          <div className="stock is-out">{t('product.outOfStock')}</div>
        )}
      </div>
      {p.course_days ? (
        <p className="lasts">
          {t('card.lasts', { n: p.course_days, d: dayWord(p.course_days), price: money(pricePerDay(p.price_uzs, p.course_days), lang) })}
        </p>
      ) : null}
      {/* D-79 «Фасовка»: 60 / 120 капсул — each button opens that pack size (its own price and stock) */}
      <VariantChips variants={p.variants} />
      {/* D-60: what «под заказ» means before the customer pays — the main thing in one line, the rest on tap */}
      {p.cross_border && !p.in_stock && (
        <details className="notice notice-info usa-note">
          <summary>{uo('brief', terms, { days: guarantee })}</summary>
          <p>{uo('note', terms, { days: guarantee })}</p>
        </details>
      )}
      {verdict && (
        <section className="verdict">
          <h2>
            <DoctorIcon width={18} height={18} /> {t('card.verdict')}
          </h2>
          <ClampText className="pre" text={verdict} chars={VERDICT_CHARS} />
        </section>
      )}
      <StandardStrip product={p} />

      <div className="fold-list">
        {FOLDS.map(([title, fields]) => {
          const texts = fields.map((f) => [f, textOf(p, f, lang)] as const).filter(([, text]) => text);
          return texts.length ? (
            <details key={title} className="fold">
              <summary>{t(title)}</summary>
              <div className="fold-body">
                {texts.map(([f, text]) => (
                  <div key={f}>
                    {f === 'nutrition' && <h3>{t('product.nutrition')}</h3>}
                    <p className="pre">{text}</p>
                  </div>
                ))}
              </div>
            </details>
          ) : null;
        })}
        {/* the full name is not shown here: it stays for search (2.3 fixes) */}
        <details className="fold">
          <summary>{t('product.aboutBrand')}</summary>
          <div className="fold-body">
            {about && <p className="pre">{about}</p>}
            <dl className="props">
              <dt>{t('card.brand')}</dt>
              <dd>
                {/* 2.2: the brand page — logo, «Почему … в VITALO», all its products */}
                {p.brand_slug ? (
                  <Link className="link" to={`/brand/${p.brand_slug}`}>
                    {brandName}
                  </Link>
                ) : (
                  brandName
                )}
              </dd>
              {substance && (
                <>
                  <dt>{t('card.substance')}</dt>
                  <dd>{substance}</dd>
                </>
              )}
              <dt>{t('product.manufacturer')}</dt>
              <dd>{p.manufacturer}</dd>
              {p.country && (
                <>
                  <dt>{t('product.country')}</dt>
                  <dd>{countryName(p.country, lang)}</dd>
                </>
              )}
              {p.form && (
                <>
                  <dt>{t('product.form')}</dt>
                  <dd>{formLabel(p.form, lang)}</dd>
                </>
              )}
              {shell && (
                <>
                  <dt>{t('card.shell')}</dt>
                  <dd>{shell}</dd>
                </>
              )}
            </dl>
            {/* «Почему [бренд] отобран в VITALO»; no text — no block */}
            {brandWhy && (
              <div className="why-brand">
                <h3>{t('card.whyBrand', { brand: brandName })}</h3>
                <p className="pre">{brandWhy}</p>
              </div>
            )}
            {/* Only when the product really has documents uploaded. */}
            {documents.length > 0 && (
              <div className="docs">
                <h3>{t('product.documents')}</h3>
                {documents.map((d) => (
                  <a key={d.url} href={d.url} target="_blank" rel="noreferrer" className="link">
                    {d.title ?? d.url}
                  </a>
                ))}
              </div>
            )}
          </div>
        </details>
        <AskSpecialist id={p.id} name={short} />
      </div>
      <ProductCashback price={p.price_uzs} />
      {/* 4.1 «Идеальная пара»: by an approved synergy rule or chosen in the admin */}
      <PerfectPair pair={p.pair} />

      {/* 3.10-Б: «Отзывы покупателей» — only from delivered orders, after moderation */}
      <ProductReviewsBlock productId={p.id} />

      <ProductStrip title={t('product.similar')} products={p.similar} />
      <ProductStrip title={t('product.alsoBought')} products={p.also_bought} />
      {/* Mandatory note, once, as the last block (the fixed bottom belongs to the buy panel); edited in Настройки → Тексты. */}
      {texts.data && <p className="disclaimer-block">{lang === 'uz' ? texts.data.product_disclaimer.uz : texts.data.product_disclaimer.ru}</p>}

      <BuyPanel product={p} />
    </div>
  );
}

/**
 * Always on screen (F2, 2.3 fixes; 6а-Б: one storey — the price is in the page, no second price line here): one row of 48 px buttons — «В корзину» (filled, ~60%)
 * and «Купить сейчас» (outlined, ~40%); once the product is in the cart: «− n +» and «Перейти в корзину · сумма».
 */
function BuyPanel({ product: p }: { product: ProductCard }) {
  const { t, lang } = useI18n();
  const notify = useQuickNotify();
  const cart = useCart(null);
  const { qty, set } = useQuickCart(p.id, notify);
  const total = cart.data ? cart.data.goods_total_uzs - cart.data.discount_total_uzs : null;
  const soldOut = !p.in_stock && !p.cross_border && qty === 0;

  return (
    <div className="buy-panel" role="region" aria-label={t('product.addToCart')}>
      <div className="buy-panel-main">
        {soldOut ? (
          <WaitlistButton productId={p.id} variant="panel" />
        ) : qty === 0 ? (
          // 23.11.2026: no «Купить сейчас» — like the big shops, everything goes through the cart
          <button
            type="button"
            className="btn buy-add"
            onClick={() => {
              tapHaptic();
              set(1);
              track('add_to_cart', { product_id: p.id, source: 'product' });
              if (p.campaign) track('campaign_add_to_cart', { campaign_id: p.campaign.id, product_id: p.id });
            }}
          >
            <CartIcon width={20} height={20} />
            <span>{t('product.addToCart')}</span>
          </button>
        ) : (
          <>
            <QuickAdd productId={p.id} inStock={p.in_stock || !!p.cross_border} variant="panel" campaignId={p.campaign?.id} />
            <Link to="/cart" className="btn to-cart">
              <span>{t('panel.toCart')}</span>
              {total !== null && <small>{money(total, lang)}</small>}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

/** 2.3: «Стандарт VITALO» — D-83: small marks in one scrolling line under the verdict; only the badges the product has; Halal / VEGE by D-32 (never for «Нет» / «Не знаю»). */
function StandardStrip({ product: p }: { product: ProductCard }) {
  const { t } = useI18n();
  const chips: [Icon, MessageKey][] = [];
  if (p.std_bioavailability) chips.push([BioIcon, 'card.stdBio']);
  if (p.std_tested) chips.push([TestedIcon, 'card.stdTested']);
  if (p.std_original) chips.push([ShieldIcon, 'card.stdOriginal']);
  const hv = { halal: 'card.halal', vege: 'card.vege', halal_vege: 'card.halalVege' } as const;
  if (p.halal_vege && p.halal_vege in hv) chips.push([LeafIcon, hv[p.halal_vege as keyof typeof hv]]);
  if (!chips.length) return null;
  return (
    <div className="std-line scroll-x" role="group" aria-label={t('card.standard')}>
      {chips.map(([I, key]) => (
        <span key={key} className="std-chip">
          <I width={15} height={15} /> {t(key)}
        </span>
      ))}
    </div>
  );
}

/** «Спросить специалиста» — the last row of the folded list; opens the in-app sheet with this product attached (6а-Д). */
function AskSpecialist({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const { openAsk } = useSheets();
  return (
    <button type="button" className="fold-row" onClick={() => openAsk({ product: { id, name }, topic: 'product', source: 'product' })}>
      <span>{t('card.askTitle')}</span>
      <ChevronIcon width={18} height={18} aria-hidden />
    </button>
  );
}
