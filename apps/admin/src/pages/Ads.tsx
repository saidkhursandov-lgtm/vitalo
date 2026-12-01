import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, ErrorBox, Field, Loading, Modal, PageHead } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useSession } from '../lib/auth';
import { money } from '../lib/format';
import { ProductPicker } from './Purchases';

export interface AdRow {
  source: string;
  name: string | null;
  product: { id: string; name: string; sku: string } | null;
  link: string | null;
  archived: boolean;
  starts: number;
  opened_shop: number;
  orders: number;
  paid_orders: number;
  paid_uzs: number;
}

const PERIODS = [
  [7, '7 дней'],
  [30, '30 дней'],
  [90, '90 дней'],
] as const;

/** Share of `n` in `base`, or nothing when the base is too small to mean anything. */
export function share(n: number, base: number): string {
  return base >= 10 ? `${Math.round((n / base) * 100)}%` : '';
}

/**
 * #180 «Реклама»: a link per ad (t.me/<bot>?start=ad_<code>) and what it brought — who pressed «Start», opened the shop,
 * ordered and paid. A customer counts for the first ad they came through.
 */
export function Ads() {
  const { can } = useSession();
  const [days, setDays] = useState<(typeof PERIODS)[number][0]>(30);
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ads', days], queryFn: () => api<{ rows: AdRow[] }>(`/staff/ads?days=${days}`) });
  const archive = useMutation({
    mutationFn: (r: AdRow) => api(`/staff/ads/links/${r.source}/archive`, { method: 'POST', body: { archived: !r.archived } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ads'] }),
  });
  const copy = (r: AdRow) => {
    if (!r.link) return;
    void navigator.clipboard?.writeText(r.link).then(() => setCopied(r.source), () => undefined);
  };

  return (
    <>
      <PageHead title="Реклама">
        {can('ads.manage') && (
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            Новая ссылка
          </button>
        )}
      </PageHead>
      <section className="card">
        <div className="section-head">
          <h2>Что принесла каждая ссылка</h2>
          <div className="segmented">
            {PERIODS.map(([p, label]) => (
              <button key={p} className={days === p ? 'is-on' : ''} onClick={() => setDays(p)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small">
          Для каждого объявления — своя ссылка. «Старт» — сколько разных людей открыли бота по ссылке; «Открыли магазин» — сколько из них зашли в Mini App;
          заказы и оплаты — заказы этих клиентов (тестовые и отменённые не считаем). Клиент засчитывается первой рекламе, по которой пришёл.
        </p>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.rows.length === 0 ? (
          <p className="muted">Ссылок пока нет. Нажмите «Новая ссылка» и поставьте её в объявление вместо обычной ссылки на бота.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Ссылка</th>
                  <th className="num">Старт</th>
                  <th className="num">Открыли магазин</th>
                  <th className="num">Заказы</th>
                  <th className="num">Оплачено</th>
                  <th className="num">Сумма оплат</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r) => (
                  <tr key={r.source}>
                    <td>
                      <div className="strong">
                        {r.name ?? r.source} {r.archived && <Badge>в архиве</Badge>}
                      </div>
                      <div className="muted small">
                        {r.source}
                        {r.product ? ` · ${r.product.name}` : r.name ? ' · главная магазина' : ' · ссылка сделана не в админке'}
                      </div>
                    </td>
                    <td className="num strong">{r.starts}</td>
                    <td className="num">
                      {r.opened_shop} <span className="muted small">{share(r.opened_shop, r.starts)}</span>
                    </td>
                    <td className="num">{r.orders}</td>
                    <td className="num strong">{r.paid_orders}</td>
                    <td className="num">{money(r.paid_uzs)}</td>
                    <td className="nowrap">
                      {r.link && (
                        <button className="btn btn-ghost" onClick={() => copy(r)}>
                          {copied === r.source ? 'Скопировано' : 'Копировать ссылку'}
                        </button>
                      )}
                      {can('ads.manage') && r.name !== null && (
                        <button className="btn btn-ghost" disabled={archive.isPending} onClick={() => archive.mutate(r)}>
                          {r.archived ? 'Вернуть' : 'В архив'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {adding && <NewAdLink onClose={() => setAdding(false)} />}
    </>
  );
}

function NewAdLink({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [product, setProduct] = useState<{ id: string; sku: string; name_ru: string } | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api<{ code: string; link: string | null }>('/staff/ads/links', { method: 'POST', body: { code: code.trim().toLowerCase(), name, product_id: product?.id ?? null } }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['ads'] });
      setMade(res.link ?? `ad_${res.code}`);
    },
  });
  const codeOk = /^[a-z0-9-]{2,40}$/.test(code.trim().toLowerCase());

  if (made)
    return (
      <Modal title="Ссылка готова" onClose={onClose}>
        <p>Поставьте эту ссылку в объявление вместо обычной ссылки на бота:</p>
        <p className="strong" style={{ wordBreak: 'break-all' }}>
          {made}
        </p>
        <div className="modal-actions">
          <button className="btn btn-primary" onClick={() => void navigator.clipboard?.writeText(made).then(onClose, onClose)}>
            Копировать и закрыть
          </button>
        </div>
      </Modal>
    );

  return (
    <Modal title="Новая ссылка для рекламы" onClose={onClose}>
      <Field label="Название" hint="Для себя: где и что за объявление">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reels креатин, декабрь" maxLength={80} />
      </Field>
      <Field label="Код в ссылке" hint="Латиница, цифры и «-», 2–40 символов. Потом не меняется">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ig-dec-creatine" maxLength={40} />
      </Field>
      <Field label="Куда ведёт" hint="Товар, который бот откроет сразу. Без товара — главная магазина">
        {product ? (
          <div>
            {product.name_ru} <span className="muted small">{product.sku}</span>{' '}
            <button type="button" className="btn btn-ghost" onClick={() => setProduct(null)}>
              Убрать
            </button>
          </div>
        ) : (
          <ProductPicker exclude={[]} onPick={setProduct} />
        )}
      </Field>
      {save.isError && <p className="alert alert-error">{errorText(save.error)}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Отмена
        </button>
        <button className="btn btn-primary" disabled={!codeOk || name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>
          Создать ссылку
        </button>
      </div>
    </Modal>
  );
}
