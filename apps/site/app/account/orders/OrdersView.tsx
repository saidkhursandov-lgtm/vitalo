'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Package, Search } from 'lucide-react';
import { api } from '@/lib/client';
import type { OrderListItem, OrdersPage } from '@/lib/types';
import { useSession } from '@/components/Session';
import { AccountShell } from '@/components/AccountShell';
import { OrderCard } from '@/components/OrderBits';

type Scope = 'active' | 'done' | 'all';

/**
 * All orders of the account (site, Mini App and bot alike): tabs «Актуальные / Завершённые / Все» with counters,
 * a search by the order number and each order as a card with its steps and goods.
 */
export function OrdersView() {
  const { t } = useSession();
  return (
    <AccountShell section="orders" title={t('orders.title')}>
      <OrdersList />
    </AccountShell>
  );
}

function OrdersList() {
  const { t } = useSession();
  const [scope, setScope] = useState<Scope>('active');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<OrderListItem[]>([]);
  const [last, setLast] = useState<OrdersPage | null>(null);
  const [counts, setCounts] = useState<OrdersPage['counts'] | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const firstLoad = useRef(true);
  const seq = useRef(0);

  // the search waits for a short pause in typing
  useEffect(() => {
    const timer = setTimeout(() => setQuery(q.trim()), 350);
    return () => clearTimeout(timer);
  }, [q]);

  const load = (page: number) => {
    const my = ++seq.current;
    setBusy(true);
    setFailed(false);
    const u = new URLSearchParams({ page: String(page) });
    if (scope !== 'all') u.set('scope', scope);
    if (query) u.set('q', query);
    api<OrdersPage>(`/orders?${u.toString()}`)
      .then((p) => {
        if (my !== seq.current) return;
        // nothing in work on the first visit: open «Все» instead of an empty «Актуальные»
        if (firstLoad.current && scope === 'active' && !query && p.counts && p.counts.active === 0 && p.counts.all > 0) {
          firstLoad.current = false;
          setScope('all');
          return;
        }
        firstLoad.current = false;
        setItems((list) => (page === 1 ? p.items : [...list, ...p.items.filter((o) => !list.some((x) => x.id === o.id))]));
        setLast(p);
        if (p.counts) setCounts(p.counts);
      })
      .catch(() => my === seq.current && setFailed(true))
      .finally(() => my === seq.current && setBusy(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(1), [scope, query]);

  if (counts && counts.all === 0 && !busy) {
    return (
      <div className="empty">
        <span className="empty-ic">
          <Package size={40} strokeWidth={1.6} />
        </span>
        <h2>{t('orders.emptyTitle')}</h2>
        <p>{t('orders.empty')}</p>
        <Link href="/catalog" className="btn">
          {t('home.heroCatalog')}
        </Link>
      </div>
    );
  }

  const tabs: { key: Scope; label: string; n?: number }[] = [
    { key: 'active', label: t('orders.tabActive'), n: counts?.active },
    { key: 'done', label: t('orders.tabDone'), n: counts?.done },
    { key: 'all', label: t('orders.tabAll'), n: counts?.all },
  ];
  const emptyText = query ? t('orders.nothingFound') : scope === 'active' ? t('orders.noActive') : scope === 'done' ? t('orders.noDone') : t('orders.empty');

  return (
    <div className="orders-page">
      <div className="orders-tools">
        <div className="chip-row" role="tablist" aria-label={t('orders.title')}>
          {tabs.map(({ key, label, n }) => (
            <button key={key} type="button" role="tab" aria-selected={scope === key} className={`chip${scope === key ? ' is-on' : ''}`} onClick={() => setScope(key)}>
              {label}
              {n !== undefined ? <span className="count is-plain">{n}</span> : null}
            </button>
          ))}
        </div>
        <label className="orders-search">
          <Search size={17} strokeWidth={1.8} aria-hidden="true" />
          <input type="search" inputMode="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('orders.search')} aria-label={t('orders.search')} maxLength={40} />
        </label>
      </div>

      {failed && !items.length ? (
        <div className="notice notice-error" role="alert">
          {t('common.error')}{' '}
          <button type="button" className="link" onClick={() => load(1)}>
            {t('common.retry')}
          </button>
        </div>
      ) : busy && !items.length ? (
        <div className="wait">
          <span className="spinner" aria-label={t('common.loading')} />
        </div>
      ) : !items.length ? (
        <p className="hint orders-empty">{emptyText}</p>
      ) : (
        <div className="order-cards" aria-busy={busy}>
          {items.map((o) => (
            <OrderCard key={o.id} order={o} />
          ))}
        </div>
      )}

      {last && last.page < last.total_pages ? (
        <button type="button" className="btn btn-secondary btn-block" disabled={busy} onClick={() => load(last.page + 1)}>
          {t('acc.more')}
        </button>
      ) : null}
    </div>
  );
}
