import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from './lib/i18n';
import { Checkout } from './screens/Checkout';

vi.mock('./lib/auth', async (orig) => ({
  ...(await orig<typeof import('./lib/auth')>()),
  useUser: () => ({ id: 'u1', first_name: 'Азиза', last_name: null, phone: null, language: 'ru' }),
}));

const region = { id: 'r1', name_ru: 'Ташкент', name_uz: 'Toshkent', cities: [{ id: 'c1', name_ru: 'Чиланзарский район', name_uz: 'Chilonzor tumani' }] };
const address = { id: 'a1', label: null, region, city: region.cities[0], address_text: 'ул. Мукими, 12', latitude: null, longitude: null, apartment: null, entrance: null, floor: null, landmark: null, is_primary: true };
let addresses: unknown[];
let online: Record<string, string>;
let options: Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => undefined);
  addresses = [];
  online = { payme: 'live', click: 'soon', uzum: 'soon' };
  options = { cod: true, cod_unavailable: null, payme: true, payme_unavailable: null, click: false, click_unavailable: 'off' };
  vi.stubGlobal('fetch', async (url: string) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.includes('/catalog/texts')) return json({ checkout: { cod_max_total_uzs: 500_000, online } });
    if (url.includes('/delivery/regions')) return json([region]);
    if (url.endsWith('/addresses')) return json(addresses);
    if (url.includes('/checkout-defaults')) return json(null);
    if (url.includes('/maps/config')) return json({ enabled: false });
    if (url.includes('/orders/preview'))
      return json({
        items: [],
        skipped_unavailable: [],
        totals: { goods_total_uzs: 100_000, discount_total_uzs: 0, bonus_used_uzs: 0, goods_paid_uzs: 100_000, delivery_cost_uzs: 25_000, total_uzs: 125_000 },
        delivery: { tariff_uzs: 25_000, free_shipping_threshold_uzs: 300_000, cost_uzs: 25_000, is_free: false, remaining_for_free_uzs: 200_000, message_ru: '', message_uz: '' },
        problems: [],
        can_place: true,
        payment_options: options,
      });
    return json({});
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/checkout']}>
        <I18nProvider lang="ru" setLang={() => undefined}>
          <Routes>
            <Route path="/checkout" element={<Checkout />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const radio = (name: string | RegExp) => screen.findByRole('radio', { name }) as Promise<HTMLInputElement>;

describe('Payment on the checkout (26.12.2026)', () => {
  it('a new customer without an address sees Payme at once, already chosen', async () => {
    show();
    const payme = await radio('Payme');
    await waitFor(() => expect(payme.checked).toBe(true));
    expect((await radio(/Перевод на карту/)).checked).toBe(false);
  });

  it('with an address: Payme first; the card transfer says «Оформить заказ», not «Оплатить»; the choice stays', async () => {
    addresses = [address];
    show();
    expect(await screen.findByRole('button', { name: /^Оплатить ·\s125\s000/ })).toBeTruthy();
    fireEvent.click(await radio(/Перевод на карту/));
    expect(await screen.findByRole('button', { name: /^Оформить заказ ·\s125\s000/ })).toBeTruthy();
    expect((await radio('Payme')).checked).toBe(false);
  });

  it('Payme cannot take this order (no ИКПУ): back to the card transfer', async () => {
    addresses = [address];
    options = { ...options, payme: false, payme_unavailable: 'ikpu' };
    show();
    await waitFor(async () => expect((await radio('Payme')).disabled).toBe(true));
    expect((await radio(/Перевод на карту/)).checked).toBe(true);
  });

  it('Payme not switched on for customers: no Payme choice, the card transfer', async () => {
    online = { payme: 'soon', click: 'soon', uzum: 'soon' };
    show();
    expect((await radio(/Перевод на карту/)).checked).toBe(true);
    expect(screen.queryByRole('radio', { name: 'Payme' })).toBeNull();
  });
});
