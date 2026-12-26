import type * as RDF from '@rdfjs/types';
import type { Backend } from './config.ts';
import { config, iri } from './config.ts';
import type { Source } from './engine.ts';
import { EntityLoadError, getEngine, localSource, select, term, wikidataSource } from './engine.ts';
import { mark } from './log.ts';

export { EntityLoadError } from './engine.ts';

export const WB = 'http://wikiba.se/ontology#';

export interface Snak {
  property: string;
  datatype: string;
  value?: RDF.Term;
  valueNode?: string;
  novalue?: boolean;
}

export interface Reference {
  id: string;
  snaks: Snak[];
}

export interface Statement {
  id: string;
  rank: 'preferred' | 'normal' | 'deprecated';
  main: Snak;
  qualifiers: Snak[];
  references: Reference[];
}

export interface Literal {
  value: string;
  language: string;
}

export interface EntityView {
  id: string;
  redirect?: string;
  labels: Literal[];
  descriptions: Literal[];
  aliases: Literal[];
  datatype?: string;
  statements: Statement[];
  /** Labels of every entity IRI that the page shows, by IRI. */
  labelsOf: Map<string, Literal[]>;
  formatters: Map<string, string>;
  valueNodes: Map<string, Map<string, RDF.Term>>;
  /** IRIs outside this Wikibase that appear as values, such as Wikidata units. */
  externalIris: string[];
}

export function languageChain(lang: string): string[] {
  return [ lang, ...config.fallbackLanguages.filter(l => l !== lang) ];
}

export function pick(literals: Literal[] | undefined, lang: string): Literal | undefined {
  if (!literals || literals.length === 0) {
    return undefined;
  }
  for (const l of languageChain(lang)) {
    const found = literals.find(x => x.language === l);
    if (found) {
      return found;
    }
  }
  return literals[0];
}

const asLiteral = (t: RDF.Term): Literal => ({ value: t.value, language: (t as RDF.Literal).language ?? '' });

const RANK: Record<string, Statement['rank']> = {
  [`${WB}PreferredRank`]: 'preferred',
  [`${WB}NormalRank`]: 'normal',
  [`${WB}DeprecatedRank`]: 'deprecated',
};

function pid(property: RDF.Term): string {
  return iri.idOf(property.value) ?? property.value;
}

/** Rows of OPTIONAL value nodes can repeat a snak; this keeps one per distinct value. */
function dedupe<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const item of items) {
    const k = key(item);
    if (!seen.has(k)) {
      seen.set(k, item);
    }
  }
  return [ ...seen.values() ];
}

const snakKey = (s: Snak): string => `${s.property} ${s.value?.termType}:${s.value?.value} ${s.novalue ? 'novalue' : ''}`;

export async function loadLabels(iris: string[], sources: Source[]): Promise<Map<string, Literal[]>> {
  const out = new Map<string, Literal[]>();
  if (iris.length === 0) {
    return out;
  }
  const rows = await select('labels', { values: iris.map(term.iri).join(' ') }, sources);
  for (const row of rows) {
    const list = out.get(row.entity.value) ?? [];
    list.push(asLiteral(row.label));
    out.set(row.entity.value, list);
  }
  return out;
}

type Role = 'claim' | 'statement' | 'statementValue' | 'qualifier' | 'qualifierValue' | 'reference' | 'referenceValue' | 'novalue';

const PROPERTY_PREDICATE = /^(?:(statement|qualifier|reference)\/(value\/)?|(novalue)\/)?(P\d+)$/u;

/**
 * The role of a predicate in the fixed Wikibase RDF layout under the instance's prop/ namespace,
 * such as prop/P3 for the statement link and prop/qualifier/value/P3 for a full qualifier value.
 */
function roleOf(predicate: string): { role: Role; property: string } | undefined {
  if (!predicate.startsWith(config.rdf.prop)) {
    return undefined;
  }
  const match = PROPERTY_PREDICATE.exec(predicate.slice(config.rdf.prop.length));
  if (!match) {
    return undefined;
  }
  const [ , kind, value, novalue, property ] = match;
  if (novalue) {
    return { role: 'novalue', property };
  }
  if (!kind) {
    return { role: 'claim', property };
  }
  return { role: (value ? `${kind}Value` : kind) as Role, property };
}

