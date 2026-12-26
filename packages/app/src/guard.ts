const TRIPLE = /(\?\w+|<[^>]*>|_:\w+)\s+(\?\w+|<[^>]*>|a)\s+(\?\w+|<[^>]*>|"(?:[^"\\]|\\.)*"(?:@[\w-]+|\^\^<[^>]*>)?|_:\w+|[-\d.]+)/gu;

/**
 * A SELECT or CONSTRUCT whose every triple pattern has a variable subject and object, without VALUES,
 * would scan Wikidata. The query planner should never send one, but nothing guarantees it, so they are refused.
 */
export function unboundedQuery(query: string): boolean {
  if (/^\s*(PREFIX[^\n]*\n\s*)*ASK\b/iu.test(query) || /\bVALUES\b/iu.test(query)) {
    return false;
  }
  const patterns = [ ...query.slice(query.indexOf('{')).matchAll(TRIPLE) ];
  return patterns.length > 0 && patterns.every(m => m[1].startsWith('?') && m[3].startsWith('?'));
}
