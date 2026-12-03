import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, ErrorBox, Field, Help, Loading, PageHead } from '../components/ui';

const editPath = (id: string) => `/promo/articles/${id}`;
const LIST = '/promo?tab=articles';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';

type Status = 'draft' | 'published' | 'archived';
export type Block =
  | { type: 'text'; ru: string; uz?: string | null }
  | { type: 'image'; url: string; jpeg?: string | null; width?: number | null; height?: number | null; caption_ru?: string | null; caption_uz?: string | null };

export interface Article {
  id: string;
  slug: string;
  title_ru: string;
  title_uz: string | null;
  summary_ru: string | null;
  summary_uz: string | null;
  cover_url: string | null;
  cover_jpeg: string | null;
  blocks: Block[];
  status: Status;
  published_at: string | null;
  updated_at: string;
}

const STATUS: Record<Status, [string, 'ok' | 'neutral' | 'info']> = {
  draft: ['Черновик', 'info'],
  published: ['Опубликована', 'ok'],
  archived: ['В архиве', 'neutral'],
};

/** «Рассылки» → «Статьи «О здоровье»»: the list of articles; a new one starts as a draft and opens in the editor. */
export function ArticlesTab() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const q = useQuery({ queryKey: ['articles'], queryFn: () => api<{ items: Article[] }>('/staff/articles') });
  const create = useMutation({
    mutationFn: () => api<Article>('/staff/articles', { method: 'POST', body: { title_ru: title.trim() } }),
    onSuccess: (a) => navigate(editPath(a.id)),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim().length >= 2) create.mutate();
  }
  return (
    <>
      <Help id="articles">
        Статьи видят покупатели в Mini App: «Уведомления» → вкладка «О здоровье» (UZ — «Salomatlik haqida»). Статья состоит из абзацев и фото с подписями.
        Пока статья — черновик, её никто не видит. Удалить статью нельзя — только убрать в архив. Чтобы сообщить подписчикам о новой статье, откройте её и
        нажмите «Сообщить подписчикам» — откроется вкладка «Сообщения» с готовой ссылкой на статью.
      </Help>
      <section className="card">
        <form className="article-new" onSubmit={submit}>
          <Field label="Новая статья — заголовок (RU)">
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Например: Зачем нужен витамин D зимой" />
          </Field>
          <button className="btn" disabled={create.isPending || title.trim().length < 2}>
            Создать
          </button>
        </form>
        <ErrorBox error={create.error} />
      </section>
      <section className="card flush">
        {q.isPending ? (
          <div className="pad">
            <Loading />
          </div>
        ) : q.isError ? (
          <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <p className="muted pad">Статей пока нет.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Статья</th>
                  <th>Статус</th>
                  <th>Опубликована</th>
                  <th>Изменена</th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div className="article-row">
                        {a.cover_url ? <img src={a.cover_url} alt="" className="article-thumb" /> : <span className="article-thumb article-thumb-empty" />}
                        <Link to={editPath(a.id)}>{a.title_ru}</Link>
                      </div>
                    </td>
                    <td>
                      <Badge tone={STATUS[a.status][1]}>{STATUS[a.status][0]}</Badge>
                    </td>
                    <td>{a.published_at ? dateTime(a.published_at) : '—'}</td>
                    <td>{dateTime(a.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const upload = (path: string, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return api<{ url: string; jpeg: string; width: number; height: number }>(path, { method: 'POST', form });
};

/** The editor: titles, short texts, cover, paragraphs and photos (RU / UZ), publish / archive. */
export function ArticleEdit() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['articles', id], queryFn: () => api<Article>(`/staff/articles/${id}`) });
  const [draft, setDraft] = useState<Article | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !draft) setDraft(q.data);
  }, [q.data, draft]);

  const save = useMutation({
    mutationFn: (status?: Status) => {
      const d = draft!;
      return api<Article>(`/staff/articles/${id}`, {
        method: 'PATCH',
        body: { title_ru: d.title_ru, title_uz: d.title_uz ?? '', summary_ru: d.summary_ru ?? '', summary_uz: d.summary_uz ?? '', slug: d.slug, blocks: d.blocks, ...(status && { status }) },
      });
    },
    onSuccess: (a) => {
      setDraft(a);
      setSaved(true);
      client.setQueryData(['articles', id], a);
      void client.invalidateQueries({ queryKey: ['articles'], exact: true });
    },
  });
  const cover = useMutation({
    mutationFn: (file: File | null) => (file ? api<Article>(`/staff/articles/${id}/cover`, { method: 'POST', form: formOf(file) }) : api<Article>(`/staff/articles/${id}/cover/remove`, { method: 'POST', body: {} })),
    onSuccess: (a) => setDraft((d) => d && { ...d, cover_url: a.cover_url, cover_jpeg: a.cover_jpeg }),
  });
  const photo = useMutation({
    mutationFn: ({ file }: { file: File; at: number }) => upload(`/staff/articles/${id}/photos`, file),
    onSuccess: (p, { at }) => edit((blocks) => [...blocks.slice(0, at), { type: 'image', url: p.url, jpeg: p.jpeg, width: p.width, height: p.height, caption_ru: '', caption_uz: '' }, ...blocks.slice(at)]),
  });

  if (q.isPending || (!draft && !q.isError)) return <div className="pad"><Loading /></div>;
  if (q.isError) return <div className="pad"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>;
  const d = draft!;

  function set<K extends keyof Article>(key: K, value: Article[K]) {
    setDraft((x) => x && { ...x, [key]: value });
    setSaved(false);
  }
  function edit(fn: (blocks: Block[]) => Block[]) {
    setDraft((x) => x && { ...x, blocks: fn(x.blocks) });
    setSaved(false);
  }
  const setBlock = (i: number, patch: Partial<Block>) => edit((bs) => bs.map((b, j) => (j === i ? ({ ...b, ...patch } as Block) : b)));
  const move = (i: number, by: -1 | 1) =>
    edit((bs) => {
      const next = [...bs];
      const j = i + by;
      if (j < 0 || j >= next.length) return bs;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const remove = (i: number) => edit((bs) => bs.filter((_, j) => j !== i));
  const addText = (at: number) => edit((bs) => [...bs.slice(0, at), { type: 'text', ru: '', uz: '' }, ...bs.slice(at)]);

  const notifyHref = `/promo?${new URLSearchParams({ article: d.slug, title_ru: d.title_ru, title_uz: d.title_uz ?? '', text_ru: d.summary_ru ?? '', text_uz: d.summary_uz ?? '' })}`;
  const dirty = !saved && JSON.stringify(d) !== JSON.stringify(q.data);

  return (
    <div className="pad article-edit">
      <PageHead
        title={
          <>
            <Link to={LIST} className="muted small">
              ← Рассылки · Статьи
            </Link>
            <br />
            {d.title_ru || 'Статья'} <Badge tone={STATUS[d.status][1]}>{STATUS[d.status][0]}</Badge>
          </>
        }
      >
        {d.status === 'published' && (
          <Link to={notifyHref} className="btn btn-ghost">
            Сообщить подписчикам
          </Link>
        )}
        {d.status !== 'archived' && (
          <button type="button" className="btn btn-ghost" disabled={save.isPending} onClick={() => save.mutate('archived')}>
            В архив
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={save.isPending} onClick={() => save.mutate(undefined)}>
          Сохранить
        </button>
        {d.status !== 'published' && (
          <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate('published')}>
            Опубликовать
          </button>
        )}
      </PageHead>
      <ErrorBox error={save.error} />
      {saved && <div className="alert alert-ok">Сохранено</div>}
      {dirty && <div className="alert alert-info">Есть несохранённые изменения</div>}

      <section className="card">
        <h2>Заголовок и краткое описание</h2>
        <div className="grid-2">
          <Field label="Заголовок (RU)">
            <input value={d.title_ru} onChange={(e) => set('title_ru', e.target.value)} maxLength={140} required />
          </Field>
          <Field label="Sarlavha (UZ)" hint="Пусто — покажем русский заголовок">
            <input value={d.title_uz ?? ''} onChange={(e) => set('title_uz', e.target.value)} maxLength={140} />
          </Field>
          <Field label="Кратко (RU)" hint="1–2 предложения: видно в списке статей">
            <textarea value={d.summary_ru ?? ''} onChange={(e) => set('summary_ru', e.target.value)} maxLength={300} rows={2} />
          </Field>
          <Field label="Qisqacha (UZ)">
            <textarea value={d.summary_uz ?? ''} onChange={(e) => set('summary_uz', e.target.value)} maxLength={300} rows={2} />
          </Field>
        </div>
        <Field label="Адрес статьи" hint={`В Mini App: /articles/${d.slug}. Латиница, цифры и дефис.`}>
          <input value={d.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} maxLength={80} />
        </Field>
      </section>

      <section className="card">
        <h2>Обложка</h2>
        <div className="article-cover">
          {d.cover_url ? <img src={d.cover_url} alt="" /> : <span className="muted small">Нет обложки — в списке будет карточка без фото</span>}
        </div>
        <div className="page-actions">
          <label className="btn btn-sm btn-ghost">
            {d.cover_url ? 'Заменить обложку' : 'Загрузить обложку'}
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={cover.isPending} onChange={(e) => e.target.files?.[0] && cover.mutate(e.target.files[0])} />
          </label>
          {d.cover_url && (
            <button type="button" className="btn btn-sm btn-ghost text-bad" disabled={cover.isPending} onClick={() => cover.mutate(null)}>
              Убрать
            </button>
          )}
        </div>
        <p className="muted small">Лучше горизонтальное фото 1200×675 (16:9). Обрезается по центру, сжимается на сервере. Обложка сохраняется сразу.</p>
        <ErrorBox error={cover.error} />
      </section>

      <section className="card">
        <h2>Текст и фото</h2>
        <p className="muted small">Абзацы и фото идут в том порядке, как здесь. Пустой узбекский текст — покажем русский. Фото — JPG, PNG или WebP; после добавления нажмите «Сохранить».</p>
        <ErrorBox error={photo.error} />
        {d.blocks.map((b, i) => (
          <div key={i} className="article-block">
            <div className="article-block-head">
              <strong className="small">{b.type === 'text' ? `Абзац ${i + 1}` : `Фото ${i + 1}`}</strong>
              <span className="article-block-tools">
                <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Выше">
                  ↑
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={i === d.blocks.length - 1} onClick={() => move(i, 1)} aria-label="Ниже">
                  ↓
                </button>
                <button type="button" className="btn btn-sm btn-ghost text-bad" onClick={() => remove(i)}>
                  Убрать
                </button>
              </span>
            </div>
            {b.type === 'text' ? (
              <div className="grid-2">
                <Field label="RU">
                  <textarea value={b.ru} onChange={(e) => setBlock(i, { ru: e.target.value })} maxLength={5000} rows={5} />
                </Field>
                <Field label="UZ">
                  <textarea value={b.uz ?? ''} onChange={(e) => setBlock(i, { uz: e.target.value })} maxLength={5000} rows={5} />
                </Field>
              </div>
            ) : (
              <>
                <div className="article-photo">
                  <img src={b.url} alt="" />
                </div>
                <div className="grid-2">
                  <Field label="Подпись к фото (RU)">
                    <input value={b.caption_ru ?? ''} onChange={(e) => setBlock(i, { caption_ru: e.target.value })} maxLength={200} />
                  </Field>
                  <Field label="Rasm izohi (UZ)">
                    <input value={b.caption_uz ?? ''} onChange={(e) => setBlock(i, { caption_uz: e.target.value })} maxLength={200} />
                  </Field>
                </div>
              </>
            )}
            <AddButtons at={i + 1} onText={addText} onPhoto={(file, at) => photo.mutate({ file, at })} busy={photo.isPending} />
          </div>
        ))}
        {d.blocks.length === 0 && <AddButtons at={0} onText={addText} onPhoto={(file, at) => photo.mutate({ file, at })} busy={photo.isPending} />}
      </section>
    </div>
  );
}

function formOf(file: File) {
  const form = new FormData();
  form.append('file', file);
  return form;
}

function AddButtons({ at, onText, onPhoto, busy }: { at: number; onText: (at: number) => void; onPhoto: (file: File, at: number) => void; busy: boolean }) {
  return (
    <div className="article-add">
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => onText(at)}>
        + Абзац
      </button>
      <label className="btn btn-sm btn-ghost">
        {busy ? 'Загружаю…' : '+ Фото'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPhoto(f, at);
            e.target.value = '';
          }}
        />
      </label>
    </div>
  );
}
