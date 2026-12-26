import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAdd } from './components/QuickAdd';
import { ToastProvider } from './components/Toast';
import { ProductTile } from './components/ui';
import { pricePerDay, tileLine } from './lib/format';
import { I18nProvider } from './lib/i18n';
import { resetQuickCart } from './lib/quick-cart';
import type { Lang, ProductCard } from './lib/types';
import { Product } from './screens/Product';

const PRODUCT: ProductCard = {
  id: 'p1', sku: 'OZN-A022', name_ru: 'Магний В6 200 таблеток Blueline Миофарм от стресса', name_uz: null,
  short_name_ru: 'Магний Цитрат + B6, 200 таб.', short_name_uz: 'Magniy Sitrat + B6, 200 tab.',
  substance_form_ru: 'Цитрат магния + Витамин B6', substance_form_uz: 'Magniy sitrat + Vitamin B6', course_days: 50,
  brand: 'MioPharm', brand_slug: 'miopharm', brand_name_ru: 'MioPharm', brand_name_uz: null,
  brand_why_ru: 'Фармацевтический подход к базовым нутрицевтикам.', brand_why_uz: 'Farmatsevtik yondashuv.',
  price_uzs: 98000, old_price_uzs: null, image_url: null, in_stock: true, available_qty: 1,
  std_bioavailability: true, std_tested: true, std_original: true, halal_vege: 'unknown',
  shell_ru: 'без капсулы', shell_uz: 'kapsulasiz', market_advantage_percent: 15,
  doctor_verdict_ru: 'Органический цитрат магния.', doctor_verdict_uz: 'Organik magniy sitrat.',
  manufacturer: 'ООО Миофарм', country: 'Россия', form: 'Таблетки',
  short_description_ru: 'Текст с упаковки.', short_description_uz: null, composition_ru: 'Цитрат магния', composition_uz: null,
  nutrition_ru: null, nutrition_uz: null, directions_ru: null, directions_uz: null, warnings_ru: null, warnings_uz: null,
  media: [], categories: [], similar: [], also_bought: [],
};

