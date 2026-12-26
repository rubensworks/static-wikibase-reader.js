import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { InstanceConfig } from './config.ts';
import { paths, ROOT } from './config.ts';
import { entityTriples, loadGraph } from './docs.ts';
import { PoliteFetcher } from './http.ts';
import { NS, parseTurtle, parseTurtleFile, toNt } from './rdf.ts';
import type { EntityList } from './snapshot.ts';

export function seededSample<T>(items: T[], n: number, seed = 42): T[] {
  let state = seed >>> 0;
  const random = (): number => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [ ...items ];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ copy[i], copy[j] ] = [ copy[j], copy[i] ];
  }
  return copy.slice(0, n);
}

const VERSION = `${NS.schema}version`;

/**
 * M1 and M2 acceptance checks. Returns a process exit code.
 */
export async function verify(config: InstanceConfig, options: { sample: number }): Promise<number> {
  const list: EntityList = JSON.parse(readFileSync(paths.entities, 'utf8'));
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8'));
  const graph = await loadGraph();
  const fetcher = new PoliteFetcher(config);
  const report: Record<string, any> = { date: new Date().toISOString(), sample: options.sample };

  // M1: live query service count, if the service answers.
  const countUrl = `${config.queryServiceUrl}?query=${encodeURIComponent('SELECT (COUNT(*) AS ?n) WHERE { ?s ?p ?o }')}`;
  const count = await fetcher.get(countUrl, 'application/sparql-results+json').catch((e: Error) => ({
    status: 0, body: e.message, contentType: '',
  }));
  report.queryService = count.status === 200 ?
    { status: 200, triples: Number(JSON.parse(count.body).results.bindings[0].n.value), snapshot: manifest.tripleCount } :
    { status: count.status, note: 'Query service unavailable, count comparison not possible' };

  // M1: sampled entities, triple for triple against live Special:EntityData.
  const sample = seededSample(list.entities, options.sample);
  const entities: Record<string, any>[] = [];
  for (const id of sample) {
    const live = await fetcher.get(`${config.entityDataUrl}${id}.ttl?flavor=dump`, 'text/turtle');
    if (live.status !== 200) {
      entities.push({ id, status: live.status });
      continue;
    }
    const liveSet = new Set(parseTurtle(live.body).map(toNt));
    const own = entityTriples(graph, config, id);
    const ownSet = new Set(own.map(toNt));
    const missing = [ ...liveSet ].filter(t => !ownSet.has(t));
    const extra = [ ...ownSet ].filter(t => !liveSet.has(t));
    const version = (set: Set<string>): string | undefined =>
      [ ...set ].find(t => t.includes(`<${VERSION}>`))?.match(/"(\d+)"/u)?.[1];
    entities.push({
      id,
      live: liveSet.size,
      snapshot: ownSet.size,
      missing: missing.length,
      extra: extra.length,
      equal: missing.length === 0 && extra.length === 0,
      liveVersion: version(liveSet),
      snapshotVersion: version(ownSet),
      examples: [ ...missing.slice(0, 2).map(t => `- ${t}`), ...extra.slice(0, 2).map(t => `+ ${t}`) ],
    });
  }
  const unchanged = entities.filter(e => e.liveVersion === e.snapshotVersion);
  report.entities = {
    checked: entities.length,
    equal: entities.filter(e => e.equal).length,
    unchangedSinceSnapshot: unchanged.length,
    equalAmongUnchanged: unchanged.filter(e => e.equal).length,
    details: entities,
  };

  // M2: every per-entity document parses, and sampled ones contain the entity's triples and referenced labels.
  const dir = resolve(paths.out, 'entity');
  let parsed = 0;
  const failures: string[] = [];
  for (const file of readdirSync(dir)) {
    try {
      parseTurtleFile(resolve(dir, file));
      parsed++;
    } catch (error: unknown) {
      failures.push(`${file}: ${(error as Error).message}`);
    }
  }
  const docChecks = sample.map(id => {
    const doc = new Set(parseTurtleFile(resolve(dir, `${id}.ttl`)).map(toNt));
    const own = entityTriples(graph, config, id).map(toNt);
    const quads = parseTurtleFile(resolve(dir, `${id}.ttl`));
    const referenced = new Set<string>();
    for (const q of quads) {
      if (q.object.termType === 'NamedNode' && /\/[PQL]\d+$/u.test(q.object.value) &&
        q.object.value.startsWith(config.rdf.entity)) {
        referenced.add(q.object.value);
      }
    }
    const labelled = new Set(quads.filter(q => q.predicate.value === `${NS.rdfs}label`).map(q => q.subject.value));
    const hasAnyLabel = (iri: string): boolean => (graph.bySubject.get(iri) ?? [])
      .some(q => q.predicate.value === `${NS.rdfs}label`);
    const unlabelled = [ ...referenced ].filter(iri => !labelled.has(iri) && hasAnyLabel(iri));
    return {
      id,
      ownTriplesPresent: own.every(t => doc.has(t)),
      referenced: referenced.size,
      unlabelled: unlabelled.length,
    };
  });
  report.documents = {
    files: readdirSync(dir).length,
    parsed,
    failures,
    sampled: docChecks.length,
    complete: docChecks.filter(d => d.ownTriplesPresent && d.unlabelled === 0).length,
    details: docChecks,
  };

  const out = resolve(ROOT, 'packages/eval/results');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'verify.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.error(JSON.stringify({
    queryService: report.queryService,
    entities: { ...report.entities, details: undefined },
    documents: { ...report.documents, details: undefined },
  }, null, 2));
  const ok = report.entities.equalAmongUnchanged === report.entities.unchangedSinceSnapshot &&
    failures.length === 0 && report.documents.complete === report.documents.sampled;
  return ok ? 0 : 1;
}