interface EntityInfo {
  labels: Literal[];
  datatype?: string;
  formatter?: string;
}

/** Labels, datatypes and formatter URLs of entities in the snapshot, which is immutable, so kept for the session. */
const infoCache = new WeakMap<object, Map<string, EntityInfo>>();

async function loadInfo(iris: Iterable<string>, source: Source): Promise<void> {
  const cache = infoCache.get(source) ?? new Map<string, EntityInfo>();
  infoCache.set(source, cache);
  const missing = [ ...new Set(iris) ].filter(i => !cache.has(i));
  if (missing.length === 0) {
    return;
  }
  const formatterPredicate = `${config.rdf.prop}direct/${config.formatterUrlProperty ?? 'P0'}`;
  const rows = await select('entity-info', {
    values: missing.map(term.iri).join(' '),
    formatterPredicate: term.iri(formatterPredicate),
  }, [ source ]);
  for (const i of missing) {
    cache.set(i, { labels: [] });
  }
  for (const row of rows) {
    const info = cache.get(row.entity.value)!;
    if (row.kind.value === 'label') {
      info.labels.push(asLiteral(row.value));
    } else if (row.kind.value === 'datatype') {
      info.datatype = row.value.value.replace(WB, '');
    } else {
      info.formatter = row.value.value;
    }
  }
}

/** Triples of a batch of nodes, grouped by subject. */
async function describe(nodes: Iterable<string>, sources: Source[]): Promise<Map<string, [string, RDF.Term][]>> {
  const out = new Map<string, [string, RDF.Term][]>();
  const list = [ ...new Set(nodes) ];
  if (list.length === 0) {
    return out;
  }
  for (const row of await select('nodes-describe', { values: list.map(term.iri).join(' ') }, sources)) {
    const triples = out.get(row.s.value) ?? [];
    triples.push([ row.p.value, row.o ]);
    out.set(row.s.value, triples);
  }
  return out;
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const TERMS: Record<string, 'labels' | 'descriptions' | 'aliases'> = {
  'http://www.w3.org/2000/01/rdf-schema#label': 'labels',
  'http://schema.org/description': 'descriptions',
  'http://www.w3.org/2004/02/skos/core#altLabel': 'aliases',
};

const SIMPLE_VALUE_OF = [ 'timeValue', 'quantityAmount' ];

/**
 * Several qualifiers or reference snaks of one property in one statement or reference each have a value node,
 * which RDF does not pair with their simple value. Time and quantity nodes carry that simple value, so those are
 * paired by content.
 */
function matchValueNodes(snaks: Snak[], nodes: Map<string, Map<string, RDF.Term>>): void {
  const groups = new Map<string, Snak[]>();
  for (const snak of snaks) {
    if (snak.valueNode) {
      groups.set(snak.property, [ ...groups.get(snak.property) ?? [], snak ]);
    }
  }
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    const available = [ ...new Set(group.map(s => s.valueNode!)) ];
    for (const snak of group) {
      const match = available.find(node =>
        SIMPLE_VALUE_OF.some(key => nodes.get(node)?.get(key)?.value === snak.value?.value));
      if (match) {
        snak.valueNode = match;
      }
    }
  }
}

/** Snaks of a statement or reference node, and the value nodes they point to, paired in order per property. */
function snaksOf(
  triples: [string, RDF.Term][],
  roles: { value: Role; node: Role },
  valueNodes: Set<string>,
): Snak[] {
  const snaks: Snak[] = [];
  for (const [ p, o ] of triples) {
    const role = roleOf(p);
    if (role?.role === roles.value) {
      snaks.push({ property: role.property, datatype: '', value: o });
    } else if (p === RDF_TYPE && roleOf(o.value)?.role === 'novalue') {
      snaks.push({ property: roleOf(o.value)!.property, datatype: '', novalue: true });
    }
  }
  for (const [ p, o ] of triples) {
    const role = roleOf(p);
    if (role?.role === roles.node) {
      valueNodes.add(o.value);
      const pending = snaks.find(s => s.property === role.property && !s.valueNode && !s.novalue);
      if (pending) {
        pending.valueNode = o.value;
      }
    }
  }
  return snaks;
}

