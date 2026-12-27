export interface QueryParams {
  query?: string;
  wikidata: boolean;
}

/** The query page keeps its query in the hash, so that a query can be shared as a link. */
export function queryHash(params: QueryParams): string {
  const search = new URLSearchParams();
  if (params.query) {
    search.set('q', params.query);
  }
  if (params.wikidata) {
    search.set('wikidata', '1');
  }
  const text = search.toString();
  return `#/query${text ? `?${text}` : ''}`;
}

export function parseQueryHash(rest: string | undefined): QueryParams {
  const search = new URLSearchParams(rest ?? '');
  return { query: search.get('q') ?? undefined, wikidata: search.get('wikidata') === '1' };
}
