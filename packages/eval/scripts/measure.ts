// Measures render time, requests and bytes per page, search and federation, for backends A and B and the live wiki.
// Usage: node scripts/measure.ts <render|search|federation|sizes|all> [--base URL] [--n 100] [--live-n 20] [--live-4g-n 10] [--b-4g-n 30]
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { loadConfig, ntPath, paths, ROOT } from '../../pipeline/src/config.ts';
import { PoliteFetcher } from '../../pipeline/src/http.ts';
import { NS, readNt } from '../../pipeline/src/rdf.ts';
import { seededSample } from '../../pipeline/src/verify.ts';
import type { Profile, SourceKind } from './common.ts';
import { environment, NetLog, RESULTS, sleep, Stop, USER_AGENT, writeCsv } from './common.ts';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: 'string', default: 'http://localhost:4180/' },
    n: { type: 'string', default: '100' },
    'live-n': { type: 'string', default: '20' },
    'live-4g-n': { type: 'string', default: '10' },
    'b-4g-n': { type: 'string', default: '30' },
    'live-delay': { type: 'string', default: '5000' },
    targets: { type: 'string', default: 'a,b,live' },
    profiles: { type: 'string', default: 'none,4g' },
    tag: { type: 'string', default: '' },
    extra: { type: 'string', default: '' },
    ids: { type: 'string', default: '' },
    modes: { type: 'string', default: 'cold,warm,in-app' },
    'skip-live': { type: 'boolean', default: false },
    'fed-linked': { type: 'string', default: '40' },
    'fed-external': { type: 'string', default: '20' },
    'fed-blocked': { type: 'string', default: '20' },
    'fed-list-runs': { type: 'string', default: '5' },
    'query-runs': { type: 'string', default: '5' },
    'query-4g-runs': { type: 'string', default: '3' },
    snapshots: { type: 'string', default: 'memory,ranges' },
  },
});
const config = loadConfig();
const base = opts.base!;
const tag = opts.tag ? `-${opts.tag}` : '';
const wikiOrigin = new URL(config.siteUrl).origin;
const wikidataOrigin = new URL(config.wikidata.sparqlEndpoint).origin;
const appOrigin = new URL(base).origin;

function classify(url: string): SourceKind {
  if (url.startsWith(wikidataOrigin)) {
    return 'wikidata';
  }
  if (url.startsWith(wikiOrigin)) {
    return 'wiki';
  }
  if (url.startsWith(appOrigin)) {
    return url.includes('/data/entity/') ? 'entity-doc' : url.includes('/data/data.hdt') ? 'hdt' : url.includes('/pagefind/') ? 'search' : 'app';
  }
  return 'other';
}

const livePage = (id: string): string => `${config.entityPages?.[id[0]] ?? config.entityPageUrl}${id}`;
const spaPage = (backend: string, id: string): string => `${base}?backend=${backend}${opts.extra ? `&${opts.extra}` : ''}#/entity/${id}`;

async function ensureServer(): Promise<(() => void) | undefined> {
  if (!base.startsWith('http://localhost')) {
    return undefined;
  }
  try {
    await fetch(base);
    return undefined;
  } catch {
    const child = spawn('node', [ resolve(ROOT, 'packages/eval/serve.mjs'), resolve(ROOT, 'packages/app/dist'), new URL(base).port ], { stdio: 'ignore' });
    await sleep(500);
    return () => child.kill();
  }
}

async function newPage(browser: Browser, profile: Profile): Promise<{ context: BrowserContext; page: Page; net: NetLog }> {
  const context = await browser.newContext({ userAgent: USER_AGENT });
  const page = await context.newPage();
  const net = new NetLog(classify);
  await net.attach(page, profile);
  return { context, page, net };
}

/** Waits until no request has been open or started for `quietMs`. */
async function settle(net: NetLog, quietMs = 1000, maxMs = 30_000): Promise<boolean> {
  const start = Date.now();
  let lastCount = -1;
  let quietSince = Date.now();
  while (Date.now() - start < maxMs) {
    const open = [ ...net.entries.values() ].some(e => !e.done);
    if (open || net.entries.size !== lastCount) {
      lastCount = net.entries.size;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) {
      return true;
    }
    await sleep(100);
  }
  return false;
}