/**
 * Loads everything the read view of one entity needs, through named queries over the local source only.
 * Every query is bound to known subjects, so that over HDT only the strings it needs are read: the entity's
 * triples, then those of its statements, then of its references and value nodes, with labels alongside.
 */
export async function loadEntity(id: string, backend: Backend): Promise<EntityView> {
  getEngine().catch(() => undefined);
  const source = await localSource(backend, id);
  const sources = [ source ];
  const own = await select('entity-describe', { entity: term.iri(iri.entity(id)) }, sources);
  if (own.length === 0) {
    throw new EntityLoadError(`No triples for ${id}`, true);
  }
  const view: EntityView = {
    id,
    labels: [],
    descriptions: [],
    aliases: [],
    statements: [],
    labelsOf: new Map(),
    formatters: new Map(),
    valueNodes: new Map(),
    externalIris: [],
  };
  const statements = new Map<string, Statement>();
  for (const { p, o } of own) {
    const termKind = TERMS[p.value];
    const role = roleOf(p.value);
    if (termKind) {
      view[termKind].push(asLiteral(o));
    } else if (p.value === 'http://www.w3.org/2002/07/owl#sameAs') {
      view.redirect = iri.idOf(o.value);
    } else if (p.value === `${WB}propertyType`) {
      view.datatype = o.value.replace(WB, '');
    } else if (role?.role === 'claim' && o.termType === 'NamedNode') {
      statements.set(o.value, {
        id: o.value,
        rank: 'normal',
        main: { property: role.property, datatype: '' },
        qualifiers: [],
        references: [],
      });
    }
  }
  if (view.redirect) {
    return view;
  }
  mark('entity:core');

  const entityIris = (snaks: Snak[]): string[] => snaks.flatMap(s => [
    iri.entity(s.property),
    ...s.value?.termType === 'NamedNode' && iri.idOf(s.value.value) ? [ s.value.value ] : [],
  ]);
  const mains = [ ...statements.values() ].map(s => s.main);
  const [ statementTriples ] = await Promise.all([
    describe(statements.keys(), sources),
    loadInfo(entityIris(mains), source),
  ]);
  const referencesOf = new Map<string, string[]>();
  const valueNodes = new Set<string>();
  for (const [ sid, triples ] of statementTriples) {
    const statement = statements.get(sid)!;
    for (const [ p, o ] of triples) {
      const role = roleOf(p);
      if (p === `${WB}rank`) {
        statement.rank = RANK[o.value] ?? 'normal';
      } else if (p === 'http://www.w3.org/ns/prov#wasDerivedFrom') {
        referencesOf.set(sid, [ ...referencesOf.get(sid) ?? [], o.value ]);
      } else if (p === RDF_TYPE && roleOf(o.value)?.role === 'novalue' && roleOf(o.value)!.property === statement.main.property) {
        statement.main.novalue = true;
      } else if (role?.role === 'statement' && role.property === statement.main.property) {
        statement.main.value = o;
      } else if (role?.role === 'statementValue' && role.property === statement.main.property) {
        statement.main.valueNode = o.value;
        valueNodes.add(o.value);
      }
    }
    statement.qualifiers = snaksOf(triples.filter(([ p, o ]) => p !== RDF_TYPE || roleOf(o.value)?.property !== statement.main.property),
      { value: 'qualifier', node: 'qualifierValue' }, valueNodes);
  }

  const referenceIris = [ ...new Set([ ...referencesOf.values() ].flat()) ];
  const qualifiers = [ ...statements.values() ].flatMap(s => s.qualifiers);
  const [ nodeTriples ] = await Promise.all([
    describe([ ...referenceIris, ...valueNodes ], sources),
    loadInfo([ ...entityIris(mains), ...entityIris(qualifiers) ], source),
  ]);
  const references = new Map<string, Reference>();
  const referenceValueNodes = new Set<string>();
  for (const rid of referenceIris) {
    references.set(rid, {
      id: rid,
      snaks: snaksOf(nodeTriples.get(rid) ?? [], { value: 'reference', node: 'referenceValue' }, referenceValueNodes),
    });
  }
  for (const statement of statements.values()) {
    statement.qualifiers = dedupe(statement.qualifiers, snakKey);
    statement.references = (referencesOf.get(statement.id) ?? []).map(rid => references.get(rid)!)
      .map(r => ({ ...r, snaks: dedupe(r.snaks, snakKey) }));
  }
  view.statements = [ ...statements.values() ];
  const snaks = view.statements.flatMap(s => [ s.main, ...s.qualifiers, ...s.references.flatMap(r => r.snaks) ]);

  const units = (nodes: Map<string, [string, RDF.Term][]>): string[] => [ ...nodes.values() ].flat()
    .filter(([ p, o ]) => p === `${WB}quantityUnit` && o.termType === 'NamedNode' && iri.idOf(o.value)).map(([ , o ]) => o.value);
  const [ referenceNodeTriples ] = await Promise.all([
    describe([ ...referenceValueNodes ].filter(n => !nodeTriples.has(n)), sources),
    loadInfo([ ...entityIris(snaks), ...units(nodeTriples) ], source),
  ]);
  await loadInfo(units(referenceNodeTriples), source);

  const external = new Set<string>();
  for (const [ node, triples ] of [ ...nodeTriples, ...referenceNodeTriples ]) {
    if (!valueNodes.has(node) && !referenceValueNodes.has(node)) {
      continue;
    }
    const map = view.valueNodes.get(node) ?? new Map<string, RDF.Term>();
    view.valueNodes.set(node, map);
    for (const [ p, o ] of triples) {
      map.set(p.replace(WB, ''), o);
      if (p === `${WB}quantityUnit` && o.termType === 'NamedNode' && !iri.idOf(o.value) && o.value !== config.rdf.unitless) {
        external.add(o.value);
      }
    }
  }
  for (const statement of view.statements) {
    matchValueNodes(statement.qualifiers, view.valueNodes);
    statement.references.forEach(r => matchValueNodes(r.snaks, view.valueNodes));
  }
  const info = infoCache.get(source)!;
  for (const snak of snaks) {
    snak.datatype = info.get(iri.entity(snak.property))?.datatype ?? '';
    const formatter = info.get(iri.entity(snak.property))?.formatter;
    if (snak.datatype === 'ExternalId' && formatter) {
      view.formatters.set(snak.property, formatter);
    }
    if (snak.value?.termType === 'NamedNode' && snak.value.value.startsWith(config.wikidata.entityBase)) {
      external.add(snak.value.value);
    }
  }
  for (const [ entity, entityInfo ] of info) {
    view.labelsOf.set(entity, entityInfo.labels);
  }
  view.externalIris = [ ...external ];
  mark('entity:full');
  return view;
}

