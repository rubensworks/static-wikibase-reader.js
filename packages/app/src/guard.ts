const TRIPLE = /(\?\w+|<[^>]*>|_:\w+)\s+(\?\w+|<[^>]*>|a)\s+(\?\w+|<[^>]*>|"(?:[^"\\]|\\.)*"(?:@[\w-]+|\^\^<[^>]*>)?|_:\w+|[-\d.]+)/gu;
const VALUES = /VALUES\s*(\?\w+|\((?:\s*\?\w+)+\s*\))\s*\{/giu;

/**
 * Comunica decides which requests reach Wikidata. A SELECT with a triple pattern whose subject is neither a
 * constant nor bound by VALUES could scan Wikidata, so it is refused.
 */
export function unboundedQuery(query: string): boolean {
  if (/^\s*(PREFIX[^\n]*\n\s*)*ASK\b/iu.test(query)) {
    return false;
  }
  const bound = new Set([ ...query.matchAll(VALUES) ].flatMap(m => m[1].match(/\?\w+/gu) ?? []));
  const patterns = [ ...query.slice(query.indexOf('{')).matchAll(TRIPLE) ];
  return patterns.some(m => !m[1].startsWith('<') && !bound.has(m[1]));
}
