import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, qs } from './api';
import type { PromoApplyResult } from '../components/Promo';
import type { Lang, Article, ArticleCard, BonusAccount, ShopBundle, OrderReturns, ProductReviews, ReviewableItem, ReviewFormInfo } from './types';
import { applyCart, rememberWarnings } from './cart-cache';
import { useAuthed } from './auth';
import type { Address, AiState, BankTransfer, BrandCard, BrandPage, CampaignPage, Cart, CartCount, CartUpsell, CompatState, CategoryTrees, CheckoutDefaults, DeliveryEta, FreeShipping, CentreCounts, CentreList, ActiveOrder, LegalDocument, LegalStatus, Order, OrderListItem, Page, ProductCard, ProductListItem, Region, ShopBanner, ShopInfo, SupportThread } from './types';

export type Sort = 'popular' | 'price_asc' | 'price_desc' | 'new';

export interface ProductFilters {
  category?: string;
  brand?: string[];
  form?: string[];
  price_min?: number;
  price_max?: number;
  in_stock?: boolean;
  sort?: Sort;
}

export interface CityRef {
  region_id: string;
  city_id: string;
}

const nextPage = <T,>(last: Page<T>) => (last.page < last.total_pages ? last.page + 1 : undefined);

// ---------- catalog (public) ----------

export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api<CategoryTrees>('/catalog/categories'), staleTime: 300_000 });
export const useBrands = () => useQuery({ queryKey: ['brands'], queryFn: () => api<{ brand: string }[]>('/catalog/brands'), staleTime: 300_000 });
/** 2.2: «Проверенные бренды» — only brands with products in stock (the server decides). */
/** 6а-Б: «Популярное» and «Новинки» of the home page (one request, no product twice). */
export const useHomeStrips = () =>
  useQuery({ queryKey: ['home', 'strips'], queryFn: () => api<{ popular: ProductListItem[]; fresh: ProductListItem[] }>('/catalog/home'), staleTime: 60_000 });
export const useBrandShowcase = () => useQuery({ queryKey: ['brands', 'showcase'], queryFn: () => api<BrandCard[]>('/catalog/brands/showcase'), staleTime: 300_000 });
export const useBrandPage = (slug: string) =>
  useQuery({ queryKey: ['brands', 'page', slug], queryFn: () => api<BrandPage>(`/catalog/brands/${encodeURIComponent(slug)}`), staleTime: 300_000 });
/** 3.7: «Все товары акции»; 404 — the sale ended or has not started. */
/** «О здоровье»: published articles (no login needed — a link from the bot opens one directly). */
export const useArticles = (lang: Lang) => useQuery({ queryKey: ['articles', lang], queryFn: () => api<ArticleCard[]>(`/articles${qs({ lang })}`), staleTime: 60_000 });
export const useArticle = (slug: string, lang: Lang) => useQuery({ queryKey: ['articles', lang, slug], queryFn: () => api<Article>(`/articles/${encodeURIComponent(slug)}${qs({ lang })}`), staleTime: 60_000 });

export const useCampaignPage = (slug: string) =>
  useQuery({ queryKey: ['campaigns', 'page', slug], queryFn: () => api<CampaignPage>(`/catalog/campaigns/${encodeURIComponent(slug)}`), staleTime: 60_000, retry: false });
export const useForms = () => useQuery({ queryKey: ['forms'], queryFn: () => api<{ form: string }[]>('/catalog/forms'), staleTime: 300_000 });
export const useRegions = () => useQuery({ queryKey: ['regions'], queryFn: () => api<Region[]>('/delivery/regions'), staleTime: 300_000 });

export function useProducts(filters: ProductFilters) {
  return useInfiniteQuery({
    queryKey: ['products', filters],
    queryFn: ({ pageParam }) => api<Page<ProductListItem>>(`/catalog/products${qs({ ...filters, page: pageParam })}`),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });
}

export function useSearch(q: string) {
  return useInfiniteQuery({
    queryKey: ['search', q],
    queryFn: ({ pageParam }) => api<Page<ProductListItem>>(`/catalog/search${qs({ q, page: pageParam })}`),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    enabled: q.trim().length >= 2,
  });
}

