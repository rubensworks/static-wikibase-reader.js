// Summarizes the raw CSVs of measure.ts into Markdown tables, written to results/summary.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { quantile, readCsv, RESULTS } from './common.ts';

const tag = process.argv[2] ? `-${process.argv[2]}` : '';
const out: string[] = [];
const num = (v: string | undefined): number => v === undefined || v === '' ? Number.NaN : Number(v);
const fmt = (v: number, digits = 0): string => Number.isFinite(v) ? v.toFixed(digits) : 'n/a';
const kb = (v: number): string => Number.isFinite(v) ? (v / 1024).toFixed(v < 10_240 ? 1 : 0) : 'n/a';
const pct = (a: number, b: number): string => b === 0 ? 'n/a' : `${(100 * a / b).toFixed(0)}%`;
const table = (header: string[], rows: string[][]): void => {
  out.push(`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...rows.map(r => `| ${r.join(' | ')} |`), '');
};
const load = (name: string): Record<string, string>[] | undefined => {
  const file = resolve(RESULTS, `${name}${tag}.csv`);
  return existsSync(file) ? readCsv(file) : undefined;
};
const groupBy = <T>(rows: T[], key: (r: T) => string): Map<string, T[]> => {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    map.set(key(r), [ ...(map.get(key(r)) ?? []), r ]);
  }
  return map;
};

const render = load('render');
if (render) {
  out.push('## Render time, requests and bytes per entity page', '');
  out.push('Ready is the time from navigation start until all statements are in the DOM: the app\'s `entity:rendered` mark for backends A and B, DOMContentLoaded for the server-rendered live wiki. Requests and bytes count network transfers until the page is quiet (no request for 1 s), cache hits excluded.', '');
  const rows: string[][] = [];
  const targetName: Record<string, string> = { a: 'A: entity documents', b: 'B: HDT', live: 'Live wiki' };
  for (const [ key, group ] of groupBy(render.filter(r => r.cache !== 'stopped'), r => `${r.target}|${r.profile}|${r.cache}`)) {
    const [ target, profile, cache ] = key.split('|');
    const ok = group.filter(r => r.ok === 'true');
    const ready = ok.map(r => num(r.ready_ms)).filter(Number.isFinite);
    const local = (r: Record<string, string>): number => target === 'live' ? num(r.total_bytes) :
      (num(r['total_entity-doc_bytes']) || 0) + (num(r.total_hdt_bytes) || 0);
    rows.push([
      targetName[target] ?? target, profile === 'none' ? 'unthrottled' : profile, cache, `${ok.length}/${group.length}`,
      fmt(quantile(ready, 0.5)), fmt(quantile(ready, 0.95)),
      fmt(quantile(ok.map(r => num(r.total_requests)), 0.5)), kb(quantile(ok.map(r => num(r.total_bytes)), 0.5)),
      kb(quantile(ok.map(r => num(r.total_bytes)), 0.95)),
      target === 'live' ? '' : kb(quantile(ok.map(local), 0.5)),
      fmt(quantile(ok.map(r => num(r.total_wikidata_requests) || 0), 0.5)),
    ]);
  }
  table([ 'Target', 'Network', 'Cache', 'OK', 'Ready p50 ms', 'Ready p95 ms', 'Requests p50', 'KB p50', 'KB p95', 'Snapshot KB p50', 'Wikidata req p50' ], rows);
  const live = render.filter(r => r.target === 'live' && r.ok === 'true');
  if (live.length > 0) {
    const liveRows: string[][] = [];
    for (const [ key, group ] of groupBy(live, r => `${r.profile}|${r.cache}`)) {
      const [ profile, cache ] = key.split('|');
      liveRows.push([ profile === 'none' ? 'unthrottled' : profile, cache, String(group.length),
        fmt(quantile(group.map(r => num(r.dcl_ms)), 0.5)), fmt(quantile(group.map(r => num(r.load_ms)), 0.5)),
        fmt(quantile(group.map(r => num(r.load_ms)), 0.95)) ]);
    }
    out.push('Live wiki, DOMContentLoaded and load event:', '');
    table([ 'Network', 'Cache', 'n', 'DCL p50 ms', 'Load p50 ms', 'Load p95 ms' ], liveRows);
  }
  const stopped = render.filter(r => r.cache === 'stopped' || r.error);
  if (stopped.length > 0) {
    out.push('Errors and stops:', '', ...stopped.map(r => `- ${r.target} ${r.profile} ${r.cache} ${r.id}: ${r.error}`), '');
  }
}

const queries = load('search-queries');
const keystrokes = load('search-keystrokes');
if (queries && keystrokes) {
  out.push('## Search', '');
  const warm = queries.filter(r => r.mode === 'warm');
  const liveApi = queries.filter(r => r.mode === 'live-api' && r.status === '200');
  const cold = queries.filter(r => r.mode === 'cold-first');
  const ks = keystrokes.map(r => num(r.ms));
  table([ 'Measure', 'Value' ], [
    [ 'Keystrokes measured (warm session)', String(ks.length) ],
    [ 'Per keystroke p50 / p95 / max ms', `${fmt(quantile(ks, 0.5))} / ${fmt(quantile(ks, 0.95))} / ${fmt(Math.max(...ks))}` ],
    [ 'First query, fresh browser: p50 / max ms', `${fmt(quantile(cold.map(r => num(r.first_ms)), 0.5))} / ${fmt(Math.max(...cold.map(r => num(r.first_ms))))}` ],
    [ 'First query, fresh browser: p50 / max KB', `${kb(quantile(cold.map(r => num(r.first_bytes)), 0.5))} / ${kb(Math.max(...cold.map(r => num(r.first_bytes))))}` ],
    [ 'Whole first label typed, fresh browser: max KB', kb(Math.max(...cold.map(r => num(r.label_bytes)))) ],
    [ 'Exact label, right entity first (static index)', `${warm.filter(r => r.top1 === 'true').length}/${warm.length}` ],
    [ 'Exact label, right entity in top 5 (static index)', `${warm.filter(r => r.top5 === 'true').length}/${warm.length}` ],
    [ 'Exact label, right entity first (live wbsearchentities)', `${liveApi.filter(r => r.top1 === 'true').length}/${liveApi.length}` ],
    [ 'Exact label, right entity in top 5 (live wbsearchentities)', `${liveApi.filter(r => r.top5 === 'true').length}/${liveApi.length}` ],
    [ 'Live wbsearchentities, full label, p50 / p95 ms', `${fmt(quantile(liveApi.map(r => num(r.ms)), 0.5))} / ${fmt(quantile(liveApi.map(r => num(r.ms)), 0.95))}` ],
  ]);
  const misses = warm.filter(r => r.top5 !== 'true');
  if (misses.length > 0) {
    out.push('Static index misses (not in top 5):', '', ...misses.map(r => `- ${r.id} "${r.label}" (${r.same_label_entities} entities share this label, rank ${r.rank || 'none'})`), '');
  }
}

const federation = load('federation');
if (federation) {
  out.push('## Federation', '');
  const rows: string[][] = [];
  for (const [ key, group ] of groupBy(federation, r => `${r.kind}|${r.blocked ?? ''}|${r.kind === 'F3-list' ? r.id : ''}`)) {
    const [ kind, blocked, id ] = key.split('|');
    const time = (r: Record<string, string>): number => kind === 'F2-panel' ? num(r.panel_ms || r.panel_error_ms) :
      kind === 'F1-labels' ? num(r.labels_ms || r.labels_error_ms) : num(r.ready_ms);
    const failed = group.filter(r => r.ok === 'false' || r.wikidata_state === 'error' || r.labels_error_ms || r.error);
    rows.push([
      `${kind}${id ? ` ${id}` : ''}`, blocked === 'true' ? 'unreachable' : 'reachable', String(group.length),
      pct(failed.length, group.length),
      fmt(quantile(group.map(r => num(r.ready_ms)), 0.5)),
      fmt(quantile(group.map(time).filter(Number.isFinite), 0.5)), fmt(quantile(group.map(time).filter(Number.isFinite), 0.95)),
      fmt(quantile(group.map(r => num(r.total_wikidata_requests) || 0), 0.5)), fmt(Math.max(...group.map(r => num(r.total_wikidata_requests) || 0))),
      kb(quantile(group.map(r => num(r.total_wikidata_bytes) || 0), 0.5)),
      kind === 'F3-list' ? fmt(quantile(group.map(r => num(r.rows)), 0.5)) : '',
    ]);
  }
  table([ 'Query', 'Wikidata', 'Runs', 'Failed', 'Page ready p50 ms', 'Federated part p50 ms', 'p95 ms', 'WDQS req p50', 'max', 'WDQS KB p50', 'Rows p50' ], rows);
  const panels = federation.filter(r => r.kind === 'F2-panel' && r.blocked === 'false' && r.wikidata_state === 'ready');
  const perQuery = [ 'wikidata-panel', 'wikidata-description', 'wikidata-labels' ].map(name => {
    const ms = panels.map(r => num(r[`${name}_ms`])).filter(Number.isFinite);
    return [ name, String(ms.length), fmt(quantile(ms, 0.5)), fmt(quantile(ms, 0.95)),
      String(panels.filter(r => r[`${name}_error`]).length) ];
  });
  out.push('Per query, in panels that loaded (F1 is the labels query of panel values):', '');
  table([ 'Query', 'Runs', 'p50 ms', 'p95 ms', 'Errors' ], perQuery);
}

const sizesFile = resolve(RESULTS, 'sizes.json');
if (existsSync(sizesFile)) {
  const s = JSON.parse(readFileSync(sizesFile, 'utf8'));
  out.push('## Sizes', '');
  const mb = (b: number): string => (b / 1024 / 1024).toFixed(2);
  table([ 'Part', 'Files', 'MB' ], [
    [ 'Whole site', String(s.site.files), mb(s.site.bytes) ],
    [ 'Entity documents (backend A)', String(s.entityDocs.files), mb(s.entityDocs.bytes) ],
    [ 'HDT file (backend B)', String(s.hdt.files), mb(s.hdt.bytes) ],
    [ 'HDT index', String(s.hdtIndex.files), mb(s.hdtIndex.bytes) ],
    [ 'Search index', String(s.search.files), mb(s.search.bytes) ],
    [ 'App (HTML, JS, CSS)', String(s.app.files), mb(s.app.bytes) ],
  ]);
  table([ 'Script', 'KB', 'KB gzip' ], s.assets.map((a: { file: string; bytes: number; gzip: number }) => [ a.file, kb(a.bytes), kb(a.gzip) ]));
}

writeFileSync(resolve(RESULTS, `summary${tag}.md`), `${out.join('\n')}\n`);
console.log(out.join('\n'));
