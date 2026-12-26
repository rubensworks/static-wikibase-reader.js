import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type * as RDF from '@rdfjs/types';
import { Writer } from 'n3';
import type { InstanceConfig } from './config.ts';
import { ntPath, paths } from './config.ts';
import { NS, readNt, toNt } from './rdf.ts';
import type { EntityList } from './snapshot.ts';

/** Wikibase ontology predicates that link a property entity to its RDF predicates. */
export const PREDICATE_KINDS = [
  'directClaim',
  'claim',
  'statementProperty',
  'statementValue',
  'qualifier',
  'qualifierValue',
  'reference',
  'referenceValue',
  'novalue',
  'directClaimNormalized',
  'statementValueNormalized',
  'qualifierValueNormalized',
  'referenceValueNormalized',
] as const;

export function prefixes(config: InstanceConfig): Record<string, string> {
  const base = config.rdf.entity.replace(/entity\/$/u, '');
  return {
    wd: config.rdf.entity,
    s: config.rdf.statement,
    ref: config.rdf.reference,
    v: config.rdf.value,
    data: config.rdf.entityData,
    wdt: `${base}prop/direct/`,
    wdtn: `${base}prop/direct-normalized/`,
    p: `${base}prop/`,
    ps: `${base}prop/statement/`,
    psv: `${base}prop/statement/value/`,
    psn: `${base}prop/statement/value-normalized/`,
    pq: `${base}prop/qualifier/`,
    pqv: `${base}prop/qualifier/value/`,
    pqn: `${base}prop/qualifier/value-normalized/`,
    pr: `${base}prop/reference/`,
    prv: `${base}prop/reference/value/`,
    prn: `${base}prop/reference/value-normalized/`,
    wdno: `${base}prop/novalue/`,
    wikibase: NS.wikibase,
    rdf: NS.rdf,
    rdfs: NS.rdfs,
    owl: NS.owl,
    schema: NS.schema,
    skos: NS.skos,
    xsd: NS.xsd,
    prov: NS.prov,
    cc: NS.cc,
  };
}

export interface Graph {
  bySubject: Map<string, RDF.Quad[]>;
  size: number;
}

export function termKey(term: RDF.Term): string {
  return term.termType === 'BlankNode' ? `_:${term.value}` : term.value;
}

export async function loadGraph(path = ntPath()): Promise<Graph> {
  const bySubject = new Map<string, RDF.Quad[]>();
  let size = 0;
  for await (const quad of readNt(path)) {
    const key = termKey(quad.subject);
    let list = bySubject.get(key);
    if (!list) {
      list = [];
      bySubject.set(key, list);
    }
    list.push(quad);
    size++;
  }
  return { bySubject, size };
}

/**
 * Collects the triples that belong to one entity: the entity, its data node, and the statement, reference,
 * value and blank nodes reachable from it, plus the predicate declarations of a property.
 */
export function entityTriples(graph: Graph, config: InstanceConfig, id: string): RDF.Quad[] {
  const entityIri = config.rdf.entity + id;
  const dependent = [ config.rdf.statement, config.rdf.reference, config.rdf.value ];
  const seen = new Set<string>([ entityIri, config.rdf.entityData + id ]);
  const queue = [ ...seen ];
  const out: RDF.Quad[] = [];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const quad of graph.bySubject.get(node) ?? []) {
      out.push(quad);
      const o = quad.object;
      const follow = o.termType === 'BlankNode' ||
        (o.termType === 'NamedNode' && dependent.some(base => o.value.startsWith(base))) ||
        (node === entityIri && o.termType === 'NamedNode' && quad.predicate.value.startsWith(NS.wikibase) &&
          !o.value.startsWith(config.rdf.entity));
      const key = termKey(o);
      if (follow && !seen.has(key)) {
        seen.add(key);
        queue.push(key);
      }
    }
  }
  return out;
}

export interface PropertyIndex {
  /** RDF predicate IRI to property ID. */
  byPredicate: Map<string, string>;
}

export function propertyIndex(graph: Graph, config: InstanceConfig, properties: string[]): PropertyIndex {
  const byPredicate = new Map<string, string>();
  for (const pid of properties) {
    for (const quad of graph.bySubject.get(config.rdf.entity + pid) ?? []) {
      if (quad.predicate.value.startsWith(NS.wikibase) && quad.object.termType === 'NamedNode' &&
        PREDICATE_KINDS.includes(quad.predicate.value.slice(NS.wikibase.length) as any)) {
        byPredicate.set(quad.object.value, pid);
      }
    }
  }
  return { byPredicate };
}

