import type { Metadata } from 'next';
import Link from 'next/link';
import { AtSign, Clock, LifeBuoy, MapPin, Phone, Send } from 'lucide-react';
import { t } from '@/lib/i18n';
import { botUsername, getLang } from '@/lib/lang';
import { shopContacts } from '@/lib/contacts';
import { InfoShell } from '@/components/InfoShell';

export async function generateMetadata(): Promise<Metadata> {
  const lang = await getLang();
  return { title: t(lang, 'info.contacts'), description: t(lang, 'info.contactsLead'), alternates: { canonical: '/contacts' } };
}

/** /contacts — only what the owner filled in (SITE_* in the environment) plus Telegram, which is always there. */
export default async function ContactsPage() {
  const lang = await getLang();
  const c = shopContacts(lang);
  const tg = `https://t.me/${c.supportTelegram ?? botUsername()}`;
  return (
    <InfoShell lang={lang} page="contacts" title={t(lang, 'info.contacts')} lead={t(lang, 'info.contactsLead')}>
      <div className="info-grid">
        <section className="card info-card">
          <h2 className="info-h">
            <span className="info-ic">
              <Send size={20} strokeWidth={1.8} />
            </span>
            {t(lang, 'info.tgTitle')}
          </h2>
          <p>{t(lang, 'info.tgText')}</p>
          <a className="btn btn-secondary" href={tg} target="_blank" rel="noopener noreferrer">
            <Send size={16} strokeWidth={1.8} /> {t(lang, 'info.tgButton')}
          </a>
        </section>

        <section className="card info-card">
          <h2 className="info-h">
            <span className="info-ic">
              <LifeBuoy size={20} strokeWidth={1.8} />
            </span>
            {t(lang, 'info.supportTitle')}
          </h2>
          <p>{t(lang, 'info.supportText')}</p>
          <Link className="btn btn-secondary" href="/account/support">
            {t(lang, 'info.supportButton')}
          </Link>
        </section>

        {c.phones.length ? (
          <section className="card info-card">
            <h2 className="info-h">
              <span className="info-ic">
                <Phone size={20} strokeWidth={1.8} />
              </span>
              {t(lang, 'info.phones')}
            </h2>
            <ul className="phone-list">
              {c.phones.map((p) => (
                <li key={p.tel}>
                  <span>
                    <b>{p.pretty}</b>
                    {p.label ? <span className="hint">{p.label}</span> : null}
                  </span>
                  <a className="btn btn-secondary btn-sm" href={`tel:${p.tel}`}>
                    <Phone size={14} strokeWidth={1.8} /> {t(lang, 'info.call')}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {c.address ? (
          <section className="card info-card">
            <h2 className="info-h">
              <span className="info-ic">
                <MapPin size={20} strokeWidth={1.8} />
              </span>
              {t(lang, 'info.address')}
            </h2>
            <p>{c.address}</p>
            {c.mapUrl ? (
              <a className="btn btn-secondary btn-sm" href={c.mapUrl} target="_blank" rel="noopener noreferrer">
                <MapPin size={14} strokeWidth={1.8} /> {lang === 'uz' ? 'Xaritada' : 'На карте'}
              </a>
            ) : null}
          </section>
        ) : null}

        {c.hours ? (
          <section className="card info-card">
            <h2 className="info-h">
              <span className="info-ic">
                <Clock size={20} strokeWidth={1.8} />
              </span>
              {t(lang, 'info.hours')}
            </h2>
            <p>
              <b>{c.hours}</b>
            </p>
          </section>
        ) : null}

        {c.instagram ? (
          <section className="card info-card">
            <h2 className="info-h">
              <span className="info-ic">
                <AtSign size={20} strokeWidth={1.8} />
              </span>
              {t(lang, 'info.social')}
            </h2>
            <a className="link" href={`https://instagram.com/${c.instagram}`} target="_blank" rel="noopener noreferrer">
              @{c.instagram}
            </a>
          </section>
        ) : null}
      </div>
    </InfoShell>
  );
}
