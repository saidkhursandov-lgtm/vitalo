import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetsProvider } from './components/Sheets';
import { ToastProvider } from './components/Toast';
import { I18nProvider } from './lib/i18n';
import type { Lang } from './lib/types';
import { Home } from './screens/Home';

const cat = (slug: string, name_ru: string) => ({ id: slug, slug, name_ru, name_uz: name_ru, product_count: 3 });
const own = { id: 'b1', kind: 'delivery', image_url: null, image_jpeg_url: null, link: null };
const sale = { id: 'b2', kind: 'campaign', image_url: '/s.webp', image_jpeg_url: null, link: null, campaign: { id: 'c1', slug: 'ny', skin: 'sale', title_ru: 'Акция', title_uz: 'Aksiya' } };
let banners: unknown[];

beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (url.includes('/catalog/categories')) return json({ need: [cat('sleep', 'Сон и стресс'), cat('new-need', 'Пищеварение')], product_type: [cat('omega', 'Омега-3')] });
    if (url.includes('/banners')) return json(banners);
    if (url.includes('/free-shipping')) return json({ from_uzs: 300_000, first_order_free: false });
    return json([]);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(lang: Lang) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <I18nProvider lang={lang} setLang={() => undefined}>
          <ToastProvider>
            <SheetsProvider>
              <Home />
            </SheetsProvider>
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const isBefore = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('D-83: simple home', () => {
  it('needs are short words with the full name for screen readers; a new category keeps its own name; no product types here', async () => {
    banners = [own];
    show('ru');
    const sleep = await screen.findByRole('link', { name: 'Сон и стресс' });
    expect(sleep.textContent).toBe('Сон');
    expect(sleep.getAttribute('href')).toBe('/catalog/products?category=sleep');
    expect(screen.getByRole('link', { name: 'Пищеварение' }).textContent).toBe('Пищеварение');
    expect(screen.queryByText('По типу')).toBeNull();
  });

  it("the shop's own banner is under the needs; a running sale is above them", async () => {
    banners = [own];
    const a = show('ru');
    await screen.findByRole('link', { name: 'Сон и стресс' });
    await vi.waitFor(() => expect(a.container.querySelector('.hero')).not.toBeNull());
    expect(isBefore(a.container.querySelector('.need-grid')!, a.container.querySelector('.hero')!)).toBe(true);
    a.unmount();
    banners = [sale, own];
    const b = show('uz');
    await screen.findByText('Uyqu');
    await vi.waitFor(() => expect(isBefore(b.container.querySelector('.hero')!, b.container.querySelector('.need-grid')!)).toBe(true));
  });
});