/** How many products match the filters (live number on the "Показать N товаров" button). */
export function useProductsCount(filters: ProductFilters) {
  return useQuery({
    queryKey: ['products-count', filters],
    queryFn: async () => (await api<{ total: number }>(`/catalog/products/count${qs({ ...filters, sort: undefined })}`)).total,
    placeholderData: (prev) => prev,
  });
}

/** Texts edited in the admin panel (product disclaimer). */
export const useShopTexts = () => useQuery({ queryKey: ['shop-texts'], queryFn: () => api<ShopInfo>('/catalog/texts'), staleTime: 300_000 });

/** Delivery term for one city (null when there is no tariff). */
export const useDeliveryEta = (city: CityRef | null) =>
  useQuery({
    queryKey: ['eta', city],
    queryFn: () => api<DeliveryEta | null>(`/delivery/eta?region_id=${city!.region_id}&city_id=${city!.city_id}`),
    enabled: !!city,
    staleTime: 300_000,
  });

export const useLegalStatus = () => useQuery({ enabled: useAuthed(), queryKey: ['legal-status'], queryFn: () => api<LegalStatus>('/legal/status'), staleTime: Infinity });
export const useLegalDocuments = () => useQuery({ queryKey: ['legal-docs'], queryFn: () => api<LegalDocument[]>('/legal/documents'), staleTime: 600_000 });

export const useProduct = (id: string) => useQuery({ queryKey: ['product', id], queryFn: () => api<ProductCard>(`/catalog/products/${id}`) });

// ---------- cart ----------

export function useCart(city?: CityRef | null) {
  const client = useQueryClient();
  return useQuery({ enabled: useAuthed(),
    queryKey: ['cart', city ?? null],
    queryFn: async () => {
      const cart = await api<Cart>(`/cart${qs({ ...city })}`);
      rememberWarnings(client, cart.warnings); // shown on the cart screen even if another screen loaded the cart first
      return cart;
    },
  });
}

/**
 * 3.1: 2–3 products under «Добавьте ещё X сум — доставка бесплатна». Asked again when the cart total or the district
 * changes; an empty list = no strip (block off, threshold reached, free first order, not enough products).
 */
/** 3.4: the compatibility block of the cart; refetched when the set of products or the language changes. */
/** 3.8: VITALO AI in the cart; same keys as the specialist block. */
export const useAiCompat = (setKey: string, lang: Lang) =>
  useQuery({ enabled: useAuthed(), queryKey: ['compat-ai', setKey, lang], queryFn: () => api<AiState>('/compat/ai'), placeholderData: (prev) => prev });

export const useCompat = (setKey: string, lang: Lang) =>
  useQuery({ enabled: useAuthed(), queryKey: ['compat', setKey, lang], queryFn: () => api<CompatState>('/compat'), placeholderData: (prev) => prev });

export const useUpsell = (city: CityRef | null, goodsTotal: number) =>
  useQuery({
    queryKey: ['upsell', city, goodsTotal],
    queryFn: () => api<CartUpsell>(`/cart/upsell${qs({ ...city })}`),
    enabled: !!city && goodsTotal > 0,
    placeholderData: (prev) => prev,
  });

/** 4.3 «Сеты от врача»: the sets shown now (every jar in stock) and one set by its address. */
export const useBundles = () => useQuery({ queryKey: ['bundles'], queryFn: () => api<ShopBundle[]>('/catalog/bundles'), staleTime: 60_000 });
export const useBundle = (slug: string) => useQuery({ queryKey: ['bundles', slug], queryFn: () => api<ShopBundle>(`/catalog/bundles/${encodeURIComponent(slug)}`) });

/** Home slide: the free-delivery threshold (from the tariff) and the first-order offer for this customer. */
export const useFreeShipping = () => useQuery({ queryKey: ['free-shipping'], queryFn: () => api<FreeShipping>('/delivery/free-shipping'), staleTime: 60_000 });
/** Banners in the admin order; an empty list = no banner block on the home screen. */
export const useBanners = (lang: Lang) =>
  useQuery({ queryKey: ['banners', lang], queryFn: () => api<ShopBanner[]>(`/catalog/banners?lang=${lang}`), staleTime: 60_000 });