const directClaimCache = new Map<string, string>();

/** Resolves the direct-claim predicate of properties from the data, through wikibase:directClaim. */
export async function directClaims(pids: string[], sources: Source[]): Promise<Map<string, string>> {
  const missing = pids.filter(p => !directClaimCache.has(p));
  if (missing.length > 0) {
    const rows = await select('direct-claims', { values: missing.map(p => term.iri(iri.entity(p))).join(' ') }, sources);
    for (const row of rows) {
      directClaimCache.set(pid(row.property), row.direct.value);
    }
  }
  const out = new Map<string, string>();
  for (const p of pids) {
    const direct = directClaimCache.get(p);
    if (!direct) {
      throw new Error(`No wikibase:directClaim for ${p} in the data`);
    }
    out.set(p, direct);
  }
  return out;
}

export interface WikidataPanel {
  counterpart: string;
  description?: string;
  facts: { property: string; value: RDF.Term; label?: string }[];
}

/**
 * F2: one query over the local source and Wikidata, joined on the counterpart IRI built from the link property.
 */
export async function loadWikidataPanel(id: string, backend: Backend): Promise<WikidataPanel | undefined> {
  const local = await localSource(backend, id);
  const link = config.wikidata.link.property;
  const predicates = await directClaims([ link ], [ local ]);
  const ids = await select('wikidata-link', {
    entity: term.iri(iri.entity(id)),
    linkPredicate: term.iri(predicates.get(link)!),
  }, [ local ]);
  const qid = ids.map(r => r.id.value).find(v => /^[PQL]\d+$/u.test(v));
  if (!qid) {
    return undefined;
  }
  const counterpart = `${config.wikidata.entityBase}${qid}`;
  const params = {
    counterpart: term.iri(counterpart),
    panelProperties: config.wikidata.panelProperties.map(p => term.iri(config.wikidata.directPropertyBase + p)).join(' '),
    lang: term.literal(config.wikidata.languageTag),
  };
  const sources = [ local, wikidataSource ];
  const [ facts, descriptions ] = await Promise.all([
    select('wikidata-panel', params, sources),
    select('wikidata-description', params, sources),
  ]);
  const seen = new Set<string>();
  const unique = facts.filter(r => {
    const key = `${r.property.value} ${r.value.value}`;
    return !seen.has(key) && seen.add(key);
  });
  const entityValues = [ ...new Set(unique.map(r => r.value.value).filter(v => v.startsWith(config.wikidata.entityBase))) ];
  const labels = await loadExternalLabels(entityValues, backend, id);
  return {
    counterpart,
    description: descriptions[0]?.description?.value,
    facts: unique.map(r => ({
      property: r.property.value.slice(config.wikidata.directPropertyBase.length),
      value: r.value,
      label: labels.get(r.value.value),
    })),
  };
}