interface Row extends Record<string, unknown> {
  target: string;
  profile: Profile;
  cache: string;
  id: string;
}

async function spaLoad(page: Page, net: NetLog, backend: string, id: string, mode: 'full' | 'nav'): Promise<Record<string, unknown>> {
  net.reset();
  let t0 = 0;
  const wallStart = Date.now();
  if (mode === 'full') {
    await page.goto(spaPage(backend, id), { waitUntil: 'commit' });
  } else {
    t0 = await page.evaluate(next => {
      const t = performance.now();
      location.hash = `#/entity/${next}`;
      return t;
    }, id);
  }
  const ready = await page.waitForSelector(`main[data-entity="${id}"]:is([data-ready="true"], [data-ready="error"])`, { timeout: 120_000 });
  const readyWall = Date.now() - wallStart;
  const atReady = net.totals();
  const state = await ready.getAttribute('data-ready');
  const info = await page.evaluate(([ entity, start ]) => {
    const rendered = window.__swr.marks.filter(m => m.name === `entity:rendered:${entity}` && m.at >= (start as number)).at(-1);
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return {
      ready: rendered ? rendered.at - (start as number) : undefined,
      dcl: nav?.domContentLoadedEventEnd,
      statements: document.querySelectorAll('.statement').length,
    };
  }, [ id, t0 ] as const);
  await page.waitForFunction(() => !document.querySelector('[data-wikidata="loading"], [data-links="loading"]'), undefined, { timeout: 90_000 }).catch(() => undefined);
  const settled = await settle(net);
  const after = await page.evaluate(() => ({
    wikidata: document.querySelector('[data-wikidata]')?.getAttribute('data-wikidata') ?? '',
    app: window.__swr.summary(),
  }));
  const totals = net.totals();
  return {
    ok: state === 'true',
    ready_ms: info.ready,
    ready_wall_ms: readyWall,
    dcl_ms: mode === 'full' ? info.dcl : undefined,
    settled_wall_ms: Date.now() - wallStart - (settled ? 1000 : 0),
    settled,
    statements: info.statements,
    wikidata_state: after.wikidata,
    ready_requests: atReady.requests,
    ready_bytes: atReady.bytes,
    ...Object.fromEntries(Object.entries(totals).map(([ k, v ]) => [ `total_${k}`, v ])),
    app_doc_requests: after.app['entity-doc']?.requests ?? 0,
    app_hdt_requests: after.app.hdt?.requests ?? 0,
    app_wikidata_requests: after.app.wikidata?.requests ?? 0,
    app_wikidata_cached: after.app.wikidata?.cached ?? 0,
  };
}

async function liveLoad(page: Page, net: NetLog, id: string): Promise<Record<string, unknown>> {
  net.reset();
  const wallStart = Date.now();
  const response = await page.goto(livePage(id), { waitUntil: 'load', timeout: 120_000 });
  const status = response?.status() ?? 0;
  if ([ 401, 403, 429, 503 ].includes(status)) {
    throw new Stop(`Live wiki answered ${status} for ${id}. Stopping the live measurements.`);
  }
  const info = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    return {
      view: Boolean(document.querySelector('.wikibase-entityview')),
      dcl: nav.domContentLoadedEventEnd,
      load: nav.loadEventEnd,
      statements: document.querySelectorAll('.wikibase-statementview').length,
    };
  });
  if (!info.view) {
    throw new Stop(`Live wiki page for ${id} has no entity view (status ${status}); maybe a bot check. Stopping.`);
  }
  const atReady = net.totals();
  const settled = await settle(net);
  const totals = net.totals();
  return {
    ok: status === 200,
    status,
    ready_ms: info.dcl,
    dcl_ms: info.dcl,
    load_ms: info.load,
    settled_wall_ms: Date.now() - wallStart - (settled ? 1000 : 0),
    settled,
    statements: info.statements,
    ready_requests: atReady.requests,
    ready_bytes: atReady.bytes,
    ...Object.fromEntries(Object.entries(totals).map(([ k, v ]) => [ `total_${k}`, v ])),
  };
}

