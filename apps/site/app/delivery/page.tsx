import type { Metadata } from 'next';
import Link from 'next/link';
import { Clock, CreditCard, PackageCheck, Smartphone, Truck, Wallet } from 'lucide-react';
import { apiTry } from '@/lib/server-api';
import { t } from '@/lib/i18n';
import { getLang } from '@/lib/lang';
import { money } from '@/lib/format';
import type { Lang, PublicTariff } from '@/lib/types';
import { InfoShell } from '@/components/InfoShell';

export async function generateMetadata(): Promise<Metadata> {
  const lang = await getLang();
  return { title: t(lang, 'info.delivery'), description: t(lang, 'info.deliveryLead'), alternates: { canonical: '/delivery' } };
}

const days = (lang: Lang, r: PublicTariff) =>
  r.min_days == null || r.max_days == null ? '—' : r.min_days === r.max_days ? t(lang, 'info.daysOne', { n: r.min_days }) : t(lang, 'info.days', { min: r.min_days, max: r.max_days });

/** /delivery — «Оплата и доставка»: the payment ways and the real tariffs from the admin (price, free from, term). */
export default async function DeliveryPage() {
  const lang = await getLang();
  const tariffs = await apiTry<PublicTariff[]>('/delivery/tariffs', 300);
  const pay = [
    { icon: Smartphone, text: t(lang, 'info.pay1') },
    { icon: CreditCard, text: t(lang, 'info.pay2') },
    { icon: Wallet, text: t(lang, 'info.pay3') },
    { icon: Clock, text: t(lang, 'info.pay4') },
  ];
  return (
    <InfoShell lang={lang} page="delivery" title={t(lang, 'info.delivery')} lead={t(lang, 'info.deliveryLead')}>
      <section className="card info-card">
        <h2 className="info-h">
          <span className="info-ic">
            <CreditCard size={20} strokeWidth={1.8} />
          </span>
          {t(lang, 'info.payTitle')}
        </h2>
        <ul className="info-list">
          {pay.map(({ icon: Icon, text }) => (
            <li key={text}>
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card info-card">
        <h2 className="info-h">
          <span className="info-ic">
            <Truck size={20} strokeWidth={1.8} />
          </span>
          {t(lang, 'info.shipTitle')}
        </h2>
        <ul className="info-list">
          <li>
            <PackageCheck size={18} strokeWidth={1.8} aria-hidden="true" />
            <span>{t(lang, 'info.shipFlow')}</span>
          </li>
        </ul>
        {tariffs?.length ? (
          <>
            <div className="tariff-table" role="table">
              <div className="tariff-row is-head" role="row">
                <span role="columnheader">{t(lang, 'info.region')}</span>
                <span role="columnheader">{t(lang, 'info.price')}</span>
                <span role="columnheader">{t(lang, 'info.free')}</span>
                <span role="columnheader">{t(lang, 'info.term')}</span>
              </div>
              {tariffs.map((r) => (
                <div key={r.region_id} className={`tariff-row${r.is_tashkent ? ' is-main' : ''}`} role="row">
                  <span role="cell" className="tariff-name">
                    {lang === 'uz' ? (r.name_uz ?? r.name_ru) : r.name_ru}
                    {(lang === 'uz' ? (r.note_uz ?? r.note_ru) : r.note_ru) ? <small className="hint">{lang === 'uz' ? (r.note_uz ?? r.note_ru) : r.note_ru}</small> : null}
                  </span>
                  <span role="cell" data-label={t(lang, 'info.price')}>{money(r.tariff_uzs, lang)}</span>
                  <span role="cell" data-label={t(lang, 'info.free')}>{r.free_from_uzs > 0 ? money(r.free_from_uzs, lang) : '—'}</span>
                  <span role="cell" data-label={t(lang, 'info.term')}>{days(lang, r)}</span>
                </div>
              ))}
            </div>
            <p className="hint">{t(lang, 'info.termNote')}</p>
          </>
        ) : (
          <p className="hint">{t(lang, 'info.noTariffs')}</p>
        )}
        <p className="hint">{t(lang, 'info.usa')}</p>
      </section>

      <div className="info-actions">
        <Link href="/catalog" className="btn">
          {t(lang, 'home.heroCatalog')}
        </Link>
        <Link href="/contacts" className="btn btn-secondary">
          {t(lang, 'info.contacts')}
        </Link>
      </div>
    </InfoShell>
  );
}
