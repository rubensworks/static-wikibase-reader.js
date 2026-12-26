// Picks 20 fixture entities that together cover the features of the read view, and records their live counts.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig, paths, ROOT } from '../../pipeline/src/config.ts';
import { PoliteFetcher } from '../../pipeline/src/http.ts';
import { readNt } from '../../pipeline/src/rdf.ts';
import { seededSample } from '../../pipeline/src/verify.ts';

const config = loadConfig();
const WB = 'http://wikiba.se/ontology#';
const features = new Map<string, Set<string>>();
const versions = new Map<string, number>();
const add = (id: string, feature: string): void => {
  let set = features.get(id);
  if (!set) {
    set = new Set();
    features.set(id, set);
  }
  set.add(feature);
};
const statementOwner = (iri: string): string | undefined =>
  iri.startsWith(config.rdf.statement) ? iri.slice(config.rdf.statement.length).split('-')[0].toUpperCase() : undefined;
const valueOwners = new Map<string, string[]>();
const valueKinds = new Map<string, string>();

for await (const q of readNt(paths.ntGz)) {
  const owner = statementOwner(q.subject.value);
  const p = q.predicate.value;
  if (q.subject.value.startsWith(config.rdf.entityData) && p === 'http://schema.org/version') {
    versions.set(q.subject.value.slice(config.rdf.entityData.length), Number(q.object.value));
  }
  if (!owner) {
    if (p === `${WB}timeValue`) {
      valueKinds.set(q.subject.value, 'time');
    } else if (p === `${WB}quantityAmount`) {
      valueKinds.set(q.subject.value, 'quantity');
    } else if (p === `${WB}geoLatitude`) {
      valueKinds.set(q.subject.value, 'coordinate');
    }
    continue;
  }
  if (p.includes('/prop/qualifier/') && !p.includes('/value')) {
    add(owner, 'qualifier');
  } else if (p === 'http://www.w3.org/ns/prov#wasDerivedFrom') {
    add(owner, 'reference');
  } else if (p === `${WB}rank` && q.object.value.endsWith('PreferredRank')) {
    add(owner, 'preferred');
  } else if (p === `${WB}rank` && q.object.value.endsWith('DeprecatedRank')) {
    add(owner, 'deprecated');
  } else if (p.endsWith('#type') && q.object.value.includes('/prop/novalue/')) {
    add(owner, 'novalue');
  } else if (p.includes('/prop/statement/') && !p.includes('/value')) {
    if (q.object.termType === 'BlankNode' || q.object.value.includes('/.well-known/genid/')) {
      add(owner, 'somevalue');
    } else if (q.object.termType === 'Literal' && (q.object as { language: string }).language) {
      add(owner, 'monolingual');
    } else if (q.object.value.includes('/Special:FilePath/')) {
      add(owner, 'commons');
    }
  } else if (p.includes('/prop/statement/value/')) {
    valueOwners.set(q.object.value, [ ...(valueOwners.get(q.object.value) ?? []), owner ]);
  }
}
for (const [ node, kind ] of valueKinds) {
  for (const owner of valueOwners.get(node) ?? []) {
    add(owner, kind);
  }
}

const list: { entities: string[] } = JSON.parse(readFileSync(paths.entities, "utf8"));
const chosen: string[] = [ 'Q1', 'Q10', 'P36', 'P3' ];
const wanted = [ 'qualifier', 'reference', 'preferred', 'deprecated', 'novalue', 'somevalue', 'monolingual', 'commons',
  'time', 'quantity', 'coordinate' ];
for (const feature of wanted) {
  const candidates = seededSample(list.entities.filter(id => features.get(id)?.has(feature) && !chosen.includes(id)), 2, 7);
  chosen.push(...candidates.slice(0, feature === 'qualifier' || feature === 'reference' ? 2 : 1));
}
// Up to 50 candidates fit in one API request; entities edited since the snapshot are skipped afterwards.
const rest = seededSample(list.entities.filter(id => !chosen.includes(id)), 50, 11);
while (chosen.length < 50) {
  chosen.push(rest.shift()!);
}
const ids = chosen.slice(0, 50);

const fetcher = new PoliteFetcher(config);
const url = `${config.apiUrl}?${new URLSearchParams({
  action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|info', languages: 'en', format: 'json',
})}`;
const live = JSON.parse((await fetcher.get(url, 'application/json')).body);
const candidates = ids.map(id => {
  const entity = live.entities[id];
  const claims = Object.values<any[]>(entity.claims ?? {}).flat();
  return {
    id,
    label: entity.labels?.en?.value,
    features: [ ...(features.get(id) ?? []) ].sort(),
    statements: claims.length,
    qualifiers: claims.reduce((n, c) => n + Object.values<any[]>(c.qualifiers ?? {}).flat().length, 0),
    references: claims.reduce((n, c) => n + (c.references?.length ?? 0), 0),
    liveRevision: entity.lastrevid,
    snapshotRevision: versions.get(id),
  };
});
const changed = candidates.filter(f => f.liveRevision !== f.snapshotRevision);
const fixtures = candidates.filter(f => f.liveRevision === f.snapshotRevision).slice(0, 20);
writeFileSync(resolve(ROOT, 'packages/eval/fixtures/entities.json'), `${JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${config.apiUrl}?action=wbgetentities`,
  skippedAsChangedSinceSnapshot: changed.map(f => f.id),
  fixtures,
}, null, 2)}\n`);
console.log(fixtures.map(f => `${f.id} s=${f.statements} q=${f.qualifiers} r=${f.references} ${f.features.join(',')}`).join('\n'));
console.log(`Skipped as changed since the snapshot: ${changed.map(f => f.id).join(', ') || 'none'}`);
