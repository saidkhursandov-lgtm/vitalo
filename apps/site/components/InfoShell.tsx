import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronRight, FileText, Info, Phone, ShieldCheck, Truck } from 'lucide-react';
import { t } from '@/lib/i18n';
import type { Lang } from '@/lib/types';

export type InfoPage = 'about' | 'delivery' | 'contacts' | 'offer' | 'privacy';

/** «О нас», «Оплата и доставка», «Контакты» and the documents: one frame with the same menu on the left. */
export const INFO_LINKS: { key: InfoPage; href: string; icon: typeof Info; label: Parameters<typeof t>[1] }[] = [
  { key: 'about', href: '/about', icon: Info, label: 'info.about' },
  { key: 'delivery', href: '/delivery', icon: Truck, label: 'info.delivery' },
  { key: 'contacts', href: '/contacts', icon: Phone, label: 'info.contacts' },
  { key: 'offer', href: '/legal/offer', icon: FileText, label: 'footer.offer' },
  { key: 'privacy', href: '/legal/privacy', icon: ShieldCheck, label: 'footer.privacy' },
];

export function InfoShell({ lang, page, title, lead, children }: { lang: Lang; page: InfoPage; title: string; lead?: string; children: ReactNode }) {
  return (
    <div className="page">
      <div className="container">
        <nav className="crumbs" aria-label="breadcrumbs">
          <Link href="/">{t(lang, 'nav.home')}</Link>
          <ChevronRight size={14} />
          <span>{title}</span>
        </nav>
        <div className="info-layout">
          <aside className="card info-side">
            <nav className="account-menu" aria-label={t(lang, 'nav.info')}>
              {INFO_LINKS.map(({ key, href, icon: Icon, label }) => (
                <Link key={key} href={href} className={page === key ? 'is-on' : ''} aria-current={page === key ? 'page' : undefined}>
                  <Icon size={18} strokeWidth={1.8} />
                  <span>{t(lang, label)}</span>
                </Link>
              ))}
            </nav>
          </aside>
          <div className="info-main">
            <h1 className="page-title">{title}</h1>
            {lead ? <p className="info-lead">{lead}</p> : null}
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
