#!/usr/bin/env node
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, paths } from './config.ts';
import { FetchStop } from './http.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'refresh-list': { type: 'boolean' },
    limit: { type: 'string' },
    sample: { type: 'string' },
  },
});

const config = loadConfig();
const command = positionals[0];
const time = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  const start = performance.now();
  const result = await fn();
  const ms = Math.round(performance.now() - start);
  console.error(`${label}: ${ms} ms ${JSON.stringify(result) ?? ''}`);
  timings[label] = ms;
  return result;
};
const timings: Record<string, number> = {};

try {
  switch (command) {
    case 'snapshot': {
      const { snapshot } = await import('./snapshot.ts');
      await snapshot(config, { refreshList: values['refresh-list'], limit: values.limit ? Number(values.limit) : undefined });
      break;
    }
    case 'normalize': {
      const { normalize } = await import('./normalize.ts');
      const manifest = await time('normalize', () => normalize(config));
      console.error(`${manifest.tripleCount} triples`);
      break;
    }
    case 'build': {
      const { buildDocs, loadGraph } = await import('./docs.ts');
      const { buildHdt } = await import('./hdt.ts');
      const { buildSearch } = await import('./search.ts');
      const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8'));
      mkdirSync(paths.out, { recursive: true });
      const graph = await time('load', async() => (await loadGraph()).size);
      const loaded = await loadGraph();
      const docs = await time('build-docs', () => buildDocs(config, loaded));
      const hdt = await time('build-hdt', () => buildHdt(config, manifest.snapshotFinished ?? manifest.snapshotStarted));
      const search = await time('build-search', () => buildSearch(config, loaded));
      if (search.errors.length > 0) {
        throw new Error(`Pagefind errors: ${search.errors.join('; ')}`);
      }
      copyFileSync(resolve(paths.snapshot, 'entities.json'), resolve(paths.out, 'entities.json'));
      writeFileSync(resolve(paths.out, 'manifest.json'), `${JSON.stringify({
        ...manifest,
        build: { date: new Date().toISOString(), triples: graph, docs, hdt, search: { records: search.records }, timings },
      }, null, 2)}\n`);
      break;
    }
    case 'verify': {
      const { verify } = await import('./verify.ts');
      process.exitCode = await verify(config, { sample: Number(values.sample ?? 50) });
      break;
    }
    default:
      console.error(`Unknown command ${command}`);
      process.exitCode = 2;
  }
} catch (error: unknown) {
  if (error instanceof FetchStop) {
    console.error(`STOPPED: ${error.message}`);
    process.exitCode = 3;
  } else {
    throw error;
  }
}
