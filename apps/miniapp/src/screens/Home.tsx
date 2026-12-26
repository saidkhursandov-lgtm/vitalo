import { Link, useNavigate } from 'react-router-dom';
import { SearchIcon } from '../components/Icons';
import { ErrorState, Loading, ProductStrip } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { useBanners, useCategories, useFreeShipping, useHomeStrips, useShopTexts } from '../lib/queries';
import { HelpButton, HomeCarousel, HowToOrder } from '../components/HomeBlocks';
import { NeedGrid } from '../components/CatalogLayers';
import { ActiveOrderBar } from '../components/OrderNotices';
import { BundleStrip } from '../components/Bundles';

/**
 * Home (Flow §3, D-83): search, «Что вам нужно?» — all needs at once, «Популярное» on the first screen, sets, the banner, new
 * arrivals and help. Product types, brands and «Как VITALO отбирает добавки» are in the catalog.
 */
export function Home() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const categories = useCategories();
  // 6а-Б: «Популярное» — in stock in Tashkent; «Новинки» — newest, «под заказ» included, without repeats
  const strips = useHomeStrips();
  const shop = useShopTexts();
  const freeShipping = useFreeShipping();
  const banners = useBanners(lang);

  const onSale = banners.data?.some((b) => b.kind === 'campaign' && b.campaign) ?? false;
  const carousel = (
    <HomeCarousel firstOrderFree={freeShipping.data?.first_order_free ?? false} freeFromUzs={freeShipping.data?.from_uzs ?? null} banners={banners.data} />
  );

  return (
    <div className="page home">
      {/* Search is the main element: a big field that opens the search screen with the keyboard up. */}
      <button type="button" className="search-hero" onClick={() => navigate('/search')}>
        <SearchIcon width={22} height={22} />
        <span>{t('home.search')}</span>
      </button>
      {/* 3.2: the newest unfinished order right under the search */}
      <ActiveOrderBar />

      {/* D-83: only a running sale takes the best place; the shop's own slides are below «Популярное» */}
      {onSale && carousel}

      {categories.isPending ? (
        <Loading variant="chips" />
      ) : categories.isError ? (
        <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
      ) : (
        <section className="section">
          <div className="section-head">
            <h2>{t('home.needs')}</h2>
          </div>
          <NeedGrid items={categories.data.need} />
        </section>
      )}

      <ProductStrip
        title={t('home.popular')}
        products={strips.data?.popular ?? []}
        more={<Link to="/catalog/products?sort=popular" className="link">{t('home.all')}</Link>}
      />
      {strips.isPending && <Loading variant="strip" />}
      {/* 4.3: «Сеты от врача» — right after «Популярное» (nothing when no set is shown) */}
      <BundleStrip />
      {!onSale && carousel}

      <ProductStrip
        title={t('home.new')}
        products={strips.data?.fresh ?? []}
        more={<Link to="/catalog/products?sort=new" className="link">{t('home.all')}</Link>}
      />

      <HelpButton />
      {/* «Как заказать» is the last block of the page */}
      {shop.data?.home_content && <HowToOrder content={shop.data.home_content} />}
    </div>
  );
}
