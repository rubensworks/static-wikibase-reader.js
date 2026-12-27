import type { QueryEngineBase as QueryEngine } from '@comunica/actor-init-query';
import type * as RDF from '@rdfjs/types';
import type { HdtDocument } from 'hdt-js';
import type { Backend } from './config.ts';
import { config, dataUrl } from './config.ts';
import { log, loggedFetch } from './log.ts';

let engine: Promise<QueryEngine> | undefined;
let hdt: Promise<HdtDocument> | undefined;

/** The engine is loaded on first use, after the page shell has rendered. */
export function getEngine(): Promise<QueryEngine> {
  return engine ??= import('./comunica.ts').then(m => m.createEngine());
}

/** Read options of hdt-js from the config, overridable for experiments as ?hdt=readCost:16384,pageSize:4096. */
export function hdtOptions(): Record<string, number> {
  const options: Record<string, number> = { ...(config as { hdt?: Record<string, number> }).hdt };
  for (const pair of (new URLSearchParams(location.search).get('hdt') ?? '').split(',').filter(Boolean)) {
    const [ key, value ] = pair.split(':');
    options[key] = Number(value);
  }
  return options;
}

export function hdtSource(): Promise<HdtDocument> {
  return hdt ??= import('hdt-js').then(m => m.HdtDocument.fromUrl(dataUrl('data.hdt'), {
    maxRequests: 6,
    ...hdtOptions(),
    fetch: loggedFetch,
  }));
}

export type Source = RDF.Source | { type: string; value: string };

const documents = new Map<string, Promise<RDF.Source>>();

export class EntityLoadError extends Error {
  public readonly missing: boolean;

  public constructor(message: string, missing: boolean) {
    super(message);
    this.missing = missing;
  }
}

/**
 * Backend A: one Turtle document per entity, downloaded once and kept as an in-memory RDF/JS source,
 * so that the several queries of a page neither download nor parse it again.
 */
function documentSource(id: string): Promise<RDF.Source> {
  let doc = documents.get(id);
  if (!doc) {
    doc = (async() => {
      const libraries = Promise.all([ import('n3'), import('rdf-stores') ]);
      const url = dataUrl(`entity/${id}.ttl`);
      let res = await loggedFetch(url);
      // Static hosts occasionally answer 5xx; one retry hides most of those.
      if (res.status >= 500) {
        res = await loggedFetch(url);
      }
      if (!res.ok) {
        throw new EntityLoadError(`HTTP ${res.status} for entity/${id}.ttl`, res.status === 404);
      }
      const [ { Parser }, { RdfStore } ] = await libraries;
      const store = RdfStore.createDefault();
      store.addQuads(new Parser({ format: 'text/turtle' }).parse(await res.text()));
      return store as unknown as RDF.Source;
    })();
    doc.catch(() => documents.delete(id));
    documents.set(id, doc);
    if (documents.size > 50) {
      documents.delete(documents.keys().next().value!);
    }
  }
  return doc;
}

export async function localSource(backend: Backend, id?: string): Promise<RDF.Source> {
  return backend === 'a' && id ? await documentSource(id) : await hdtSource();
}

export const wikidataSource: Source = { type: 'sparql', value: config.wikidata.sparqlEndpoint };

export type Row = Record<string, RDF.Term>;

const queries = import.meta.glob('./queries/*.rq', { query: '?raw', import: 'default', eager: true }) as
  Record<string, string>;

export const term = {
  iri(value: string): string {
    if (/[\s<>"{}|^`\\]/u.test(value)) {
      throw new Error(`Unsafe IRI ${value}`);
    }
    return `<${value}>`;
  },
  literal(value: string): string {
    return JSON.stringify(value);
  },
};

export function queryText(name: string, params: Record<string, string>): string {
  const text = queries[`./queries/${name}.rq`];
  if (!text) {
    throw new Error(`No query named ${name}`);
  }
  return text.replace(/\{\{(\w+)\}\}/gu, (_, key: string) => {
    if (!(key in params)) {
      throw new Error(`Query ${name} needs parameter ${key}`);
    }
    return params[key];
  });
}

export interface QueryRun {
  name: string;
  sources: number;
  start: number;
  ms: number;
  rows: number;
  error?: string;
}

export const runs: QueryRun[] = [];
(window.__swr as any).queries = runs;

/**
 * Runs a named query over the given sources and returns its rows. Components only get data through here.
 */
export async function select(
  name: string,
  params: Record<string, string>,
  sources: Source[],
  options: { timeout?: number } = {},
): Promise<Row[]> {
  const query = queryText(name, params);
  const start = performance.now();
  const run: QueryRun = { name, sources: sources.length, start, ms: 0, rows: 0 };
  try {
    const eng = await getEngine();
    const stream = await eng.queryBindings(query, {
      sources: sources as any,
      fetch: loggedFetch,
      httpTimeout: options.timeout ?? 20_000,
    });
    const bindings: any[] = await stream.toArray();
    const rows = bindings.map((b: Iterable<[RDF.Variable, RDF.Term]>) =>
      Object.fromEntries([ ...b ].map(([ k, v ]) => [ k.value, v ])));
    run.rows = rows.length;
    return rows;
  } catch (error: unknown) {
    run.error = (error as Error).message;
    log.errors.push(`${name}: ${run.error}`);
    throw error;
  } finally {
    run.ms = performance.now() - start;
    runs.push(run);
  }
}