/** Badge in the top bar and the floating cart bar. Uses the read-only counter so it never "eats" the cart warnings. */
export function useCartCount() {
  return useQuery({ enabled: useAuthed(), queryKey: ['cart', 'count'], queryFn: () => api<CartCount>('/cart/count') });
}

/** Every cart mutation returns the fresh cart; we store it and refresh views that depend on a city. */
export function useCartActions() {
  const client = useQueryClient();
  const done = (cart: Cart) => applyCart(client, cart);
  return {
    add: useMutation({
      mutationFn: (v: { product_id: string; qty: number }) => api<Cart>('/cart/items', { method: 'POST', body: v }),
      onSuccess: done,
    }),
    setQty: useMutation({
      mutationFn: (v: { product_id: string; qty: number }) => api<Cart>(`/cart/items/${v.product_id}`, { method: 'PATCH', body: { qty: v.qty } }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (productId: string) => api<Cart>(`/cart/items/${productId}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/**
 * 3.3: the cart's promo code. Apply → the cart with the code, or the server's reason and text (422 PROMO_REJECTED);
 * the code stays on the cart for the checkout. With the district the server also checks free delivery.
 */
export function useCartPromo(city: CityRef | null, lang: Lang) {
  const client = useQueryClient();
  const apply = async (code: string): Promise<PromoApplyResult> => {
    try {
      const cart = await api<Cart>('/cart/promo', { method: 'POST', body: { code, ...city } });
      applyCart(client, cart);
      if (city) client.setQueryData(['cart', city], cart);
      return { ok: true, promo: cart.promo! };
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROMO_REJECTED') {
        return { ok: false, reason: String(e.body.reason), message: String(lang === 'uz' ? e.body.message_uz : e.body.message_ru) };
      }
      throw e;
    }
  };
  const remove = async () => {
    const cart = await api<Cart>(`/cart/promo${qs({ ...city })}`, { method: 'DELETE' });
    applyCart(client, cart);
    if (city) client.setQueryData(['cart', city], cart);
  };
  return { apply, remove };
}

/** 3.10-А: «Списать бонусы» in the cart (kept on the cart; the server counts the amount). */
export function useCartBonus(city: CityRef | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (use: boolean) => api<Cart>('/cart/bonus', { method: 'POST', body: { use, ...city } }),
    onSuccess: (cart) => {
      applyCart(client, cart);
      if (city) client.setQueryData(['cart', city], cart);
    },
  });
}

/** 3.10-А: the balance, when it burns, the rules and the history. */
export const useBonusAccount = () => useQuery({ enabled: useAuthed(), queryKey: ['bonus'], queryFn: () => api<BonusAccount>('/bonus'), staleTime: 30_000 });

// ---------- favorites ----------

export function useFavoriteIds() {
  return useQuery({ enabled: useAuthed(), queryKey: ['favorites', 'ids'], queryFn: async () => new Set(await api<string[]>('/favorites/ids')) });
}

/** 2.4: products the customer waits for («Сообщить о поступлении»). */
export function useWaitlistIds() {
  return useQuery({ enabled: useAuthed(), queryKey: ['waitlist', 'ids'], queryFn: async () => new Set(await api<string[]>('/waitlist/ids')) });
}

/** Subscribes once; the button turns into «Вы в списке ожидания» right after the server answered. */
export function useSubscribeWaitlist() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ status: 'subscribed' | 'already' }>(`/waitlist/${id}`, { method: 'PUT' }),
    onSuccess: (_r, id) => client.setQueryData<Set<string>>(['waitlist', 'ids'], (prev) => new Set(prev).add(id)),
  });
}

/** 2.4 patch: the bell is a switch — the server marks the row «отменена», the bell goes back to empty. */
export function useUnsubscribeWaitlist() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ status: 'cancelled' | 'not_waiting' }>(`/waitlist/${id}`, { method: 'DELETE' }),
    onSuccess: (_r, id) =>
      client.setQueryData<Set<string>>(['waitlist', 'ids'], (prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }),
  });
}

export const useFavorites = () => useQuery({ enabled: useAuthed(), queryKey: ['favorites', 'list'], queryFn: () => api<ProductListItem[]>('/favorites') });

/** Optimistic heart toggle: the icon flips at once and rolls back if the request fails. */
export function useToggleFavorite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api<void>(`/favorites/${id}`, { method: on ? 'PUT' : 'DELETE' }),
    onMutate: async ({ id, on }) => {
      await client.cancelQueries({ queryKey: ['favorites', 'ids'] });
      const prev = client.getQueryData<Set<string>>(['favorites', 'ids']);
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      client.setQueryData(['favorites', 'ids'], next);
      return { prev };
    },
    onError: (_e, _v, ctx) => client.setQueryData(['favorites', 'ids'], ctx?.prev),
    onSettled: () => client.invalidateQueries({ queryKey: ['favorites'] }),
  });
}

// ---------- addresses ----------

export const useAddresses = () => useQuery({ enabled: useAuthed(), queryKey: ['addresses'], queryFn: () => api<Address[]>('/addresses') });

export interface AddressInput extends CityRef {
  label?: string;
  address_text: string;
  latitude?: number | null;
  longitude?: number | null;
  apartment?: string;
  entrance?: string;
  floor?: string;
  landmark?: string;
  is_primary?: boolean;
}

// ---------- 3.6: map ----------

export interface MapConfig {
  available: boolean;
  reason: 'off' | 'no_key' | 'limit' | null;
}

/** Show «Выбрать на карте»? Asked again after 5 minutes (the daily limit may have been reached meanwhile). */
export const useMapConfig = () => useQuery({ enabled: useAuthed(), queryKey: ['map-config'], queryFn: () => api<MapConfig>('/maps/config'), staleTime: 5 * 60_000, retry: false });

/** What the customer confirmed on the map. region_id / city_id: our district when the geocoder matched it. */
export interface MapPick {
  lat: number;
  lon: number;
  street_line: string;
  region_id: string | null;
  city_id: string | null;
}

/** 3.6: a point chosen on the map in the cart waits here for the checkout (new address in the same district). */
export function useCartMapPick(): [MapPick | null, (p: MapPick | null) => void] {
  const client = useQueryClient();
  const pick = useQuery({ queryKey: ['map-pick'], queryFn: () => null as MapPick | null, enabled: false, initialData: null as MapPick | null, staleTime: Infinity, gcTime: Infinity }).data;
  return [pick, (p) => client.setQueryData(['map-pick'], p)];
}

export function useAddressActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['addresses'] });
  return {
    create: useMutation({ mutationFn: (v: AddressInput) => api<Address>('/addresses', { method: 'POST', body: v }), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, ...v }: AddressInput & { id: string }) => api<Address>(`/addresses/${id}`, { method: 'PATCH', body: v }),
      onSuccess: refresh,
    }),
    makePrimary: useMutation({ mutationFn: (id: string) => api<Address[]>(`/addresses/${id}/primary`, { method: 'POST' }), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => api<Address[]>(`/addresses/${id}`, { method: 'DELETE' }), onSuccess: refresh }),
  };
}

// ---------- orders ----------

export const useCheckoutDefaults = () =>
  useQuery({ enabled: useAuthed(), queryKey: ['checkout-defaults'], queryFn: () => api<CheckoutDefaults | null>('/orders/checkout-defaults') });

export function useOrders() {
  return useInfiniteQuery({
    queryKey: ['orders'],
    queryFn: ({ pageParam }) => api<Page<OrderListItem>>(`/orders${qs({ page: pageParam })}`),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });
}

export const useOrder = (id: string) => useQuery({ queryKey: ['order', id], queryFn: () => api<Order>(`/orders/${id}`) });

/** 3.2: the newest unfinished order for the plaque on the home screen. */
export const useActiveOrder = () => useQuery({ enabled: useAuthed(), queryKey: ['orders', 'active'], queryFn: () => api<ActiveOrder>('/orders/active') });

/** 3.2: unread counter on the bell; refreshed every minute and when the app comes back to the screen. */
export const useUnreadCount = () =>
  useQuery({ enabled: useAuthed(), queryKey: ['notifications', 'unread'], queryFn: () => api<CentreCounts>('/notifications/unread'), refetchInterval: 60_000 });

/** 3.2: the notification centre in the current language (titles and lines come ready from the server). */
export const useNotifications = (lang: Lang) => useQuery({ queryKey: ['notifications', 'list', lang], queryFn: () => api<CentreList>(`/notifications${qs({ lang })}`) });

export function useNotificationActions() {
  const client = useQueryClient();
  const refresh = (r: CentreCounts) => {
    client.setQueryData(['notifications', 'unread'], { unread: r.unread, tabs: r.tabs });
    void client.invalidateQueries({ queryKey: ['notifications', 'list'] });
  };
  return {
    read: useMutation({ mutationFn: (id: string) => api<CentreCounts>(`/notifications/${id}/read`, { method: 'POST', body: {} }), onSuccess: refresh }),
    readAll: useMutation({ mutationFn: () => api<CentreCounts & { marked: number }>('/notifications/read-all', { method: 'POST', body: {} }), onSuccess: refresh }),
  };
}

export const useBankTransfer = (id: string) =>
  useQuery({ queryKey: ['order', id, 'bank-transfer'], queryFn: () => api<BankTransfer>(`/orders/${id}/payment/bank-transfer`) });

/**
 * 3.1: the delivery city chosen in the cart or at checkout, shared by both screens (and kept while the Mini App is
 * open), so the district picked in the cart is the one checkout uses. Starts as the primary saved address.
 */
export function useDeliveryCity(): [CityRef | null, (c: CityRef | null) => void] {
  const client = useQueryClient();
  const primary = useAddresses().data?.find((a) => a.is_primary);
  const chosen = useQuery({ queryKey: ['delivery-city'], queryFn: () => null as CityRef | null, enabled: false, initialData: null as CityRef | null, staleTime: Infinity, gcTime: Infinity }).data;
  const city = chosen ?? (primary ? { region_id: primary.region.id, city_id: primary.city.id } : null);
  return [city, (c) => client.setQueryData(['delivery-city'], c)];
}

/** 6а-Д: the customer's questions to the specialist and one conversation. */
export const useSupportThreads = () => useQuery({ queryKey: ['support'], queryFn: () => api<SupportThread[]>('/support/threads') });
export const useSupportThread = (id: string) => useQuery({ queryKey: ['support', id], queryFn: () => api<SupportThread>(`/support/threads/${id}`) });

/** 3.10-Б: products of a delivered order to review (with the status of a review already sent). */
export const useReviewable = (orderId: string) =>
  useQuery({ queryKey: ['reviews', 'pending', orderId], queryFn: () => api<ReviewableItem[]>(`/reviews/pending${qs({ order_id: orderId })}`) });
/** 3.10-В: what of the order may be returned, the deadline and the requests already sent. */
export const useOrderReturns = (orderId: string, enabled = true) =>
  useQuery({ queryKey: ['returns', orderId], queryFn: () => api<OrderReturns>(`/returns/order/${orderId}`), enabled: enabled && !!orderId });
/** 3.10-Б: the bonus for a review and how the name will be signed. */
export const useReviewForm = () => useQuery({ queryKey: ['reviews', 'form'], queryFn: () => api<ReviewFormInfo>('/reviews/form'), staleTime: 300_000 });
/** 3.10-Б: published reviews of a product, 10 per page. */
export function useProductReviews(productId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['reviews', 'product', productId],
    queryFn: ({ pageParam }) => api<ProductReviews>(`/catalog/products/${productId}/reviews${qs({ page: pageParam })}`),
    initialPageParam: 1,
    getNextPageParam: (last: ProductReviews) => (last.page < last.pages ? last.page + 1 : undefined),
    enabled: enabled && !!productId,
    staleTime: 60_000,
  });
}