/** F1: labels of IRIs outside this Wikibase, with both sources and no hint of where they live. */
export async function loadExternalLabels(iris: string[], backend: Backend, id: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (iris.length === 0) {
    return out;
  }
  const rows = await select('wikidata-labels', {
    values: iris.map(term.iri).join(' '),
    lang: term.literal(config.wikidata.languageTag),
  }, [ await localSource(backend, id), wikidataSource ]);
  for (const row of rows) {
    out.set(row.entity.value, row.label.value);
  }
  return out;
}

export interface LinkingEntity {
  entity: string;
  property: string;
}

export async function loadWhatLinksHere(id: string): Promise<{ links: LinkingEntity[]; labels: Map<string, Literal[]> }> {
  const sources = [ await localSource('b') ];
  const rows = await select('what-links-here', { entity: term.iri(iri.entity(id)) }, sources);
  const links = rows.map(r => ({ entity: r.entity.value, property: r.property.value }));
  const labels = await loadLabels([ ...new Set(links.flatMap(l => [ l.entity, l.property ])) ], sources);
  return { links, labels };
}

export interface ListRow {
  item: string;
  label?: string;
  counterpart: string;
  value: RDF.Term;
  valueLabel?: string;
}

/** F3: a list whose single query needs the snapshot and Wikidata in one join. */
export async function loadList(listId: string): Promise<ListRow[]> {
  const list = config.lists.find(l => l.id === listId);
  if (!list) {
    throw new Error(`Unknown list ${listId}`);
  }
  const local = await localSource('b');
  const link = config.wikidata.link.property;
  const pids = list.instanceOfProperty ? [ link, list.instanceOfProperty ] : [ link ];
  const predicates = await directClaims(pids, [ local ]);
  const params: Record<string, string> = {
    linkPredicate: term.iri(predicates.get(link)!),
    wikidataEntityBase: term.literal(config.wikidata.entityBase),
    wikidataPredicate: term.iri(list.wikidataPredicate),
    lang: term.literal(config.wikidata.languageTag),
    order: list.order === 'DESC' ? 'DESC' : 'ASC',
  };
  if (list.instanceOfProperty && list.class) {
    params.instanceOfPredicate = term.iri(predicates.get(list.instanceOfProperty)!);
    params.class = term.iri(iri.entity(list.class));
  }
  const rows = await select(list.query, params, [ local, wikidataSource ], { timeout: 60_000 });
  return rows.map(r => ({
    item: r.item.value,
    label: r.label?.value,
    counterpart: r.counterpart.value,
    value: r.value,
    valueLabel: r.valueLabel?.value,
  }));
}