function entitySample(n: number): string[] {
  if (opts.ids) {
    return opts.ids.split(',');
  }
  const list: { entities: string[] } = JSON.parse(readFileSync(paths.entities, 'utf8'));
  return seededSample(list.entities, n + 1, 42);
}

async function render(browser: Browser): Promise<void> {
  const n = Number(opts.n);
  const [ warmup, ...sample ] = entitySample(n);
  const targets = opts.targets!.split(',');
  const profiles = opts.profiles!.split(',') as Profile[];
  const rows: Row[] = [];
  const save = (): string => writeCsv(`render${tag}.csv`, rows);
  const record = (row: Row): void => {
    rows.push(row);
    console.log(`${row.target} ${row.profile} ${row.cache} ${row.id} ready=${Math.round(Number(row.ready_ms))}ms req=${row.total_requests} bytes=${row.total_bytes}${row.error ? ` ERROR ${row.error}` : ''}`);
  };
  for (const target of targets) {
    let stopped = false;
    for (const profile of profiles) {
      if (stopped) {
        rows.push({ target, profile, cache: 'stopped', id: '', ok: false, error: 'Not run: an earlier profile was stopped' });
        continue;
      }
      const limit = target === 'live' ? Number(profile === 'none' ? opts['live-n'] : opts['live-4g-n']) :
        target === 'b' && profile === '4g' ? Number(opts['b-4g-n']) : sample.length;
      const ids = sample.slice(0, limit);
      const load = (page: Page, net: NetLog, id: string, mode: 'full' | 'nav'): Promise<Record<string, unknown>> =>
        target === 'live' ? liveLoad(page, net, id) : spaLoad(page, net, target, id, mode);
      const pause = (): Promise<void> => target === 'live' ? sleep(Number(opts['live-delay'])) : Promise.resolve();
      const wanted = opts.modes!.split(',');
      try {
        for (const id of wanted.includes('cold') ? ids : []) {
          const { context, page, net } = await newPage(browser, profile);
          try {
            record({ target, profile, cache: 'cold', id, ...await load(page, net, id, 'full') });
          } catch (error: unknown) {
            if (error instanceof Stop) {
              throw error;
            }
            record({ target, profile, cache: 'cold', id, ok: false, error: (error as Error).message.split('\n')[0] });
          } finally {
            await context.close();
          }
          await pause();
        }
        const modes = ([ 'full', 'nav' ] as const).filter(m =>
          wanted.includes(m === 'full' ? 'warm' : 'in-app') && (target !== 'live' || m === 'full'));
        for (const mode of modes) {
          const { context, page, net } = await newPage(browser, profile);
          await load(page, net, warmup, 'full');
          await pause();
          for (const id of ids) {
            if (mode === 'full') {
              await page.goto('about:blank');
            }
            try {
              record({ target, profile, cache: mode === 'full' ? 'warm' : 'in-app', id, ...await load(page, net, id, mode) });
            } catch (error: unknown) {
              if (error instanceof Stop) {
                throw error;
              }
              record({ target, profile, cache: mode === 'full' ? 'warm' : 'in-app', id, ok: false, error: (error as Error).message.split('\n')[0] });
            }
            await pause();
          }
          await context.close();
        }
      } catch (error: unknown) {
        if (!(error instanceof Stop)) {
          throw error;
        }
        console.error(error.message);
        rows.push({ target, profile, cache: 'stopped', id: '', ok: false, error: error.message });
        stopped = true;
      }
      save();
    }
  }
  console.log(`Wrote ${save()}`);
}

interface Terms {
  labels: Map<string, string>;
  linked: Set<string>;
  external: Set<string>;
}

