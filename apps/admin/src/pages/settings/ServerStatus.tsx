import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, ErrorBox, Help, Loading } from '../../components/ui';
import { api } from '../../lib/api';
import { dateTime } from '../../lib/format';

type Level = 'ok' | 'warn' | 'bad' | 'info';

interface Check {
  level: Level;
  key: string;
  title: string;
  text: string;
}

export interface ServerStatusData {
  available: boolean;
  checked_at: string | null;
  stale: boolean;
  overall: 'ok' | 'warn' | 'bad' | null;
  items: Check[];
  can_run: boolean;
}

const LEVEL: Record<Level, { tone: 'ok' | 'warn' | 'bad' | 'neutral'; label: string }> = {
  bad: { tone: 'bad', label: 'Сбой' },
  warn: { tone: 'warn', label: 'Скоро срок' },
  ok: { tone: 'ok', label: 'В порядке' },
  info: { tone: 'neutral', label: 'Заметка' },
};
const ORDER: Level[] = ['bad', 'warn', 'ok', 'info'];

/** 07.12.2026: server checks (disk, backups, HTTPS, domain, services) — instead of the twice-a-day chat report. */
export function ServerStatusSettings() {
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['settings', 'server-status'], queryFn: () => api<ServerStatusData>('/staff/server-status') });
  const run = useMutation({
    mutationFn: () => api<ServerStatusData>('/staff/server-status/run', { method: 'POST' }),
    onSuccess: (s) => client.setQueryData(['settings', 'server-status'], s),
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data;
  const items = [...s.items].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level));

  return (
    <section className="card">
      <h2>Состояние сервера</h2>
      <Help id="server-status">
        Сервер проверяет себя каждый час: диск, резервные копии (на сервере и в Google Drive), сертификат HTTPS, оплату домена
        vitalo.uz и работу служб. В Telegram-группу бот пишет только при сбое или когда подходит срок (сертификат, домен, мало
        места), и один раз — когда всё снова в порядке.
      </Help>
      {!s.available ? (
        <div className="alert alert-info">Нет данных: проверки работают только на боевом сервере.</div>
      ) : (
        <>
          {s.overall === 'bad' && <div className="alert alert-error">Есть сбой — подробности ниже.</div>}
          {s.overall === 'warn' && <div className="alert alert-warn">Подходит срок — подробности ниже.</div>}
          {s.overall === 'ok' && <div className="alert alert-ok">Всё работает.</div>}
          {s.stale && <div className="alert alert-warn">Последняя проверка была давно — похоже, плановая проверка не запускается.</div>}
          <p className="muted small">Последняя проверка: {dateTime(s.checked_at)}</p>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {items.map((i, n) => (
                  <tr key={`${i.key}-${n}`}>
                    <td>
                      <Badge tone={LEVEL[i.level].tone} dot>
                        {LEVEL[i.level].label}
                      </Badge>
                    </td>
                    <td>
                      <b>{i.title}</b>
                    </td>
                    <td>{i.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <ErrorBox error={run.error} />
      {s.can_run && (
        <button className="btn btn-ghost" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? 'Проверяю… (до 2 минут)' : 'Проверить сейчас'}
        </button>
      )}
    </section>
  );
}
