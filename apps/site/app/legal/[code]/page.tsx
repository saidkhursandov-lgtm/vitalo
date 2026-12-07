import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { apiTry } from '@/lib/server-api';
import { t } from '@/lib/i18n';
import { getLang } from '@/lib/lang';
import { Markdown } from '@/components/Markdown';
import { InfoShell } from '@/components/InfoShell';

interface LegalDoc {
  code: 'offer' | 'privacy';
  version: string;
  text_ru: string;
  text_uz: string;
}

const TITLE = { offer: 'footer.offer', privacy: 'footer.privacy' } as const;

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const key = TITLE[code as keyof typeof TITLE];
  return key ? { title: t(await getLang(), key), alternates: { canonical: `/legal/${code}` } } : {};
}

/** /legal/offer, /legal/privacy — the active version from the API, the same text the Mini App shows. */
export default async function LegalPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const key = TITLE[code as keyof typeof TITLE];
  if (!key) notFound();
  const lang = await getLang();
  const docs = await apiTry<LegalDoc[]>('/legal/documents', 600);
  const doc = docs?.find((d) => d.code === code);
  if (!doc) notFound();
  return (
    <InfoShell lang={lang} page={code as 'offer' | 'privacy'} title={t(lang, key)}>
      <p className="hint">{lang === 'uz' ? 'Versiya' : 'Версия'} {doc.version}</p>
      <section className="card legal-card">
        <Markdown text={lang === 'uz' ? doc.text_uz : doc.text_ru} />
      </section>
    </InfoShell>
  );
}