let qty: number;
let writes: string[];
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  qty = 0;
  writes = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (method !== 'GET' && url.includes('/cart/items')) {
      writes.push(method);
      qty = Math.min(method === 'DELETE' ? 0 : JSON.parse(init.body as string).qty + (method === 'POST' ? qty : 0), 1);
    }
    if (url.endsWith('/cart/count')) return json({ items_count: qty, goods_total_uzs: 98000 * qty });
    if (url.includes('/catalog/products/p1')) return json(PRODUCT);
    if (url.includes('/catalog/texts'))
      return json({ support_url: 'https://t.me/VITALO_support', product_disclaimer: { ru: 'БАД', uz: 'BAD' }, delivery_terms: { tashkent: { min_days: 1, max_days: 3 }, regions: null }, delivery_days_label: null });
    if (url.includes('/cart')) {
      const items = qty
        ? [{ product_id: 'p1', sku: 'A', name_ru: 'М', name_uz: 'M', brand: 'X', image_url: null, status: 'available', qty, available_qty: 1, unit_price_uzs: 98000, line_total_uzs: 98000 * qty }]
        : [];
      return json({ items, warnings: [], goods_total_uzs: 98000 * qty, discount_total_uzs: 0, items_count: qty, can_checkout: qty > 0, delivery: null });
    }
    return json([]);
  });
});
afterEach(() => {
  resetQuickCart();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(lang: Lang, ui: React.ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider lang={lang} setLang={() => undefined}>
          <ToastProvider>
            <Routes>
              <Route path="/" element={ui} />
              <Route path="/product/:id" element={ui} />
            </Routes>
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('2.3 fixes: helpers', () => {
  it('price per day is rounded down to tens', () => {
    expect(pricePerDay(98000, 30)).toBe(3260);
    expect(pricePerDay(125000, 50)).toBe(2500);
    expect(pricePerDay(76000, 60)).toBe(1260);
  });

  it('2.4 patch: the mini-card line is days and price per day (rounded down to tens); none without days or under 7', () => {
    expect(tileLine(98000, 30)).toEqual({ days: 30, perDay: 3260 });
    expect(tileLine(125000, 45)).toEqual({ days: 45, perDay: 2770 });
    expect(tileLine(98000, null)).toBeNull();
    expect(tileLine(98000, 6)).toBeNull();
  });
});

describe('2.3 fixes: mini-card', () => {
  it('fixed places: name, one meta line (kept even when empty), then the price and under it a wide «В корзину» (6б-А)', () => {
    const { container } = show('ru', <ProductTile product={{ ...PRODUCT, substance_form_ru: null, course_days: null }} />);
    const body = container.querySelector('.tile-body')!;
    expect([...body.children].map((e) => e.className)).toEqual(['tile-brand-row', 'tile-name', 'tile-meta', 'tile-foot']);
    // the price block (an empty old-price slot over the price), the button row under it
    expect([...container.querySelector('.tile-foot')!.children].map((e) => e.className)).toEqual(['tile-prices', 'tile-action']);
    expect([...container.querySelector('.tile-prices')!.children].map((e) => e.className)).toEqual(['tile-price-old', 'tile-price']);
    expect(container.querySelector('.tile-action .quick-card-add')!.textContent).toBe('В корзину');
  });

  it('6а-Б: «На 30 дн. · 3 260 сум/день» is one line; «На» and «сум» are separate so a narrow card can drop them', () => {
    const ru = show('ru', <ProductTile product={{ ...PRODUCT, price_uzs: 98_000, course_days: 30 }} />);
    const meta = ru.container.querySelector('.tile-meta')!;
    expect(meta.textContent!.replace(/ /g, ' ')).toBe('На 30 дн. · 3 260 сум/день');
    expect(meta.querySelector('.tile-meta-on')).not.toBeNull();
    expect(meta.querySelector('.tile-meta-unit')).not.toBeNull();
    ru.unmount();
    const uz = show('uz', <ProductTile product={{ ...PRODUCT, price_uzs: 98_000, course_days: 30 }} />);
    expect(uz.container.querySelector('.tile-meta')!.textContent!.replace(/ /g, ' ')).toBe('30 kun · 3 260 so‘m/kun');
  });

  it('6б-А: after «В корзину» the «− 1 +» takes its row; the price stays visible', async () => {
    const { container } = show('ru', <ProductTile product={PRODUCT} />);
    fireEvent.click(await screen.findByRole('button', { name: 'В корзину' }));
    expect(await screen.findByRole('button', { name: 'Больше' })).toBeTruthy();
    expect(container.querySelector('.tile-price')).not.toBeNull();
    expect(container.querySelector('.tile-action .qty-control')).not.toBeNull();
  });

  it('at the maximum «+» stays tappable and says «Максимум в наличии» instead of adding; no extra line under the card', async () => {
    show('ru', <QuickAdd productId="p1" inStock />);
    fireEvent.click(await screen.findByRole('button', { name: 'В корзину' }));
    const more = await screen.findByRole('button', { name: 'Больше' });
    await vi.advanceTimersByTimeAsync(600);
    expect(more.getAttribute('aria-disabled')).toBe('true');
    const before = writes.length;
    fireEvent.click(more);
    await vi.advanceTimersByTimeAsync(600);
    expect(writes.length).toBe(before);
    expect(screen.getByText('Максимум в наличии').closest('.qty-control')).toBeNull();
  });
});

describe('2.3 fixes: product card', () => {
  it('D-83: price and term → verdict → standard marks → folded rows → «Спросить специалиста»; empty rows are not shown', async () => {
    const { container } = show('ru', <Product />, '/product/p1');
    await screen.findByText('Органический цитрат магния.');
    const order = [...container.querySelectorAll('.price-line, .verdict, .std-line, .fold-list > *')].map((e) =>
      e.tagName === 'DETAILS' ? e.querySelector('summary')!.textContent : e.tagName === 'BUTTON' ? e.textContent : e.className.split(' ')[0],
    );
    expect(order).toEqual(['price-line', 'verdict', 'std-line', 'Состав', 'О товаре и бренде', 'Спросить специалиста']);
    container.querySelectorAll('details.fold').forEach((d) => expect(d.hasAttribute('open')).toBe(false));
    expect(screen.getByText('В наличии · Ташкент: 1–3 рабочих дней')).toBeTruthy();

    // «О товаре и бренде»: the text, the brand link, maker, country, form, the brand's «Почему» — the full name stays for search only
    expect(screen.queryByText(PRODUCT.name_ru)).toBeNull();
    for (const label of ['Бренд', 'Действующее вещество', 'Производитель', 'Страна', 'Форма выпуска']) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'MioPharm', hidden: true }).getAttribute('href')).toBe('/brand/miopharm');
    expect(screen.getByText('Почему MioPharm отобран в VITALO')).toBeTruthy();
    expect(screen.getByText('Хватит на 50 дней • 1 960 сум/день')).toBeTruthy();
    // no reviews yet — no empty block
    expect(container.querySelector('#reviews')).toBeNull();
  });

  it('D-83: directions and warnings have rows of their own; an item from the USA says the main thing in one line', async () => {
    Object.assign(PRODUCT, { directions_ru: 'По 1 таблетке в день.', warnings_ru: 'Беременность.', in_stock: false, cross_border: true, cross_border_terms: { days_min: 7, days_max: 14, guarantee_days: 21 } });
    try {
      const { container } = show('ru', <Product />, '/product/p1');
      await screen.findByText('По 1 таблетке в день.');
      expect([...container.querySelectorAll('details.fold summary')].map((e) => e.textContent)).toEqual(['Как принимать', 'Состав', 'Противопоказания и предупреждения', 'О товаре и бренде']);
      expect(container.querySelector('.usa-note summary')!.textContent).toBe('Предоплата. Не привезём за 21 дн. — можно вернуть деньги');
      expect(container.querySelector('.usa-note p')!.textContent).toContain('Только предоплата');
    } finally {
      Object.assign(PRODUCT, { directions_ru: null, warnings_ru: null, in_stock: true, cross_border: undefined, cross_border_terms: undefined });
    }
  });

  it('no brand text — no brand card; the buy panel: only «В корзину» (23.11.2026: no «Купить сейчас»), no price line (6а-Б)', async () => {
    PRODUCT.brand_why_ru = null;
    PRODUCT.brand_why_uz = null;
    const { container } = show('uz', <Product />, '/product/p1');
    await screen.findByText('Organik magniy sitrat.');
    expect(container.querySelector('.why-brand')).toBeNull();
    const panel = container.querySelector('.buy-panel')!;
    expect([...panel.querySelectorAll('.buy-panel-main button')].map((b) => b.textContent)).toEqual(['Savatga']);
    expect(panel.querySelectorAll('.price-now, .sale-price')).toHaveLength(0);
    expect(panel.querySelector('.buy-panel-top')).toBeNull();
    expect(screen.getByText('Mutaxassisdan soʻrash')).toBeTruthy();
  });
});
