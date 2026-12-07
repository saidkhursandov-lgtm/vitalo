import { afterEach, describe, expect, it } from 'vitest';
import { payState, stepIndex, STEPS_COD, STEPS_PREPAID } from './order-steps';
import { handleOf, parsePhones, prettyTel, shopContacts } from './contacts';
import { t } from './i18n';

describe('order steps (Принят → Оплачен → Собран → В пути → Доставлен)', () => {
  it('prepaid order walks all five steps', () => {
    expect(STEPS_PREPAID).toHaveLength(5);
    expect(stepIndex('new', false)).toBe(0);
    expect(stepIndex('awaiting_payment', false)).toBe(0);
    expect(stepIndex('paid', false)).toBe(1);
    expect(stepIndex('picking', false)).toBe(2);
    expect(stepIndex('handed_to_delivery', false)).toBe(3);
    expect(stepIndex('in_transit', false)).toBe(3);
    expect(stepIndex('delivered', false)).toBe(4);
  });
  it('cash on delivery has no «Оплачен» step', () => {
    expect(STEPS_COD).toHaveLength(4);
    expect(stepIndex('new', true)).toBe(0);
    expect(stepIndex('paid', true)).toBe(0);
    expect(stepIndex('picking', true)).toBe(1);
    expect(stepIndex('delivered', true)).toBe(STEPS_COD.length - 1);
  });
  it('cancelled and returned orders show no steps', () => {
    expect(stepIndex('cancelled', false)).toBe(-1);
    expect(stepIndex('return', true)).toBe(-1);
  });
  it('every step has a text in both languages', () => {
    for (const k of STEPS_PREPAID) {
      expect(t('ru', k)).toBeTruthy();
      expect(t('uz', k)).toBeTruthy();
    }
  });
});

describe('payment state', () => {
  it('reads the payment fields', () => {
    expect(payState({ status: 'paid', payment_status: 'payment_success', payment_method: 'payme' })).toBe('paid');
    expect(payState({ status: 'awaiting_payment', payment_status: 'payment_pending', payment_method: 'card_transfer' })).toBe('waiting');
    expect(payState({ status: 'awaiting_payment', payment_status: 'payment_pending', payment_method: 'card_transfer', payment_reported: true })).toBe('checking');
    expect(payState({ status: 'new', payment_status: 'payment_pending', payment_method: 'cod' })).toBe('cod');
    expect(payState({ status: 'delivered', payment_status: 'payment_pending', payment_method: 'cod' })).toBe('paid');
    expect(payState({ status: 'cancelled', payment_status: 'payment_pending', payment_method: 'payme' })).toBeNull();
    expect(payState({ status: 'picking' })).toBe('paid');
  });
});

describe('shop contacts from the environment', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('phones: number, pretty form and a label per language; junk dropped', () => {
    const list = parsePhones('+998901234567|Офис|Ofis; 998 93 111 22 33|Менеджер; abc', 'uz');
    expect(list).toEqual([
      { tel: '+998901234567', pretty: '+998 (90) 123-45-67', label: 'Ofis' },
      { tel: '+998931112233', pretty: '+998 (93) 111-22-33', label: 'Менеджер' },
    ]);
    expect(parsePhones('', 'ru')).toEqual([]);
    expect(prettyTel('+1 555 0100')).toBe('+1 555 0100');
  });

  it('handles: @name, a t.me or instagram link -> name', () => {
    expect(handleOf('@vitalo_uz')).toBe('vitalo_uz');
    expect(handleOf('https://t.me/vitalo_support')).toBe('vitalo_support');
    expect(handleOf('https://www.instagram.com/vitalo.uz/')).toBe('vitalo.uz');
    expect(handleOf(null)).toBeNull();
  });

  it('nothing filled in -> nothing shown (no invented contacts)', () => {
    for (const k of Object.keys(process.env)) if (k.startsWith('SITE_') && k !== 'SITE_URL') delete process.env[k];
    expect(shopContacts('ru')).toEqual({ phones: [], address: null, hours: null, mapUrl: null, instagram: null, supportTelegram: null });
  });

  it('address and hours per language, Russian as the fallback', () => {
    process.env.SITE_ADDRESS_RU = 'г. Ташкент';
    process.env.SITE_HOURS_RU = 'Пн–Сб 9:00–18:00';
    process.env.SITE_HOURS_UZ = 'Du–Sh 9:00–18:00';
    expect(shopContacts('uz')).toMatchObject({ address: 'г. Ташкент', hours: 'Du–Sh 9:00–18:00' });
    expect(shopContacts('ru')).toMatchObject({ hours: 'Пн–Сб 9:00–18:00' });
  });
});
