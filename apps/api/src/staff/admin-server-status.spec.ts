import { parseServerStatus } from './admin-server-status';

describe('parseServerStatus (Настройки → Сервер)', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  const file = (checked_at: string, levels: string[]) =>
    JSON.stringify({ checked_at, items: levels.map((level, i) => ({ level, key: `k${i}`, title: `T${i}`, text: `text ${i}` })) });

  it('no file or a broken file → no data', () => {
    expect(parseServerStatus(null, now, false)).toMatchObject({ available: false, items: [] });
    expect(parseServerStatus('{not json', now, true)).toMatchObject({ available: false, can_run: true });
    expect(parseServerStatus('{"items":[]}', now, true).available).toBe(false);
  });

  it('overall is the worst level; unknown levels are dropped', () => {
    expect(parseServerStatus(file('2026-12-07T09:30:00Z', ['ok', 'info']), now, true).overall).toBe('ok');
    expect(parseServerStatus(file('2026-12-07T09:30:00Z', ['ok', 'warn']), now, true).overall).toBe('warn');
    const s = parseServerStatus(file('2026-12-07T09:30:00Z', ['warn', 'bad', 'weird']), now, true);
    expect(s.overall).toBe('bad');
    expect(s.items).toHaveLength(2);
    expect(s.stale).toBe(false);
  });

  it('a check older than 3 hours is stale', () => {
    expect(parseServerStatus(file('2026-12-07T06:30:00Z', ['ok']), now, true).stale).toBe(true);
  });
});
