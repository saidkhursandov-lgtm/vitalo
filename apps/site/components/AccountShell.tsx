'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Bell, ChevronRight, Gift, Heart, LayoutGrid, LifeBuoy, LogOut, MapPin, Package } from 'lucide-react';
import { api } from '@/lib/client';
import { money, prettyPhone } from '@/lib/format';
import type { BonusAccount, CentreCounts } from '@/lib/types';
import { useSession } from './Session';

export type AccountSection = 'home' | 'orders' | 'addresses' | 'bonus' | 'notifications' | 'support' | 'favorites';

/**
 * The account frame (stage 6.4): sign-in check, the menu (a side column on a computer, a scrolling row on a phone)
 * and the page itself. Everything inside is the same data as in the Mini App.
 */
export function AccountShell({ section, title, children }: { section: AccountSection; title?: string; children: ReactNode }) {
  const { t, lang, user, signOut } = useSession();
  const router = useRouter();
  const path = usePathname();
  const [unread, setUnread] = useState(0);
  const [bonus, setBonus] = useState<BonusAccount | null>(null);

  useEffect(() => {
    if (user === null) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [user, router, path]);

  useEffect(() => {
    if (!user) return;
    void api<CentreCounts>('/notifications/unread').then((c) => setUnread(c.unread), () => null);
  }, [user, path]);

  useEffect(() => {
    if (!user) return;
    void api<BonusAccount>('/bonus').then(setBonus, () => null);
  }, [user]);

  if (!user) {
    return (
      <div className="wait" style={{ padding: '64px 0' }}>
        <span className="spinner" aria-label={t('common.loading')} />
      </div>
    );
  }

  const menu: { key: AccountSection; href: string; icon: typeof Package; label: string; count?: number }[] = [
    { key: 'home', href: '/account', icon: LayoutGrid, label: t('acc.overview') },
    { key: 'orders', href: '/account/orders', icon: Package, label: t('acc.orders') },
    { key: 'notifications', href: '/account/notifications', icon: Bell, label: t('acc.notifications'), count: unread },
    { key: 'support', href: '/account/support', icon: LifeBuoy, label: t('acc.support') },
    { key: 'bonus', href: '/account/bonus', icon: Gift, label: t('acc.bonus') },
    { key: 'addresses', href: '/account/addresses', icon: MapPin, label: t('acc.addresses') },
    { key: 'favorites', href: '/account/favorites', icon: Heart, label: t('nav.favorites') },
  ];

  const name = `${user.first_name} ${user.last_name ?? ''}`.trim();
  const contact = user.phone ? prettyPhone(user.phone) : user.username ? `@${user.username}` : '';

  return (
    <>
      {/* the profile card on every page of the account: who is signed in and the bonus balance */}
      <section className="card profile-card">
        <div className="profile-cover" aria-hidden="true" />
        <div className="profile-body">
          <span className="avatar avatar-lg">{user.first_name.charAt(0).toUpperCase()}</span>
          <div className="profile-who">
            <h2>{name}</h2>
            {contact ? <span className="hint">{contact}</span> : null}
          </div>
          <button type="button" className="btn btn-ghost btn-sm profile-out" onClick={() => void signOut()}>
            <LogOut size={16} strokeWidth={1.8} /> {t('login.logout')}
          </button>
        </div>
        {bonus?.rules.enabled ? (
          <Link href="/account/bonus" className="profile-bonus">
            <Gift size={20} strokeWidth={1.8} />
            <span>
              <span className="hint">{t('acc.bonus')}</span>
              <b>{money(bonus.balance_uzs, lang)}</b>
            </span>
            <span className="profile-bonus-go">
              {t('bonus.badge', { pct: bonus.rules.cashback_pct })} <ChevronRight size={16} strokeWidth={1.8} />
            </span>
          </Link>
        ) : null}
      </section>

      <div className="account-layout">
        <aside className="card account-side">
          <nav className="account-menu" aria-label={t('nav.account')}>
            {menu.map(({ key, href, icon: Icon, label, count }) => (
              <Link key={key} href={href} className={section === key ? 'is-on' : ''} aria-current={section === key ? 'page' : undefined}>
                <Icon size={18} strokeWidth={1.8} />
                <span>{label}</span>
                {count ? <span className="count">{count}</span> : null}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="account-main">
          {title ? <h1 className="page-title">{title}</h1> : null}
          {children}
        </div>
      </div>
    </>
  );
}

export { sitePath } from '@/lib/paths';
