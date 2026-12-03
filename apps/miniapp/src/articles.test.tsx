import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from './lib/i18n';
import type { Lang } from './lib/types';
import { ArticleScreen } from './screens/Articles';

vi.mock('./lib/telegram', async (orig) => {
  const real = await orig<typeof import('./lib/telegram')>();
  return { ...real, telegram: () => null };
});

let events: { event: string; props?: Record<string, unknown> }[];
let urls: string[];
let status: number;
const article = {
  id: 'a1',
  slug: 'vitamin-d',
  title: 'Зачем витамин D зимой',
  summary: 'Коротко',
  cover: { webp: '/uploads/articles/c.webp', jpeg: '/uploads/articles/c.jpg', width: 1200, height: 675 },
  published_at: '2026-12-01T10:00:00Z',
  blocks: [
    { type: 'text', text: 'Первый абзац.\n\nВторой абзац.' },
    { type: 'image', image: { webp: '/uploads/articles/p.webp', jpeg: '/uploads/articles/p.jpg', width: 1200, height: 800 }, caption: 'Солнце зимой' },
    { type: 'text', text: 'Третий абзац.' },
  ],
};
beforeEach(() => {
  events = [];
  urls = [];
  status = 200;
  vi.stubGlobal('scrollTo', () => undefined);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    urls.push(url);
    if (url.includes('/analytics/events')) {
      events.push(JSON.parse(init.body as string));
      return new Response('{}');
    }
    if (status !== 200) return new Response(JSON.stringify({ message: 'Article not found' }), { status });
    return new Response(JSON.stringify(article));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(lang: Lang, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider lang={lang} setLang={() => undefined}>
          <Routes>
            <Route path="/articles/:slug" element={<ArticleScreen />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('«О здоровье»: the article page', () => {
  it('cover, title, paragraphs and photos with captions in order, the note «не является медицинской консультацией»', async () => {
    const { container } = show('ru', '/articles/vitamin-d?from=centre');
    expect(await screen.findByRole('heading', { name: 'Зачем витамин D зимой' })).toBeTruthy();
    expect([...container.querySelectorAll('.article-text, figcaption')].map((e) => e.textContent)).toEqual(['Первый абзац.', 'Второй абзац.', 'Солнце зимой', 'Третий абзац.']);
    expect(container.querySelectorAll('img')).toHaveLength(2);
    expect(screen.getByText(/не является медицинской консультацией/)).toBeTruthy();
    expect(urls.some((u) => u.includes('/articles/vitamin-d?lang=ru'))).toBe(true);
    await waitFor(() => expect(events).toContainEqual({ event: 'article_open', props: { slug: 'vitamin-d', source: 'centre' } }));
  });

  it('asks in Uzbek; a missing article says so', async () => {
    status = 404;
    show('uz', '/articles/old');
    expect(await screen.findByText('Maqola topilmadi')).toBeTruthy();
    const { articleDate } = await import('./screens/Articles');
    expect(articleDate('2026-12-01T10:00:00Z', 'uz')).toBe('1-dekabr, 2026');
    expect(urls.some((u) => u.includes('/articles/old?lang=uz'))).toBe(true);
  });
});
