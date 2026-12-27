import { config } from './config.ts';
import { unboundedQuery } from './guard.ts';

export type SourceName = 'entity-doc' | 'hdt' | 'wikidata' | 'search' | 'orcid' | 'other';

export interface RequestEntry {
  source: SourceName;
  url: string;
  method: string;
  status: number;
  bytes: number;
  ms: number;
  start: number;
  cached: boolean;
  skipped?: boolean;
  range?: string;
}

export interface Mark {
  name: string;
  at: number;
}

/** Request log and timing marks, read by the evaluation scripts through window.__swr. */
export const log = {
  requests: [] as RequestEntry[],
  marks: [] as Mark[],
  errors: [] as string[],
};

declare global {
  interface Window {
    __swr: typeof log & { summary: () => Record<string, { requests: number; bytes: number; cached: number }> };
  }
}

window.__swr = Object.assign(log, {
  summary(): Record<string, { requests: number; bytes: number; cached: number }> {
    const out: Record<string, { requests: number; bytes: number; cached: number }> = {};
    for (const r of log.requests) {
      out[r.source] ??= { requests: 0, bytes: 0, cached: 0 };
      if (r.cached || r.skipped) {
        out[r.source].cached += r.cached ? 1 : 0;
      } else {
        out[r.source].requests++;
        out[r.source].bytes += r.bytes;
      }
    }
    return out;
  },
});

const listeners = new Set<() => void>();
export const onLog = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const notify = (): void => listeners.forEach(fn => fn());

export function mark(name: string): void {
  log.marks.push({ name, at: performance.now() });
  notify();
}

export const wikidataEndpoints: string[] = [ config.wikidata.sparqlEndpoint, ...Object.values(config.wikidata.graphEndpoints) ];
const wikidataOrigins = new Set(wikidataEndpoints.map(endpoint => new URL(endpoint).origin));

export function sourceOf(url: string): SourceName {
  if (wikidataOrigins.has(new URL(url, location.href).origin)) {
    return 'wikidata';
  }
  if (url.startsWith('https://pub.orcid.org/')) {
    return 'orcid';
  }
  if (url.includes('/data/entity/')) {
    return 'entity-doc';
  }
  if (url.includes('/data/data.hdt')) {
    return 'hdt';
  }
  if (url.includes('/pagefind/')) {
    return 'search';
  }
  return 'other';
}

const memo = new Map<string, Promise<{ body: ArrayBuffer; status: number; headers: [string, string][] }>>();

/** The most a single Wikidata answer may be; larger answers mean an unselective query and are cut off. */
const MAX_WIKIDATA_BYTES = 10 * 1024 * 1024;

async function sparqlQueryOf(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const fromUrl = url.searchParams.get('query');
  if (fromUrl) {
    return fromUrl;
  }
  const body = init?.body ?? (input instanceof Request ? await input.clone().text() : '');
  const text = typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : '';
  return new URLSearchParams(text).get('query') ?? text;
}

async function readCapped(res: Response, max: number, url: string): Promise<ArrayBuffer> {
  if (!res.body) {
    return res.arrayBuffer();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(`Answer from ${url} exceeded ${max} bytes and was cut off`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}
const SESSION_PREFIX = 'swr:wd:';

async function requestKey(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const url = input instanceof Request ? input.url : String(input);
  const body = init?.body ?? (input instanceof Request && input.method === 'POST' ? await input.clone().text() : '');
  return `${init?.method ?? (input instanceof Request ? input.method : 'GET')} ${url} ${typeof body === 'string' ? body : String(body)}`;
}

/**
 * fetch with logging per source. With cache, immutable snapshot files and Wikidata answers are cached for the
 * session, so that the several queries of one page share a single download.
 */
export const makeLoggedFetch = (options: { cache: boolean }): typeof fetch => async(input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const source = sourceOf(url);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const range = headers.get('range') ?? undefined;
  const cacheable = options.cache && !range && (source === 'entity-doc' || source === 'wikidata');
  const key = cacheable ? await requestKey(input, init) : '';
  const start = performance.now();
  // Comunica dereferences a SPARQL endpoint for its service description whenever there is more than one source.
  // For Wikidata that is a 19.6 MB document the app does not use, since the source type is forced and COUNTs are off.
  if (source === 'wikidata' && wikidataEndpoints.includes(url) && (init?.method ?? 'GET') === 'GET') {
    log.requests.push({ source, url, method: 'GET', status: 200, bytes: 0, ms: 0, start, cached: false, skipped: true });
    return new Response('', { status: 200, headers: { 'content-type': 'text/turtle' } });
  }
  if (cacheable && !memo.has(key) && source === 'wikidata') {
    const stored = sessionStorage.getItem(SESSION_PREFIX + key);
    if (stored) {
      const parsed = JSON.parse(stored);
      memo.set(key, Promise.resolve({
        body: new TextEncoder().encode(parsed.body).buffer,
        status: parsed.status,
        headers: parsed.headers,
      }));
    }
  }
  if (source === 'wikidata' && unboundedQuery(await sparqlQueryOf(input, init))) {
    const message = `Refused an unbound query to ${url}`;
    log.requests.push({ source, url, method: init?.method ?? 'GET', status: 0, bytes: 0, ms: 0, start, cached: false, skipped: true });
    log.errors.push(`${source}: ${message}`);
    throw new Error(message);
  }
  if (cacheable && memo.has(key)) {
    const hit = await memo.get(key)!;
    log.requests.push({ source, url, method: init?.method ?? 'GET', status: hit.status, bytes: 0, ms: 0, start, cached: true });
    return new Response(hit.body.slice(0), { status: hit.status, headers: hit.headers });
  }
  const pending = (async() => {
    const res = await fetch(input, init);
    const body = source === 'wikidata' ? await readCapped(res, MAX_WIKIDATA_BYTES, url) : await res.arrayBuffer();
    const entry: RequestEntry = {
      source,
      url,
      method: init?.method ?? 'GET',
      status: res.status,
      bytes: body.byteLength,
      ms: performance.now() - start,
      start,
      cached: false,
      range,
    };
    log.requests.push(entry);
    notify();
    return { body, status: res.status, headers: [ ...res.headers.entries() ] };
  })();
  if (cacheable) {
    memo.set(key, pending);
  }
  let result: Awaited<typeof pending>;
  try {
    result = await pending;
  } catch (error: unknown) {
    memo.delete(key);
    log.errors.push(`${source}: ${(error as Error).message}`);
    throw error;
  }
  if (cacheable && result.status >= 400) {
    memo.delete(key);
  } else if (cacheable && source === 'wikidata') {
    try {
      sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify({
        body: new TextDecoder().decode(result.body),
        status: result.status,
        headers: result.headers,
      }));
    } catch {
      // Storage full: the in-memory cache still applies.
    }
  }
  return new Response(result.body.slice(0), { status: result.status, headers: result.headers });
};

export const loggedFetch = makeLoggedFetch({ cache: true });

/** The most requests to Wikidata that one query may send, so that a query that turns out unselective stops early. */
export const WIKIDATA_BUDGET = 60;

export function budgetedFetch(base: typeof fetch = loggedFetch): typeof fetch {
  let used = 0;
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (sourceOf(url) === 'wikidata' && ++used > WIKIDATA_BUDGET) {
      return Promise.reject(new Error(`Stopped: the query needed more than ${WIKIDATA_BUDGET} requests to Wikidata`));
    }
    return base(input, init);
  };
}
