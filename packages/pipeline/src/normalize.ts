import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import type { InstanceConfig } from './config.ts';
import { paths, ROOT } from './config.ts';
import { NS, parseTurtleFile, toNt } from './rdf.ts';
import type { EntityList, SnapshotState } from './snapshot.ts';
import { rawFile, rawSize } from './snapshot.ts';

export interface Manifest {
  instance: string;
  name: string;
  source: string;
  exportRoute: string;
  snapshotStarted: string;
  snapshotFinished?: string;
  enumeratedAt: string;
  license: string[];
  entityCount: { items: number; properties: number; redirects: number; missing: number };
  tripleCount: number;
  rawBytes: number;
  fetch: { requests: number; bytes: number; rateLimited: number; delayLog?: { at: string; delayMs: number }[]; userAgent: string; note?: string };
  tools: Record<string, string>;
}

export function toolVersions(): Record<string, string> {
  const lock = JSON.parse(readFileSync(`${ROOT}/package-lock.json`, 'utf8'));
  const version = (name: string): string => lock.packages[`node_modules/${name}`]?.version;
  return {
    node: process.version,
    n3: version('n3'),
    'hdt-js': lock.packages['node_modules/hdt-js']?.resolved,
    pagefind: version('pagefind'),
    pipeline: lock.version,
  };
}

/**
 * Merges all raw per-entity Turtle files into one sorted, deduplicated N-Triples file, and writes the manifest.
 */
export async function normalize(config: InstanceConfig): Promise<Manifest> {
  const list: EntityList = JSON.parse(readFileSync(paths.entities, 'utf8'));
  const state: SnapshotState = JSON.parse(readFileSync(paths.state, 'utf8'));
  const lines = new Set<string>();
  const licenses = new Set<string>();
  let present = 0;
  for (const id of list.entities) {
    if (!existsSync(rawFile(id))) {
      continue;
    }
    present++;
    for (const quad of parseTurtleFile(rawFile(id))) {
      lines.add(toNt(quad));
      if (quad.predicate.value === `${NS.cc}license`) {
        licenses.add(quad.object.value);
      }
    }
  }
  for (const [ from, to ] of Object.entries(list.redirects)) {
    lines.add(`<${config.rdf.entity}${from}> <${NS.owl}sameAs> <${config.rdf.entity}${to}> .`);
  }
  const sorted = [ ...lines ].sort();
  writeFileSync(paths.nt, sorted.join('\n') + '\n');
  await pipeline(Readable.from(sorted.map(l => `${l}\n`)), createGzip({ level: 9 }), createWriteStream(paths.ntGz));
  const manifest: Manifest = {
    instance: config.id,
    name: config.name,
    source: config.siteUrl,
    exportRoute: `${config.entityDataUrl}<id>.ttl?flavor=dump`,
    snapshotStarted: state.startedAt,
    snapshotFinished: state.finishedAt,
    enumeratedAt: list.enumeratedAt,
    license: [ ...licenses ].sort(),
    entityCount: {
      items: list.entities.filter(id => id.startsWith('Q') && existsSync(rawFile(id))).length,
      properties: list.entities.filter(id => id.startsWith('P') && existsSync(rawFile(id))).length,
      redirects: Object.keys(list.redirects).length,
      missing: list.entities.length - present,
    },
    tripleCount: sorted.length,
    rawBytes: rawSize(),
    fetch: {
      requests: state.requests,
      bytes: state.bytes,
      rateLimited: state.rateLimited ?? 0,
      delayLog: state.delayLog,
      userAgent: config.fetch.userAgent,
      note: (state as { note?: string }).note,
    },
    tools: toolVersions(),
  };
  if (manifest.license.length !== 1 || manifest.license[0] !== config.license) {
    throw new Error(`License in data (${manifest.license.join(', ')}) does not match the configured ${config.license}`);
  }
  writeFileSync(paths.manifest, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
