import Link from 'next/link';
import { Clock, MapPin, Phone, Send } from 'lucide-react';
import { t } from '@/lib/i18n';
import type { CategoryTrees, Lang } from '@/lib/types';
import { nameOf } from '@/lib/format';
import type { ShopContacts } from '@/lib/contacts';

/**
 * The footer: about the shop and its contacts (only what is filled in), the catalog, pages for customers, documents.
 */
export function Footer({ lang, categories, botUsername, contacts }: { lang: Lang; categories: CategoryTrees | null; botUsername: string; contacts: ShopContacts }) {
  const year = new Date().getFullYear();
  const tg = `https://t.me/${botUsername}`;
  const phone = contacts.phones[0];
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <img className="flogo" src="/brand/logo-white.png" alt="VITALO" width={140} height={34} />
            <p>{t(lang, 'footer.lead')}</p>
            <ul className="footer-contacts">
              {contacts.address ? (
                <li>
                  <MapPin size={15} strokeWidth={1.8} aria-hidden="true" /> {contacts.address}
                </li>
              ) : null}
              {contacts.hours ? (
                <li>
                  <Clock size={15} strokeWidth={1.8} aria-hidden="true" /> {contacts.hours}
                </li>
              ) : null}
              {phone ? (
                <li>
                  <Phone size={15} strokeWidth={1.8} aria-hidden="true" /> <a href={`tel:${phone.tel}`}>{phone.pretty}</a>
                </li>
              ) : null}
            </ul>
            <a className="btn btn-outline-light btn-sm footer-tg" href={tg} target="_blank" rel="noopener noreferrer">
              <Send size={16} strokeWidth={1.8} /> {t(lang, 'header.telegram')}
            </a>
          </div>
          <div>
            <h4>{t(lang, 'nav.catalog')}</h4>
            <ul>
              <li>
                <Link href="/catalog">{t(lang, 'catalog.allProducts')}</Link>
              </li>
              {(categories?.need ?? []).slice(0, 5).map((c) => (
                <li key={c.id}>
                  <Link href={`/catalog/${c.slug}`}>{nameOf(c, lang)}</Link>
                </li>
              ))}
              <li>
                <Link href="/sets">{t(lang, 'nav.sets')}</Link>
              </li>
              <li>
                <Link href="/brands">{t(lang, 'nav.brands')}</Link>
              </li>
            </ul>
          </div>
          <div>
            <h4>{t(lang, 'footer.help')}</h4>
            <ul>
              <li>
                <Link href="/about">{t(lang, 'info.about')}</Link>
              </li>
              <li>
                <Link href="/delivery">{t(lang, 'info.delivery')}</Link>
              </li>
              <li>
                <Link href="/contacts">{t(lang, 'info.contacts')}</Link>
              </li>
              <li>
                <Link href="/ai">{t(lang, 'nav.ai')}</Link>
              </li>
              <li>
                <Link href="/account/orders">{t(lang, 'footer.orders')}</Link>
              </li>
              <li>
                <Link href="/account/favorites">{t(lang, 'nav.favorites')}</Link>
              </li>
              <li>
                <Link href="/account/support">{t(lang, 'footer.support')}</Link>
              </li>
            </ul>
          </div>
          <div>
            <h4>{t(lang, 'footer.pay')}</h4>
            <div className="pay-row">
              <span>Payme</span>
              <span>Uzcard</span>
              <span>Humo</span>
            </div>
            <h4 style={{ marginTop: 24 }}>{t(lang, 'footer.docs')}</h4>
            <ul>
              <li>
                <Link href="/legal/offer">{t(lang, 'footer.offer')}</Link>
              </li>
              <li>
                <Link href="/legal/privacy">{t(lang, 'footer.privacy')}</Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {year} VITALO</span>
          <span>{t(lang, 'footer.notMedicine')}</span>
        </div>
      </div>
    </footer>
  );
}
