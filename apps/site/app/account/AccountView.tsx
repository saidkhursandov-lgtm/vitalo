'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Bell, Gift, Heart, LifeBuoy, MapPin, Package } from 'lucide-react';
import { api } from '@/lib/client';
import { money } from '@/lib/format';
import type { BonusAccount, OrdersPage, ProductListItem } from '@/lib/types';
import { useSession } from '@/components/Session';
import { ProductTile } from '@/components/ProductTile';
import { AccountShell } from '@/components/AccountShell';
import { OrderRow } from '@/components/OrderBits';

/** /account — the overview: the latest orders, the bonus balance and the sections; /account/favorites — the favorites. */
export function AccountView({ section }: { section: 'home' | 'favorites' }) {
  const { t } = useSession();
  return (
    <AccountShell section={section} title={section === 'favorites' ? t('nav.favorites') : undefined}>
      {section === 'favorites' ? <Favorites /> : <Overview />}
    </AccountShell>
  );
}

function Overview() {
  const { t, lang } = useSession();
  const [page, setPage] = useState<OrdersPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [bonus, setBonus] = useState<BonusAccount | null>(null);

  useEffect(() => {
    void api<OrdersPage>('/orders?page=1').then(setPage, () => setFailed(true));
    void api<BonusAccount>('/bonus').then(setBonus, () => null);
  }, []);

  const counts = page?.counts;
  const stats = [
    { label: t('acc.statOrders'), value: counts ? String(counts.all) : '…', sub: null },
    { label: t('acc.statActive'), value: counts ? String(counts.active) : '…', sub: counts?.active ? t('acc.inWork', { n: counts.active }) : null },
    { label: t('acc.statDelivered'), value: page ? money(page.delivered_total_uzs ?? 0, lang) : '…', sub: null },
    {
      label: t('acc.statBonus'),
      value: bonus ? money(bonus.balance_uzs, lang) : '…',
      sub: bonus?.rules.enabled ? t('bonus.badge', { pct: bonus.rules.cashback_pct }) : null,
    },
  ];

  const quick = [
    { href: '/account/orders', icon: Package, label: t('acc.orders'), text: t('acc.quickOrders'), n: counts?.all },
    { href: '/account/bonus', icon: Gift, label: t('acc.bonus'), text: t('acc.quickBonus') },
    { href: '/account/addresses', icon: MapPin, label: t('acc.addresses'), text: t('acc.quickAddresses') },
    { href: '/account/support', icon: LifeBuoy, label: t('acc.support'), text: t('acc.quickSupport') },
    { href: '/account/notifications', icon: Bell, label: t('acc.notifications'), text: '' },
    { href: '/account/favorites', icon: Heart, label: t('nav.favorites'), text: '' },
  ];
  const recent = page?.items.slice(0, 3) ?? [];

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="stat-tiles">
        {stats.map((s) => (
          <div key={s.label} className="card stat-tile">
            <span className="stat-label">{s.label}</span>
            <b className="stat-value">{s.value}</b>
            {s.sub ? <span className="hint">{s.sub}</span> : null}
          </div>
        ))}
      </div>

      <section className="card ck-section">
        <h2>{t('acc.quick')}</h2>
        <div className="quick-grid">
          {quick.map(({ href, icon: Icon, label, text, n }) => (
            <Link key={href} href={href} className="quick-item">
              <span className="quick-ic">
                <Icon size={20} strokeWidth={1.8} />
              </span>
              <span className="quick-txt">
                <b>{label}</b>
                {text ? <span className="hint">{text}</span> : null}
              </span>
              {n ? <span className="count is-plain">{n}</span> : null}
            </Link>
          ))}
        </div>
      </section>

      <section className="card ck-section">
        <div className="sec-head">
          <h2>{t('acc.recent')}</h2>
          <Link href="/account/orders" className="more">
            {t('orders.all')}
          </Link>
        </div>
        {!page && !failed ? (
          <div className="wait">
            <span className="spinner" />
          </div>
        ) : recent.length ? (
          <div className="order-list">
            {recent.map((o) => (
              <OrderRow key={o.id} order={o} />
            ))}
          </div>
        ) : (
          <p className="hint">{t('acc.noOrders')}</p>
        )}
      </section>

      <p className="hint">{t('acc.shared')}</p>
    </div>
  );
}

function Favorites() {
  const { t } = useSession();
  const [favs, setFavs] = useState<ProductListItem[] | null>(null);
  useEffect(() => {
    void api<ProductListItem[]>('/favorites').then(setFavs, () => setFavs([]));
  }, []);
  if (favs === null) {
    return (
      <div className="wait">
        <span className="spinner" />
      </div>
    );
  }
  if (!favs.length) {
    return (
      <div className="empty">
        <span className="empty-ic">
          <Heart size={40} strokeWidth={1.6} />
        </span>
        <h2>{t('acc.favEmpty')}</h2>
        <p>{t('acc.favEmptyText')}</p>
        <Link href="/catalog" className="btn btn-secondary">
          {t('home.heroCatalog')}
        </Link>
      </div>
    );
  }
  return (
    <div className="grid">
      {favs.map((p) => (
        <ProductTile key={p.id} p={p} />
      ))}
    </div>
  );
}
