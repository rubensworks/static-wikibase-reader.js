import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import * as pagefind from 'pagefind';
import type { InstanceConfig } from './config.ts';
import { paths } from './config.ts';
import type { Graph } from './docs.ts';
import { NS } from './rdf.ts';
import type { EntityList } from './snapshot.ts';

export interface Terms {
  label?: string;
  description?: string;
  aliases: string[];
}

/**
 * The label, description and aliases of an entity in one language, following the configured fallback chain.
 */
export function termsFor(graph: Graph, config: InstanceConfig, id: string, language: string): Terms {
  const chain = [ language, ...config.fallbackLanguages.filter(l => l !== language) ];
  const pick = (predicate: string): string[] => {
    const literals = (graph.bySubject.get(config.rdf.entity + id) ?? [])
      .filter(q => q.predicate.value === predicate && q.object.termType === 'Literal')
      .map(q => q.object as { value: string; language: string });
    for (const lang of chain) {
      const found = literals.filter(l => l.language === lang).map(l => l.value);
      if (found.length > 0) {
        return found;
      }
    }
    return [];
  };
  return {
    label: pick(`${NS.rdfs}label`)[0],
    description: pick(`${NS.schema}description`)[0],
    aliases: pick(`${NS.skos}altLabel`),
  };
}

/**
 * Builds a Pagefind index with one record per entity and language.
 */
export async function buildSearch(config: InstanceConfig, graph: Graph): Promise<{ records: number; errors: string[] }> {
  const list: EntityList = JSON.parse(readFileSync(paths.entities, 'utf8'));
  const out = resolve(paths.out, '..', 'pagefind');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const { index, errors } = await pagefind.createIndex({});
  if (!index) {
    throw new Error(`Pagefind failed: ${errors.join(', ')}`);
  }
  const allErrors = [ ...errors ];
  let records = 0;
  for (const language of config.languages) {
    for (const id of list.entities) {
      const terms = termsFor(graph, config, id, language);
      if (!terms.label && terms.aliases.length === 0) {
        continue;
      }
      const res = await index.addCustomRecord({
        url: `#/entity/${id}`,
        content: [ terms.label, ...terms.aliases, terms.description ].filter(Boolean).join('. '),
        language,
        meta: {
          title: terms.label ?? id,
          id,
          description: terms.description ?? '',
          aliases: terms.aliases.join(' | '),
        },
        filters: { type: [ id.startsWith('P') ? 'property' : 'item' ] },
      });
      allErrors.push(...res.errors);
      records++;
    }
  }
  const written = await index.writeFiles({ outputPath: out });
  allErrors.push(...written.errors);
  await pagefind.close();
  return { records, errors: allErrors };
}
