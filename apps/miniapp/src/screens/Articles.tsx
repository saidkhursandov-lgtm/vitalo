import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArticleIcon } from '../components/Icons';
import { Picture } from '../components/Picture';
import { EmptyState, ErrorState, Loading } from '../components/ui';
import { track } from '../lib/analytics';
import { useI18n } from '../lib/i18n';
import { useArticle, useArticles } from '../lib/queries';
import type { Lang } from '../lib/types';

/** «12 декабря 2026» — articles show the day only, in Tashkent time. */
const UZ_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
export function articleDate(iso: string, lang: Lang): string {
  if (lang === 'uz') {
    // browsers have no Uzbek month names («2026 M12 3»): «3-dekabr, 2026»
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(iso));
    const n = (t: string) => Number(parts.find((x) => x.type === t)?.value);
    return `${n('day')}-${UZ_MONTHS[n('month') - 1]}, ${n('year')}`;
  }
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}

/**
 * «О здоровье» / «Salomatlik haqida»: the fourth tab of «Уведомления» — published health articles, newest first,
 * a card with the cover photo, title and short text.
 */
export function ArticlesList() {
  const { t, lang } = useI18n();
  const list = useArticles(lang);
  if (list.isPending) return <Loading variant="list" />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data.length) return <EmptyState icon={ArticleIcon} title={t('articles.empty')} text={t('articles.emptyText')} />;
  return (
    <ul className="article-list" role="tabpanel">
      {list.data.map((a, i) => (
        <li key={a.id}>
          <Link to={`/articles/${a.slug}?from=centre`} className="card article-card">
            {a.cover && <Picture src={a.cover} className="article-card-cover" eager={i === 0} />}
            <span className="article-card-text">
              <strong>{a.title}</strong>
              {a.summary && <span>{a.summary}</span>}
              <span className="hint small">{articleDate(a.published_at, lang)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One article: cover, title, date, then paragraphs and photos in the order the marketer put them. */
export function ArticleScreen() {
  const { t, lang } = useI18n();
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const page = useArticle(slug, lang);
  const loaded = !!page.data;
  useEffect(() => {
    if (loaded) track('article_open', { slug, source: params.get('from') === 'centre' ? 'centre' : 'link' });
  }, [loaded, slug, params]);

  if (page.isPending) return <div className="page"><Loading variant="list" /></div>;
  if (page.isError) {
    return (
      <div className="page">
        {(page.error as { status?: number }).status === 404 ? (
          <EmptyState icon={ArticleIcon} title={t('articles.notFound')} action={<Link to="/notifications" className="btn">{t('articles.all')}</Link>} />
        ) : (
          <ErrorState error={page.error} onRetry={() => void page.refetch()} />
        )}
      </div>
    );
  }
  const a = page.data;
  return (
    <article className="page article">
      {a.cover && <Picture src={a.cover} className="article-cover" eager />}
      <h1>{a.title}</h1>
      <p className="hint small">{articleDate(a.published_at, lang)}</p>
      {a.blocks.map((b, i) =>
        b.type === 'text' ? (
          b.text.split(/\n{2,}/).map((p, j) => (
            <p key={`${i}-${j}`} className="article-text">
              {p}
            </p>
          ))
        ) : (
          <figure key={i} className="article-figure">
            <Picture src={b.image} alt={b.caption ?? ''} />
            {b.caption && <figcaption>{b.caption}</figcaption>}
          </figure>
        ),
      )}
      <p className="article-note">{t('articles.note')}</p>
      <Link to="/catalog" className="btn btn-block">
        {t('articles.toCatalog')}
      </Link>
    </article>
  );
}
