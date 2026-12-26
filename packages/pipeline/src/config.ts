import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface InstanceConfig {
  id: string;
  name: string;
  siteUrl: string;
  apiUrl: string;
  entityDataUrl: string;
  entityPageUrl: string;
  /** Page URL prefix per entity ID letter, for direct links without the Special:EntityPage redirect. */
  entityPages?: Record<string, string>;
  searchApiUrl: string;
  queryServiceUrl: string;
  license: string;
  rdf: { entity: string; prop: string; statement: string; reference: string; value: string; entityData: string; unitless?: string };
  languages: string[];
  fallbackLanguages: string[];
  formatterUrlProperty?: string;
  wikidata: {
    sparqlEndpoint: string;
    entityBase: string;
    pageBase: string;
    link: { pattern: 'string-id' | 'iri' | 'direct'; property?: string };
    panelProperties: string[];
  };
  fetch: { userAgent: string; delayMs: number; maxRetries: number };
}

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function loadConfig(path = process.env.SWR_CONFIG ?? resolve(ROOT, 'config/instance.json')): InstanceConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as InstanceConfig;
}

export const paths = {
  snapshot: resolve(ROOT, 'snapshot'),
  raw: resolve(ROOT, 'snapshot/raw'),
  entities: resolve(ROOT, 'snapshot/entities.json'),
  state: resolve(ROOT, 'snapshot/state.json'),
  nt: resolve(ROOT, 'snapshot/data.nt'),
  ntGz: resolve(ROOT, 'snapshot/data.nt.gz'),
  manifest: resolve(ROOT, 'snapshot/manifest.json'),
  out: resolve(ROOT, 'packages/app/public/data'),
  site: resolve(ROOT, 'site'),
};

/** The merged snapshot: the plain file when the pipeline just wrote it, else the committed gzipped copy. */
export function ntPath(): string {
  return existsSync(paths.nt) ? paths.nt : paths.ntGz;
}