async function readTerms(): Promise<Terms> {
  const labels = new Map<string, string>();
  const linked = new Set<string>();
  const external = new Set<string>();
  const linkPredicate = `${config.rdf.prop}direct/${config.wikidata.link.property}`;
  const ownerOf = (statement: string): string => statement.slice(config.rdf.statement.length).split('-')[0].toUpperCase();
  const valueOwners = new Map<string, string>();
  const externalUnits = new Set<string>();
  for await (const q of readNt(ntPath())) {
    const s = q.subject.value;
    const p = q.predicate.value;
    if (s.startsWith(config.rdf.statement)) {
      if (p.includes('/prop/statement/value/') || p.includes('/prop/qualifier/value/')) {
        valueOwners.set(q.object.value, ownerOf(s));
      } else if (q.object.termType === 'NamedNode' && q.object.value.startsWith(config.wikidata.entityBase)) {
        external.add(ownerOf(s));
      }
    } else if (p === `${NS.wikibase}quantityUnit` && q.object.value.startsWith(config.wikidata.entityBase) &&
      q.object.value !== config.rdf.unitless) {
      externalUnits.add(s);
    } else if (s.startsWith(config.rdf.entity)) {
      const id = s.slice(config.rdf.entity.length);
      if (p === `${NS.rdfs}label` && (q.object as { language?: string }).language === 'en') {
        labels.set(id, q.object.value);
      } else if (p === linkPredicate) {
        linked.add(id);
      }
    }
  }
  for (const node of externalUnits) {
    const owner = valueOwners.get(node);
    if (owner) {
      external.add(owner);
    }
  }
  return { labels, linked, external };
}

async function search(browser: Browser, terms: Terms): Promise<void> {
  const n = Number(opts.n);
  const list: { entities: string[] } = JSON.parse(readFileSync(paths.entities, 'utf8'));
  const sample = seededSample(list.entities.filter(id => terms.labels.has(id)), n, 43);
  const counts = new Map<string, number>();
  for (const label of terms.labels.values()) {
    counts.set(label.toLowerCase(), (counts.get(label.toLowerCase()) ?? 0) + 1);
  }
  const keystrokes: Record<string, unknown>[] = [];
  const queries: Record<string, unknown>[] = [];
  const typeLabel = (page: Page, label: string): Promise<{ times: number[]; ids: string[] }> => page.evaluate(async text => {
    const input = document.querySelector<HTMLInputElement>('.search input')!;
    const root = document.querySelector<HTMLElement>('.search')!;
    const times: number[] = [];
    for (let i = 1; i <= text.length; i++) {
      const value = text.slice(0, i);
      // Whitespace-only input is not searched, and retyping the completed query changes no state.
      if (!value.trim() || root.dataset.done === value) {
        times.push(Number.NaN);
        continue;
      }
      const t0 = performance.now();
      await new Promise<void>((res, rej) => {
        const done = (): boolean => root.dataset.done === value;
        const observer = new MutationObserver(() => {
          if (done()) {
            observer.disconnect();
            res();
          }
        });
        observer.observe(root, { attributes: true, attributeFilter: [ 'data-done' ] });
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(() => {
          observer.disconnect();
          rej(new Error(`timeout for "${value}"`));
        }, 15_000);
      });
      times.push(performance.now() - t0);
    }
    const ids = [ ...document.querySelectorAll<HTMLElement>('.suggestions li[data-id]') ].map(li => li.dataset.id!);
    return { times, ids };
  }, label);

  // Cold first queries: a fresh browser per label measures what a first visitor downloads for search.
  for (const id of sample.slice(0, 10)) {
    const { context, page, net } = await newPage(browser, 'none');
    await page.goto(`${base}#/`);
    await page.waitForSelector('.search input');
    await settle(net, 500);
    net.reset();
    const label = terms.labels.get(id)!;
    const first = await typeLabel(page, label.slice(0, 1));
    const firstTotals = net.totals();
    const rest = await typeLabel(page, label);
    const totals = net.totals();
    queries.push({
      mode: 'cold-first', id, label, first_ms: first.times[0], first_requests: firstTotals.requests, first_bytes: firstTotals.bytes,
      label_requests: totals.requests, label_bytes: totals.bytes, label_keystroke_max_ms: Math.max(...rest.times.filter(Number.isFinite)),
    });
    console.log(`cold ${id} first=${Math.round(first.times[0])}ms ${firstTotals.bytes}B, whole label ${totals.bytes}B`);
    await context.close();
  }

  // Warm session: one page, every label typed one character at a time, waiting for each result.
  const { context, page, net } = await newPage(browser, 'none');
  await page.goto(`${base}#/`);
  await page.waitForSelector('.search input');
  await typeLabel(page, 'wikibase');
  for (const id of sample) {
    const label = terms.labels.get(id)!;
    net.reset();
    const { times, ids } = await typeLabel(page, label);
    times.forEach((ms, i) => Number.isFinite(ms) && keystrokes.push({ id, length: i + 1, ms }));
    const rank = ids.indexOf(id);
    const totals = net.totals();
    queries.push({
      mode: 'warm', id, label, same_label_entities: counts.get(label.toLowerCase()), rank: rank === -1 ? '' : rank + 1,
      top1: rank === 0, top5: rank >= 0 && rank < 5, keystrokes: times.length, label_requests: totals.requests, label_bytes: totals.bytes,
      last_ms: times.at(-1),
    });
  }
  await context.close();

  // The live wiki's search API for the same exact labels, sequential and paced like the snapshot fetch.
  const fetcher = new PoliteFetcher(config);
  try {
    for (const id of opts['skip-live'] ? [] : sample) {
      const label = terms.labels.get(id)!;
      const url = `${config.apiUrl}?${new URLSearchParams({
        action: 'wbsearchentities', search: label, language: 'en', uselang: 'en', type: id.startsWith('P') ? 'property' : 'item',
        limit: '7', format: 'json', formatversion: '2',
      })}`;
      const start = performance.now();
      const { status, body } = await fetcher.get(url, 'application/json');
      const ms = performance.now() - start;
      const ids = status === 200 ? (JSON.parse(body).search ?? []).map((r: { id: string }) => r.id) : [];
      const rank = ids.indexOf(id);
      queries.push({ mode: 'live-api', id, label, status, ms, bytes: body.length, rank: rank === -1 ? '' : rank + 1, top1: rank === 0, top5: rank >= 0 && rank < 5 });
    }
  } catch (error: unknown) {
    queries.push({ mode: 'live-api', id: '', error: (error as Error).message });
    console.error((error as Error).message);
  }
  writeCsv(`search-keystrokes${tag}.csv`, keystrokes);
  console.log(`Wrote ${writeCsv(`search-queries${tag}.csv`, queries)}`);
}