const ENTITY_ID = /^[PQL]\d+$/u;

/**
 * The context an entity page needs about other entities: labels, and for properties also the datatype,
 * the predicate declarations and the formatter URL.
 */
export function contextTriples(
  graph: Graph,
  config: InstanceConfig,
  index: PropertyIndex,
  own: RDF.Quad[],
  id: string,
): RDF.Quad[] {
  const entities = new Set<string>();
  const properties = new Set<string>();
  for (const quad of own) {
    const pid = index.byPredicate.get(quad.predicate.value);
    if (pid) {
      properties.add(pid);
    }
    for (const term of [ quad.subject, quad.object ]) {
      if (term.termType === 'NamedNode' && term.value.startsWith(config.rdf.entity)) {
        const ref = term.value.slice(config.rdf.entity.length);
        if (ENTITY_ID.test(ref) && ref !== id) {
          (ref.startsWith('P') ? properties : entities).add(ref);
        }
      }
    }
  }
  const languages = new Set([ ...config.languages, ...config.fallbackLanguages ]);
  const labels = (eid: string): RDF.Quad[] => {
    const all = (graph.bySubject.get(config.rdf.entity + eid) ?? [])
      .filter(q => q.predicate.value === `${NS.rdfs}label`);
    const wanted = all.filter(q => q.object.termType === 'Literal' && languages.has(q.object.language));
    return wanted.length > 0 ? wanted : all;
  };
  const out: RDF.Quad[] = [];
  for (const eid of entities) {
    out.push(...labels(eid));
  }
  const formatter = config.formatterUrlProperty ? `${prefixes(config).wdt}${config.formatterUrlProperty}` : '';
  for (const pid of properties) {
    if (pid === id) {
      continue;
    }
    out.push(...labels(pid));
    for (const quad of graph.bySubject.get(config.rdf.entity + pid) ?? []) {
      if (quad.predicate.value === `${NS.wikibase}propertyType` || quad.predicate.value === formatter ||
        PREDICATE_KINDS.includes(quad.predicate.value.slice(NS.wikibase.length) as any)) {
        out.push(quad);
      }
    }
  }
  return out;
}

export function writeTurtle(quads: RDF.Quad[], prefixMap: Record<string, string>): Promise<string> {
  const unique = new Map(quads.map(q => [ toNt(q), q ]));
  const sorted = [ ...unique.values() ].sort((a, b) => termKey(a.subject) < termKey(b.subject) ? -1 :
    termKey(a.subject) > termKey(b.subject) ? 1 : 0);
  return new Promise((res, rej) => {
    const writer = new Writer({ format: 'text/turtle', prefixes: prefixMap });
    writer.addQuads(sorted);
    writer.end((error, result) => error ? rej(error) : res(result ?? ''));
  });
}

/**
 * Writes entity/<id>.ttl for every entity: its own triples plus the context needed to render one page.
 */
export async function buildDocs(config: InstanceConfig, graph?: Graph): Promise<{ files: number; bytes: number }> {
  const list: EntityList = JSON.parse(readFileSync(paths.entities, 'utf8'));
  graph ??= await loadGraph();
  const index = propertyIndex(graph, config, list.entities.filter(id => id.startsWith('P')));
  const dir = resolve(paths.out, 'entity');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const prefixMap = prefixes(config);
  let files = 0;
  let bytes = 0;
  for (const id of list.entities) {
    const own = entityTriples(graph, config, id);
    if (own.length === 0) {
      continue;
    }
    const ttl = await writeTurtle([ ...own, ...contextTriples(graph, config, index, own, id) ], prefixMap);
    writeFileSync(resolve(dir, `${id}.ttl`), ttl);
    files++;
    bytes += Buffer.byteLength(ttl);
  }
  for (const [ from, to ] of Object.entries(list.redirects)) {
    const ttl = `@prefix owl: <${NS.owl}> .\n<${config.rdf.entity}${from}> owl:sameAs <${config.rdf.entity}${to}> .\n`;
    writeFileSync(resolve(dir, `${from}.ttl`), ttl);
    files++;
    bytes += ttl.length;
  }
  return { files, bytes };
}
