import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Layers, ShieldCheck, Stethoscope, Truck } from 'lucide-react';
import { t } from '@/lib/i18n';
import { getLang } from '@/lib/lang';
import { InfoShell } from '@/components/InfoShell';

export async function generateMetadata(): Promise<Metadata> {
  const lang = await getLang();
  return { title: t(lang, 'info.about'), description: t(lang, 'info.aboutLead'), alternates: { canonical: '/about' } };
}

/**
 * /about — «О нас». Only statements the shop already makes on the home page (how goods are chosen); the doctor's
 * name, photo and documents come with the owner's answers to audit В-4 and В-6.
 */
export default async function AboutPage() {
  const lang = await getLang();
  const how = [
    { icon: BadgeCheck, title: t(lang, 'home.how1'), text: t(lang, 'home.how1t') },
    { icon: Stethoscope, title: t(lang, 'home.how2'), text: t(lang, 'home.how2t') },
    { icon: ShieldCheck, title: t(lang, 'home.how3'), text: t(lang, 'home.how3t') },
    { icon: Truck, title: t(lang, 'home.how4'), text: t(lang, 'info.deliveryLead') },
  ];
  const steps = [t(lang, 'info.step1'), t(lang, 'info.step2'), t(lang, 'info.step3'), t(lang, 'info.step4')];
  return (
    <InfoShell lang={lang} page="about" title={t(lang, 'info.about')} lead={t(lang, 'info.aboutLead')}>
      <section className="card info-card">
        <h2 className="info-h">
          <span className="info-ic">
            <Stethoscope size={20} strokeWidth={1.8} />
          </span>
          {t(lang, 'info.howTitle')}
        </h2>
        <div className="info-features">
          {how.map(({ icon: Icon, title, text }) => (
            <div key={title} className="info-feature">
              <Icon size={22} strokeWidth={1.8} />
              <b>{title}</b>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="card info-card">
        <h2 className="info-h">
          <span className="info-ic">
            <Layers size={20} strokeWidth={1.8} />
          </span>
          {t(lang, 'info.stepsTitle')}
        </h2>
        <ol className="info-steps">
          {steps.map((s, i) => (
            <li key={s}>
              <span className="info-step-n">{i + 1}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="info-actions">
        <Link href="/catalog" className="btn">
          {t(lang, 'home.heroCatalog')}
        </Link>
        <Link href="/delivery" className="btn btn-secondary">
          {t(lang, 'info.delivery')}
        </Link>
      </div>
    </InfoShell>
  );
}
