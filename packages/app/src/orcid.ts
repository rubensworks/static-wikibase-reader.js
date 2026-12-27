import type { QueryEngineBase as QueryEngine } from '@comunica/actor-init-query';
import type * as RDF from '@rdfjs/types';
import { config } from './config.ts';
import { queryText } from './engine.ts';
import { budgetedFetch, makeLoggedFetch } from './log.ts';

export const EXAMPLE_ORCID = '0000-0001-9488-1870';

/** An ORCID iD with a valid ISO 7064 MOD 11-2 check digit. */
export function validOrcid(id: string): boolean {
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/u.test(id)) {
    return false;
  }
  const digits = id.replaceAll('-', '');
  let total = 0;
  for (const digit of digits.slice(0, -1)) {
    total = (total + Number(digit)) * 2;
  }
  const check = (12 - (total % 11)) % 11;
  return digits.at(-1) === (check === 10 ? 'X' : String(check));
}

export const recordUrl = (id: string): string => `https://pub.orcid.org/v3.0/${id}`;

export const graphEndpoints = config.wikidata.graphEndpoints;

export const federatedQuery = (id: string): string => queryText('orcid-wikidata', { orcid: id });
export const authoredQuery = (id: string): string => queryText('orcid-authored', { orcid: id });

let engine: Promise<QueryEngine> | undefined;

/** A separate engine, with a JSON-LD parser and batched ASK queries, loaded only on this page. */
function getEngine(): Promise<QueryEngine> {
  return engine ??= import('./orcid-comunica.ts').then(m => m.createEngine());
}

/**
 * Nothing is cached across checks, so that a check shows the current state of ORCID and Wikidata.
 * Within one check, the ORCID record and its JSON-LD context are downloaded once for all queries.
 */
function checkFetch(): typeof fetch {
  const uncached = makeLoggedFetch({ cache: false });
  const documents = new Map<string, Promise<Response>>();
  return budgetedFetch((input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!/^https:\/\/(pub\.orcid\.org|schema\.org)\//u.test(url) || (init?.method ?? 'GET') !== 'GET') {
      return uncached(input, init);
    }
    let response = documents.get(url);
    if (!response) {
      response = uncached(input, init);
      documents.set(url, response);
    }
    return response.then(r => r.clone());
  });
}

export interface Doi {
  /** In upper case, as Wikidata writes DOIs. */
  id: string;
  /** As the ORCID record writes it. */
  value: string;
}

export interface Work {
  key: string;
  title?: string;
  dois: Doi[];
}

/** A work on Wikidata with the person as author (P50). */
export interface Authored {
  item: string;
  /** The Wikidata item of the person. */
  author: string;
  title?: string;
  dois: string[];
}

export interface Person {
  given?: string;
  family?: string;
}

export interface Check {
  person: Promise<Person>;
  works: Promise<Work[]>;
  wikidata: Promise<void>;
  authored: Promise<Authored[]>;
  stop: () => void;
}

/** Runs the queries of one check; onItem is called for each Wikidata item of a DOI as it arrives. */
export function check(id: string, onItem: (doi: string, item: string, author?: string) => void): Check {
  const controller = new AbortController();
  const fetch = checkFetch();
  const context = (sources: unknown[]): any => ({
    sources,
    fetch,
    httpTimeout: 30_000,
    '@comunica/bus-http:http-abort-controller': controller.signal,
  });
  const record = recordUrl(id);
  const rows = async(name: string, sources: unknown[], onRow: (row: Record<string, RDF.Term>) => void): Promise<void> => {
    const stream = await (await getEngine()).queryBindings(queryText(name, { orcid: id }), context(sources));
    controller.signal.addEventListener('abort', () => stream.destroy());
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (b: Iterable<[RDF.Variable, RDF.Term]>) =>
        onRow(Object.fromEntries([ ...b ].map(([ k, v ]) => [ k.value, v ]))))
        .on('error', reject)
        .on('end', resolve);
      controller.signal.addEventListener('abort', () => reject(new Error('Stopped')));
    });
  };

  // The record queries run one after the other: Comunica 5.6.1 returns incomplete results for concurrent queries
  // over the same document. The authored query shares no source with them, so it runs alongside.
  const endpoints = Object.values(graphEndpoints).map(value => ({ type: 'sparql', value }));
  const authored = (async() => {
    const byItem = new Map<string, Authored>();
    await rows('orcid-authored', endpoints, row => {
      const item = row.article.value;
      const found = byItem.get(item) ?? { item, author: row.author.value, dois: [] };
      if (row.title && (!found.title || (row.title as RDF.Literal).language === 'en')) {
        found.title = row.title.value;
      }
      if (row.doi && !found.dois.includes(row.doi.value)) {
        found.dois.push(row.doi.value);
      }
      byItem.set(item, found);
    });
    return [ ...byItem.values() ];
  })();
  const person = (async() => {
    const found: Person = {};
    await rows('orcid-person', [ record ], row => {
      found.given = row.given?.value;
      found.family = row.family?.value;
    });
    return found;
  })();
  const works = person.catch(() => undefined).then(async() => {
    const byKey = new Map<string, Work>();
    await rows('orcid-works', [ record ], row => {
      const key = row.work.value;
      const work = byKey.get(key) ?? { key, title: row.title?.value, dois: [] };
      if (row.doi && !work.dois.some(doi => doi.id === row.doi.value)) {
        work.dois.push({ id: row.doi.value, value: row.value.value });
      }
      byKey.set(key, work);
    });
    return [ ...byKey.values() ];
  });
  // This query reads the record and both endpoints, so it waits for the others.
  const wikidata = Promise.allSettled([ works, authored ]).then(() => works).then(() =>
    rows('orcid-wikidata', [ record, ...endpoints ], row => onItem(row.doi.value, row.article.value, row.author?.value)));
  return {
    person,
    works,
    wikidata,
    authored,
    stop: () => controller.abort(),
  };
}