async function federation(browser: Browser, terms: Terms): Promise<void> {
  const rows: Record<string, unknown>[] = [];
  const linked = seededSample([ ...terms.linked ].sort(), Number(opts['fed-linked']), 44);
  const external = seededSample([ ...terms.external ].filter(id => !terms.linked.has(id)).sort(), Number(opts['fed-external']), 45);
  const run = async(kind: string, id: string, blocked: boolean): Promise<void> => {
    const { context, page, net } = await newPage(browser, 'none');
    if (blocked) {
      await page.route(/query\.wikidata\.org/u, route => route.abort('connectionrefused'));
    }
    try {
      const result = await spaLoad(page, net, 'a', id, 'full');
      const { marks, queries } = await page.evaluate(() => ({
        marks: window.__swr.marks,
        queries: (window.__swr as unknown as { queries: { name: string; ms: number; rows: number; error?: string }[] }).queries,
      }));
      const at = (name: string): number | undefined => marks.find(m => m.name === name)?.at;
      const query = (name: string): Record<string, unknown> => {
        const run = queries.find(q => q.name === name);
        return { [`${name}_ms`]: run?.ms, [`${name}_rows`]: run?.rows, [`${name}_error`]: run?.error };
      };
      rows.push({
        kind, id, blocked, ...result,
        panel_ms: at('wikidata:panel'), panel_error_ms: at('wikidata:error'),
        labels_ms: at('wikidata:labels'), labels_error_ms: at('wikidata:labels-error'),
        ...query('wikidata-panel'), ...query('wikidata-description'), ...query('wikidata-labels'),
      });
      console.log(`${kind} ${id} blocked=${blocked} ready=${Math.round(Number(result.ready_ms))} wikidata=${result.wikidata_state} panel=${Math.round(at('wikidata:panel') ?? -1)} labels=${Math.round(at('wikidata:labels') ?? -1)} wd_req=${result.total_wikidata_requests ?? 0}`);
    } catch (error: unknown) {
      rows.push({ kind, id, blocked, ok: false, error: (error as Error).message.split('\n')[0] });
    } finally {
      await context.close();
    }
  };
  for (const id of linked) {
    await run('F2-panel', id, false);
  }
  for (const id of external) {
    await run('F1-labels', id, false);
  }
  for (const id of linked.slice(0, Number(opts['fed-blocked']))) {
    await run('F2-panel', id, true);
  }
  for (const list of (config as unknown as { lists: { id: string }[] }).lists) {
    for (let i = 0; i < Number(opts['fed-list-runs']); i++) {
      const { context, page, net } = await newPage(browser, 'none');
      const wallStart = Date.now();
      try {
        await page.goto(`${base}#/list/${list.id}`);
        const main = await page.waitForSelector('main.list:is([data-ready="true"], [data-ready="error"])', { timeout: 180_000 });
        const state = await main.getAttribute('data-ready');
        const info = await page.evaluate(() => ({
          rows: document.querySelectorAll('main.list tbody tr').length,
          ready: window.__swr.marks.find(m => m.name === 'list:ready' || m.name === 'list:error')?.at,
          app: window.__swr.summary(),
        }));
        const totals = net.totals();
        rows.push({
          kind: 'F3-list', id: list.id, run: i + 1, ok: state === 'true', ready_ms: info.ready, ready_wall_ms: Date.now() - wallStart, rows: info.rows,
          ...Object.fromEntries(Object.entries(totals).map(([ k, v ]) => [ `total_${k}`, v ])),
          app_hdt_requests: info.app.hdt?.requests ?? 0, app_wikidata_requests: info.app.wikidata?.requests ?? 0,
        });
        console.log(`F3 ${list.id} #${i + 1} ${state} ${Math.round(info.ready ?? -1)}ms rows=${info.rows} wd=${totals.wikidata_requests ?? 0} hdt=${totals.hdt_requests ?? 0}`);
      } catch (error: unknown) {
        rows.push({ kind: 'F3-list', id: list.id, run: i + 1, ok: false, error: (error as Error).message.split('\n')[0] });
      } finally {
        await context.close();
      }
    }
  }
  console.log(`Wrote ${writeCsv(`federation${tag}.csv`, rows)}`);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(resolve(dir, d.name)) : [ resolve(dir, d.name) ]);
}

