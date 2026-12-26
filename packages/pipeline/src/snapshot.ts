import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { InstanceConfig } from './config.ts';
import { paths } from './config.ts';
import { FetchStop, PoliteFetcher } from './http.ts';

export interface EntityList {
  enumeratedAt: string;
  namespaces: Record<string, number>;
  entities: string[];
  redirects: Record<string, string>;
}

export interface SnapshotState {
  startedAt: string;
  finishedAt?: string;
  missing: string[];
  requests: number;
  bytes: number;
  rateLimited?: number;
  delayLog?: { at: string; delayMs: number }[];
}

async function api(fetcher: PoliteFetcher, config: InstanceConfig, params: Record<string, string>): Promise<any> {
  const url = `${config.apiUrl}?${new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params })}`;
  const { status, body } = await fetcher.get(url, 'application/json');
  if (status !== 200) {
    throw new FetchStop(`API answered ${status} for ${url}`);
  }
  const json = JSON.parse(body);
  if (json.error) {
    throw new FetchStop(`API error ${json.error.code}: ${json.error.info}`);
  }
  return json;
}

/**
 * Lists all entity IDs through list=allpages, in the namespaces whose content model is a Wikibase entity type.
 */
export async function enumerate(config: InstanceConfig, fetcher: PoliteFetcher): Promise<EntityList> {
  const site = await api(fetcher, config, { action: 'query', meta: 'siteinfo', siprop: 'namespaces' });
  const namespaces: Record<string, number> = {};
  for (const ns of Object.values<any>(site.query.namespaces)) {
    if (ns.defaultcontentmodel === 'wikibase-item' || ns.defaultcontentmodel === 'wikibase-property') {
      namespaces[ns.defaultcontentmodel] = ns.id;
    }
  }
  const entities: string[] = [];
  const redirectTitles: string[] = [];
  for (const ns of Object.values(namespaces)) {
    for (const filter of [ 'nonredirects', 'redirects' ]) {
      let cont: Record<string, string> = {};
      do {
        const res = await api(fetcher, config, {
          action: 'query',
          list: 'allpages',
          apnamespace: String(ns),
          apfilterredir: filter,
          aplimit: 'max',
          ...cont,
        });
        for (const page of res.query.allpages) {
          (filter === 'redirects' ? redirectTitles : entities).push(page.title);
        }
        cont = res.continue ?? {};
      } while (Object.keys(cont).length > 0);
    }
  }
  const redirects: Record<string, string> = {};
  for (let i = 0; i < redirectTitles.length; i += 50) {
    const res = await api(fetcher, config, {
      action: 'query',
      titles: redirectTitles.slice(i, i + 50).join('|'),
      redirects: '1',
    });
    for (const r of res.query.redirects ?? []) {
      redirects[titleToId(r.from)] = titleToId(r.to);
    }
  }
  return {
    enumeratedAt: new Date().toISOString(),
    namespaces,
    entities: entities.map(titleToId).sort(compareIds),
    redirects,
  };
}

function titleToId(title: string): string {
  return title.includes(':') ? title.slice(title.indexOf(':') + 1) : title;
}

export function compareIds(a: string, b: string): number {
  return a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a.localeCompare(b);
}

export function rawFile(id: string): string {
  return resolve(paths.raw, `${id}.ttl`);
}

/**
 * Fetches Special:EntityData/<id>.ttl?flavor=dump for every entity, one at a time, skipping files already on disk.
 */
export async function snapshot(config: InstanceConfig, options: { refreshList?: boolean; limit?: number }): Promise<void> {
  mkdirSync(paths.raw, { recursive: true });
  const fetcher = new PoliteFetcher(config);
  let list: EntityList;
  if (!options.refreshList && existsSync(paths.entities)) {
    list = JSON.parse(readFileSync(paths.entities, 'utf8'));
  } else {
    console.error('Enumerating entities');
    list = await enumerate(config, fetcher);
    writeFileSync(paths.entities, `${JSON.stringify(list, null, 1)}\n`);
  }
  const state: SnapshotState = existsSync(paths.state) ?
    JSON.parse(readFileSync(paths.state, 'utf8')) :
    { startedAt: new Date().toISOString(), missing: [], requests: 0, bytes: 0 };
  const todo = list.entities.filter(id => !existsSync(rawFile(id)) && !state.missing.includes(id));
  const total = options.limit ? Math.min(options.limit, todo.length) : todo.length;
  console.error(`${list.entities.length} entities, ${todo.length} still to fetch, fetching ${total}`);
  state.delayLog ??= [];
  const saveState = (): void => {
    state.requests += fetcher.requests;
    state.bytes += fetcher.bytes;
    state.rateLimited = (state.rateLimited ?? 0) + fetcher.rateLimited;
    fetcher.requests = 0;
    fetcher.bytes = 0;
    fetcher.rateLimited = 0;
    if (state.delayLog!.at(-1)?.delayMs !== fetcher.delayMs) {
      state.delayLog!.push({ at: new Date().toISOString(), delayMs: fetcher.delayMs });
    }
    writeFileSync(paths.state, `${JSON.stringify(state, null, 1)}\n`);
  };
  let stopping = false;
  const stop = (): void => {
    stopping = true;
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    for (let i = 0; i < total && !stopping; i++) {
      const id = todo[i];
      const { status, body, contentType } = await fetcher.get(
        `${config.entityDataUrl}${id}.ttl?flavor=dump`,
        'text/turtle',
      );
      if (status === 404) {
        state.missing.push(id);
      } else if (status !== 200 || !contentType.includes('turtle')) {
        throw new FetchStop(`Unexpected ${status} ${contentType} for ${id}`);
      } else {
        const file = rawFile(id);
        writeFileSync(`${file}.tmp`, body);
        renameSync(`${file}.tmp`, file);
      }
      if (i % 50 === 0 || i === total - 1) {
        saveState();
        console.error(`  ${i + 1}/${total} ${id}`);
      }
    }
    if (list.entities.every(id => existsSync(rawFile(id)) || state.missing.includes(id))) {
      state.finishedAt = new Date().toISOString();
    }
  } finally {
    saveState();
  }
}

export function rawSize(): number {
  const list: EntityList = JSON.parse(readFileSync(paths.entities, 'utf8'));
  return list.entities.reduce((sum, id) => sum + (existsSync(rawFile(id)) ? statSync(rawFile(id)).size : 0), 0);
}
