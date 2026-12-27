import type * as RDF from '@rdfjs/types';
import { config, dataUrl } from './config.ts';
import type { Source } from './engine.ts';
import { getEngine, hdtSource, wikidataSource } from './engine.ts';
import { loggedFetch } from './log.ts';

export interface Example {
  id: string;
  title: string;
  wikidata: boolean;
  query: string;
}

const files = import.meta.glob('./examples/*.rq', { query: '?raw', import: 'default', eager: true }) as
  Record<string, string>;

export const examples: Example[] = Object.entries(files).sort(([ a ], [ b ]) => a.localeCompare(b)).map(([ path, text ]) => ({
  id: path.replace(/^.*\/(?:\d+-)?|\.rq$/gu, ''),
  title: /^# title: (.*)$/mu.exec(text)?.[1] ?? path,
  wikidata: /^# sources:.*\bwikidata\b/mu.test(text),
  query: text.replace(/^# (?:title|sources): .*\n/gmu, ''),
}));

let memory: Promise<RDF.Source> | undefined;

async function download(url: string): Promise<Uint8Array> {
  const res = await loggedFetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** The whole snapshot in memory: data.hdt and its index are downloaded once, after which queries need no requests. */
function snapshotInMemory(): Promise<RDF.Source> {
  memory ??= (async() => {
    const [ hdt, index, { HdtDocument, ByteSourceBuffer } ] = await Promise.all([
      download(dataUrl('data.hdt')),
      download(dataUrl('data.hdt.index.v1-1')),
      import('hdt-js'),
    ]);
    return HdtDocument.fromBuffer(hdt, { index: new ByteSourceBuffer(index) }) as Promise<RDF.Source>;
  })();
  memory.catch(() => {
    memory = undefined;
  });
  return memory;
}

/** `?snapshot=ranges` reads the snapshot through range requests instead, which transfers less on slow links. */
export const snapshotMode = (): 'memory' | 'ranges' =>
  new URLSearchParams(location.search).get('snapshot') === 'ranges' ? 'ranges' : 'memory';

export const snapshotSource = (): Promise<RDF.Source> =>
  snapshotMode() === 'ranges' ? hdtSource() as Promise<RDF.Source> : snapshotInMemory();

/** The most requests to Wikidata that one query may send, so that a query that turns out unselective stops early. */
export const WIKIDATA_BUDGET = 60;

function budgetedFetch(): typeof fetch {
  const origin = new URL(config.wikidata.sparqlEndpoint).origin;
  let used = 0;
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(origin) && ++used > WIKIDATA_BUDGET) {
      return Promise.reject(new Error(`Stopped: the query needed more than ${WIKIDATA_BUDGET} requests to Wikidata`));
    }
    return loggedFetch(input, init);
  };
}

async function context(wikidata: boolean, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const sources: Source[] = [ await snapshotSource() ];
  if (wikidata) {
    sources.push(wikidataSource);
  }
  return {
    sources,
    fetch: budgetedFetch(),
    httpTimeout: 30_000,
    ...signal ? { '@comunica/bus-http:http-abort-controller': signal } : {},
  };
}

class Stopped extends Error {
  public constructor() {
    super('Stopped before any results arrived');
  }
}

/** Why a result is incomplete: it reached the row limit, or the user stopped it. */
export type Cut = 'limit' | 'stopped' | undefined;

export type QueryOutput =
  | { type: 'bindings'; variables: string[]; rows: Record<string, RDF.Term>[]; cut: Cut } |
  { type: 'quads'; quads: RDF.Quad[]; cut: Cut } |
  { type: 'boolean'; value: boolean } |
  { type: 'void' };

export interface Running {
  result: Promise<QueryOutput>;
  stop: () => void;
}

/** Runs a query and keeps at most maxRows results; stop() ends it early. */
export function runQuery(query: string, wikidata: boolean, maxRows: number): Running {
  const controller = new AbortController();
  let stopStream = (): void => undefined;
  const result = (async(): Promise<QueryOutput> => {
    const [ engine, ctx ] = await Promise.all([ getEngine(), context(wikidata, controller.signal) ]);
    if (controller.signal.aborted) {
      throw new Stopped();
    }
    const output = await engine.query(query, ctx as any);
    if (output.resultType === 'boolean') {
      return { type: 'boolean', value: await output.execute() };
    }
    if (output.resultType === 'void') {
      return { type: 'void' };
    }
    const stream = await output.execute();
    let cut: Cut;
    const items = await new Promise<unknown[]>((resolve, reject) => {
      const collected: unknown[] = [];
      const end = (reason: Cut): void => {
        cut ??= reason;
        stream.destroy();
        resolve(collected);
      };
      stopStream = () => end('stopped');
      if (controller.signal.aborted) {
        stopStream();
      }
      stream.on('data', (item: unknown) => {
        if (collected.length === maxRows) {
          end('limit');
        } else {
          collected.push(item);
        }
      }).on('error', reject).on('end', () => resolve(collected));
    });
    if (output.resultType === 'quads') {
      return { type: 'quads', quads: items as RDF.Quad[], cut };
    }
    const variables = (await output.metadata()).variables.map(v => v.value);
    const rows = (items as Iterable<[RDF.Variable, RDF.Term]>[]).map(b =>
      Object.fromEntries([ ...b ].map(([ k, v ]) => [ k.value, v ])));
    return { type: 'bindings', variables, rows, cut };
  })().catch((error: unknown) => {
    throw controller.signal.aborted ? new Stopped() : error;
  });
  return {
    result,
    stop: () => {
      controller.abort();
      stopStream();
    },
  };
}

export const downloadFormats = {
  bindings: [
    { label: 'CSV', type: 'text/csv', extension: 'csv' },
    { label: 'TSV', type: 'text/tab-separated-values', extension: 'tsv' },
    { label: 'SPARQL JSON', type: 'application/sparql-results+json', extension: 'srj' },
  ],
  quads: [
    { label: 'Turtle', type: 'text/turtle', extension: 'ttl' },
    { label: 'N-Triples', type: 'application/n-triples', extension: 'nt' },
  ],
  boolean: [
    { label: 'SPARQL JSON', type: 'application/sparql-results+json', extension: 'srj' },
  ],
};

/** Runs the query again and serializes its complete result with Comunica's serializers. */
export async function serialize(query: string, wikidata: boolean, mediaType: string): Promise<Blob> {
  const [ engine, ctx ] = await Promise.all([ getEngine(), context(wikidata) ]);
  const { data } = await engine.resultToString(await engine.query(query, ctx as any), mediaType, ctx as any);
  const parts: string[] = [];
  await new Promise<void>((resolve, reject) => {
    data.on('data', (chunk: string | Uint8Array) => parts.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)))
      .on('error', reject)
      .on('end', () => resolve());
  });
  return new Blob(parts, { type: mediaType });
}