function sizes(): void {
  const dist = resolve(ROOT, 'packages/app/dist');
  const files = walk(dist);
  const size = (f: string): number => statSync(f).size;
  const group = (test: (rel: string) => boolean): { files: number; bytes: number } => {
    const matched = files.filter(f => test(f.slice(dist.length + 1)));
    return { files: matched.length, bytes: matched.reduce((s, f) => s + size(f), 0) };
  };
  const assets = files.filter(f => f.includes('/assets/') && /\.(js|css)$/u.test(f)).map(f => ({
    file: f.slice(dist.length + 1), bytes: size(f), gzip: gzipSync(readFileSync(f), { level: 9 }).length,
  })).sort((a, b) => b.bytes - a.bytes);
  const largest = files.map(f => ({ file: f.slice(dist.length + 1), bytes: size(f) })).sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  const manifest = JSON.parse(readFileSync(resolve(dist, 'data/manifest.json'), 'utf8'));
  const out = {
    measuredAt: new Date().toISOString(),
    site: { files: files.length, bytes: files.reduce((s, f) => s + size(f), 0) },
    entityDocs: group(r => r.startsWith('data/entity/')),
    hdt: group(r => r === 'data/data.hdt'),
    hdtIndex: group(r => r.startsWith('data/data.hdt.index')),
    search: group(r => r.startsWith('pagefind/')),
    app: group(r => !r.startsWith('data/') && !r.startsWith('pagefind/')),
    snapshot: {
      ntGz: existsSync(paths.ntGz) ? size(paths.ntGz) : undefined,
      nt: existsSync(paths.nt) ? size(paths.nt) : undefined,
    },
    largest,
    assets,
    build: manifest.build,
    githubPagesLimits: { siteBytes: 1e9, note: 'Published sites may be no larger than 1 GB; files over 100 MB are refused by git pushes.' },
  };
  writeFileSync(resolve(RESULTS, 'sizes.json'), `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}

/**
 * The query page's examples over the snapshot alone, with the snapshot in memory and through range requests.
 * Each run opens a fresh context. Its first query is a cheap ASK, so that loading the page, the engine and
 * the snapshot is measured apart from the examples. Wikidata is blocked, since no example here needs it.
 */
async function queries(browser: Browser): Promise<void> {
  const rows: Record<string, unknown>[] = [];
  const first = 'ASK { ?s ?p ?o }';
  for (const profile of opts.profiles!.split(',') as Profile[]) {
    for (const snapshot of opts.snapshots!.split(',')) {
      const runs = Number(profile === '4g' ? opts['query-4g-runs'] : opts['query-runs']);
      for (let run = 1; run <= runs; run++) {
        const { context, page, net } = await newPage(browser, profile);
        try {
          await page.route(/query\.wikidata\.org/u, route => route.abort('connectionrefused'));
          await page.goto(`${base}${snapshot === 'ranges' ? '?snapshot=ranges' : ''}#/query`);
          await page.waitForSelector('main.query select', { timeout: 120_000 });
          const examples = await page.$$eval('main.query select option', options => options
            .filter(o => o.getAttribute('value') && !/federated/u.test(o.textContent ?? ''))
            .map(o => o.getAttribute('value')!));
          for (const [ order, id ] of [ 'first-ask', ...examples ].entries()) {
            net.reset();
            if (id === 'first-ask') {
              await page.locator('main.query textarea').fill(first);
            } else {
              await page.locator('main.query select').selectOption(id);
            }
            await page.getByRole('button', { name: 'Run' }).click();
            const main = page.locator('main.query');
            await main.and(page.locator('[data-state="ready"], [data-state="error"]')).waitFor({ timeout: 300_000 });
            await settle(net, 300, 10_000);
            const totals = net.totals();
            const row = {
              profile, snapshot, run, order, query: id,
              state: await main.getAttribute('data-state'),
              rows: await main.getAttribute('data-rows'),
              ms: await main.getAttribute('data-ms'),
              requests: totals.requests, bytes: totals.bytes,
              hdt_requests: totals.hdt_requests ?? 0, hdt_bytes: totals.hdt_bytes ?? 0,
              app_requests: totals.app_requests ?? 0, app_bytes: totals.app_bytes ?? 0,
              wikidata_requests: totals.wikidata_requests ?? 0,
            };
            rows.push(row);
            console.log(`${profile} ${snapshot} #${run} ${id} ${row.state} rows=${row.rows} ${row.ms}ms req=${row.requests} bytes=${row.bytes}`);
          }
        } finally {
          await context.close();
        }
        writeCsv(`queries${tag}.csv`, rows);
      }
    }
  }
}

const command = positionals[0] ?? 'all';
const stopServer = await ensureServer();
const browser = await chromium.launch();
writeFileSync(resolve(RESULTS, `environment-${command}${tag}.json`), `${JSON.stringify(environment({
  base, chromium: browser.version(), userAgent: USER_AGENT, command, options: opts,
}), null, 2)}\n`);
try {
  const terms = command === 'search' || command === 'federation' || command === 'all' ? await readTerms() : undefined;
  if (command === 'render' || command === 'all') {
    await render(browser);
  }
  if (command === 'search' || command === 'all') {
    await search(browser, terms!);
  }
  if (command === 'federation' || command === 'all') {
    await federation(browser, terms!);
  }
  if (command === 'sizes' || command === 'all') {
    sizes();
  }
  if (command === 'queries') {
    await queries(browser);
  }
} finally {
  await browser.close();
  stopServer?.();
}
