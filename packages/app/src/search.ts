import { BASE, ENTITY_ID } from './config.ts';
import { mark } from './log.ts';

export interface Suggestion {
  id: string;
  label: string;
  description: string;
  direct?: boolean;
}

interface PagefindResult {
  id: string;
  data: () => Promise<{ meta: Record<string, string> }>;
}

interface Pagefind {
  options: (o: Record<string, unknown>) => Promise<void>;
  init: () => Promise<void>;
  search: (q: string) => Promise<{ results: PagefindResult[] }>;
  preload: (q: string) => Promise<void>;
}

let pagefind: Promise<Pagefind> | undefined;

/** Pagefind finds candidates well but ranks long records low; this many are re-ranked by label match. */
const CANDIDATES = 30;

const norm = (text: string): string => text.toLocaleLowerCase('en').trim();

/** Lower is better: exact label, exact alias, label prefix, alias prefix, a word prefix, then the rest. */
function matchScore(query: string, meta: Record<string, string>): number {
  const q = norm(query);
  const label = norm(meta.title ?? '');
  const aliases = (meta.aliases ?? '').split(' | ').map(norm).filter(Boolean);
  if (label === q) {
    return 0;
  }
  if (aliases.includes(q)) {
    return 1;
  }
  if (label.startsWith(q)) {
    return 2;
  }
  if (aliases.some(a => a.startsWith(q))) {
    return 3;
  }
  return [ label, ...aliases ].some(t => t.split(/\s+/u).some(w => w.startsWith(q))) ? 4 : 5;
}

function load(): Promise<Pagefind> {
  return pagefind ??= (async() => {
    const url = new URL('pagefind/pagefind.js', BASE).href;
    const module = await import(/* @vite-ignore */ url) as Pagefind;
    await module.options({ excerptLength: 0, ranking: { pageLength: 0 } });
    await module.init();
    return module;
  })();
}

export function preloadSearch(): void {
  load().catch(() => undefined);
}

/**
 * Suggestions for what is typed so far: an exact entity ID jumps directly, anything else goes to the static index.
 */
export async function suggest(query: string, limit = 7): Promise<Suggestion[]> {
  const q = query.trim();
  if (q.length === 0) {
    return [];
  }
  const out: Suggestion[] = [];
  const upper = q.toUpperCase();
  if (ENTITY_ID.test(upper)) {
    out.push({ id: upper, label: `Go to ${upper}`, description: 'Entity ID', direct: true });
  }
  const pf = await load();
  const start = performance.now();
  const { results } = await pf.search(q);
  const data = await Promise.all(results.slice(0, CANDIDATES).map(r => r.data()));
  const ranked = data.map((d, i) => ({ d, i, score: matchScore(q, d.meta) }))
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .slice(0, limit)
    .map(r => r.d);
  for (const d of ranked) {
    if (!out.some(s => s.id === d.meta.id)) {
      out.push({ id: d.meta.id, label: d.meta.title, description: d.meta.description });
    }
  }
  (window.__swr as any).lastSearchMs = performance.now() - start;
  mark(`search:${q}`);
  return out;
}
