import type { OrderStatus } from './types';

/**
 * The order's way as one line of steps (like the big shops do): Принят → Оплачен → Собран → В пути → Доставлен.
 * Cash on delivery has no «Оплачен» step. A cancelled order or a return shows no steps — the badge says it all.
 */
export const STEPS_PREPAID = ['steps.accepted', 'steps.paid', 'steps.picked', 'steps.onWay', 'steps.delivered'] as const;
export const STEPS_COD = ['steps.accepted', 'steps.picked', 'steps.onWay', 'steps.delivered'] as const;

export function stepIndex(status: OrderStatus, cod: boolean): number {
  const prepaid: Record<OrderStatus, number> = {
    new: 0,
    awaiting_payment: 0,
    paid: 1,
    picking: 2,
    handed_to_delivery: 3,
    in_transit: 3,
    delivered: 4,
    cancelled: -1,
    return: -1,
  };
  const i = prepaid[status];
  if (!cod || i <= 0) return i;
  // COD: «Оплачен» is not a step; a COD order marked paid is still «Принят»
  return Math.max(0, i - 1);
}

export type PayState = 'paid' | 'waiting' | 'checking' | 'cod' | 'failed' | 'cancelled';

/** «Оплачено / Ждёт оплаты / Проверяем оплату / Оплата при получении» from the order's payment fields. */
export function payState(o: { status: OrderStatus; payment_status?: string | null; payment_method?: string | null; payment_reported?: boolean }): PayState | null {
  if (o.payment_status === 'payment_success') return 'paid';
  if (o.payment_method === 'cod') return o.status === 'delivered' ? 'paid' : 'cod';
  if (o.status === 'cancelled' || o.status === 'return') return o.payment_status === 'payment_failed' ? 'failed' : null;
  if (o.payment_status === 'payment_failed') return 'failed';
  if (o.payment_status === 'payment_cancelled') return 'cancelled';
  if (o.payment_status === 'payment_pending') return o.payment_reported ? 'checking' : 'waiting';
  // older answers without payment_status: a paid-or-later status means the money is in
  return ['paid', 'picking', 'handed_to_delivery', 'in_transit', 'delivered'].includes(o.status) ? 'paid' : null;
}

