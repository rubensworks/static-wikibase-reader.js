const TRIPLE = /(\?\w+|<[^>]*>|_:\w+)\s+(\?\w+|<[^>]*>|a)\s+(\?\w+|<[^>]*>|"(?:[^"\\]|\\.)*"(?:@[\w-]+|\^\^<[^>]*>)?|_:\w+|[-\d.]+)/gu;
const VALUES = /VALUES\s*(\?\w+|\((?:\s*\?\w+)+\s*\))\s*\{/giu;
// Comunica's batched source selection: SELECT (EXISTS { ... } AS ?ask0) ... WHERE {}
const BATCHED_ASK = /^\s*SELECT\s*(?:\(\s*EXISTS\s*\{[^{}]*\}\s*AS\s*\?\w+\s*\)\s*)+(?:WHERE\s*)?\{\s*\}\s*$/iu;

/**
 * Comunica decides which requests reach Wikidata. A SELECT with a triple pattern that has neither a constant or
 * VALUES-bound subject, nor a literal or VALUES-bound object, could scan Wikidata, so it is refused.
 */
export function unboundedQuery(query: string): boolean {
  if (/^\s*(PREFIX[^\n]*\n\s*)*ASK\b/iu.test(query) || BATCHED_ASK.test(query)) {
    return false;
  }
  const bound = new Set([ ...query.matchAll(VALUES) ].flatMap(m => m[1].match(/\?\w+/gu) ?? []));
  const patterns = [ ...query.slice(query.indexOf('{')).matchAll(TRIPLE) ];
  return patterns.some(([ , subject, , object ]) =>
    !subject.startsWith('<') && !bound.has(subject) && !bound.has(object) && !/^["\d.-]/u.test(object));
}
