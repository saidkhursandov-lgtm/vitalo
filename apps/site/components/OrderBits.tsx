'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Check, ChevronRight, Copy } from 'lucide-react';
import { dateTime, money, orderNo, shortNameOf } from '@/lib/format';
import type { Key } from '@/lib/i18n';
import type { OrderListItem, OrderStatus } from '@/lib/types';
import { useSession } from './Session';
import { STEPS_COD, STEPS_PREPAID, payState, stepIndex, type PayState } from '@/lib/order-steps';

export { payState };

/** The payment chip without repeating the status badge: «Ждёт оплаты» / «Проверяем оплату» are already on it. */
export function payChip(o: Parameters<typeof payState>[0]) {
  const s = payState(o);
  return o.status === 'awaiting_payment' && (s === 'waiting' || s === 'checking') ? null : s;
}

const TONE: Partial<Record<OrderStatus, string>> = { awaiting_payment: 'warn', cancelled: 'muted', return: 'muted', delivered: 'ok', paid: 'ok' };

/** The order status as a coloured badge; «Я оплатил(а)» pressed — «Проверяем оплату» instead of «Ждёт оплаты». */
export function StatusBadge({ status, reported }: { status: OrderStatus; reported?: boolean }) {
  const { t } = useSession();
  const checking = status === 'awaiting_payment' && reported;
  return <span className={`status-badge is-${checking ? 'info' : (TONE[status] ?? 'info')}`}>{checking ? t('acc.checking') : t(`status.${status}`)}</span>;
}

export function OrderSteps({ status, cod, compact }: { status: OrderStatus; cod: boolean; compact?: boolean }) {
  const { t } = useSession();
  const at = stepIndex(status, cod);
  if (at < 0) return null;
  const steps = cod ? STEPS_COD : STEPS_PREPAID;
  return (
    <ol className={`steps${compact ? ' is-compact' : ''}`} aria-label={t('steps.label')}>
      {steps.map((key, i) => (
        <li key={key} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="steps-dot">{i < at ? <Check size={12} strokeWidth={3} /> : null}</span>
          <span className="steps-label">{t(key)}</span>
        </li>
      ))}
    </ol>
  );
}

const PAY_TONE: Record<PayState, string> = { paid: 'ok', waiting: 'warn', checking: 'info', cod: 'info', failed: 'muted', cancelled: 'muted' };

export function PaymentLine({ method, state }: { method?: string | null; state: PayState | null }) {
  const { t } = useSession();
  if (!method && !state) return null;
  return (
    <span className="pay-line">
      {method ? <span className="pay-method">{t(`paymethod.${method}` as Key) || method}</span> : null}
      {state ? <span className={`status-badge is-${PAY_TONE[state]} is-sm`}>{t(`paystate.${state}` as Key)}</span> : null}
    </span>
  );
}

/** A small «copy» button next to the order number. */
export function CopyNumber({ value }: { value: string }) {
  const { t } = useSession();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={t('orders.copyNo')}
      title={t('orders.copyNo')}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => null,
        );
      }}
    >
      {done ? <Check size={15} strokeWidth={2} /> : <Copy size={15} strokeWidth={1.8} />}
    </button>
  );
}

/** One line of «Последние заказы» (overview). */
export function OrderRow({ order }: { order: OrderListItem }) {
  const { t, lang } = useSession();
  return (
    <Link href={`/order/${order.id}`} className="order-row">
      <span className="order-row-main">
        <b>{t('orders.number', { n: orderNo(order.order_number) })}</b>
        <span className="hint">
          {dateTime(order.created_at, lang)} · {t('orders.items', { n: order.items_count })}
        </span>
      </span>
      <span className="order-row-side">
        <StatusBadge status={order.status} reported={order.payment_reported} />
        <b>{money(order.total_uzs, lang)}</b>
      </span>
      <ChevronRight size={18} strokeWidth={1.8} className="order-row-go" />
    </Link>
  );
}

/** «Мои заказы»: the order as a card — number, sum, payment, the steps and the goods' photos. */
export function OrderCard({ order }: { order: OrderListItem }) {
  const { t, lang } = useSession();
  const preview = order.preview ?? [];
  const rest = order.items_count - preview.length;
  return (
    <article className="card order-card">
      <div className="order-card-head">
        <div className="order-card-no">
          <span className="hint">{t('orders.numberLabel')}</span>
          <span className="order-card-num">
            <b>№{orderNo(order.order_number)}</b>
            <CopyNumber value={order.order_number} />
          </span>
        </div>
        <StatusBadge status={order.status} reported={order.payment_reported} />
      </div>

      <div className="order-card-meta">
        <div>
          <span className="hint">{t('cart.total')}</span>
          <b className="order-card-sum">{money(order.total_uzs, lang)}</b>
        </div>
        <span className="hint order-card-date">{dateTime(order.created_at, lang)}</span>
      </div>

      <PaymentLine method={order.payment_method} state={payChip(order)} />
      <OrderSteps status={order.status} cod={order.payment_method === 'cod'} compact />

      {preview.length ? (
        <ul className="order-card-goods">
          {preview.map((p) => (
            <li key={p.product_id}>
              <span className="ph">{p.image_url ? <img src={p.image_url} alt="" loading="lazy" /> : null}</span>
              <span className="order-card-goods-name">
                {shortNameOf(p, lang)}
                <small> × {p.qty}</small>
              </span>
            </li>
          ))}
          {rest > 0 ? <li className="order-card-rest">{t('orders.more', { n: rest })}</li> : null}
        </ul>
      ) : null}

      <Link href={`/order/${order.id}`} className="btn btn-secondary btn-sm order-card-open">
        {t('orders.open')} <ChevronRight size={16} strokeWidth={1.8} />
      </Link>
    </article>
  );
}
