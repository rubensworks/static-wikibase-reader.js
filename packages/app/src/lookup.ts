import type * as RDF from '@rdfjs/types';

export type Triples = Map<string, [string, RDF.Term][]>;

function collect(stream: RDF.Stream): Promise<RDF.Quad[]> {
  return new Promise((resolve, reject) => {
    const quads: RDF.Quad[] = [];
    stream.on('data', (quad: RDF.Quad) => quads.push(quad))
      .on('error', reject)
      .on('end', () => resolve(quads));
  });
}

/**
 * Triples of known subjects, optionally of given predicates only, grouped by subject.
 * Reading an entity only needs such lookups, so it calls match() on the source and needs no query engine.
 */
export async function triplesOf(
  source: RDF.Source,
  subjects: Iterable<string>,
  predicates: (string | undefined)[] = [ undefined ],
): Promise<Triples> {
  const { DataFactory } = await import('n3');
  const list = [ ...new Set(subjects) ];
  const results = await Promise.all(list.flatMap(subject => predicates.map(predicate => collect(source.match(
    DataFactory.namedNode(subject),
    predicate ? DataFactory.namedNode(predicate) : null,
  )))));
  const out: Triples = new Map();
  for (const quad of results.flat()) {
    const triples = out.get(quad.subject.value) ?? [];
    triples.push([ quad.predicate.value, quad.object ]);
    out.set(quad.subject.value, triples);
  }
  return out;
}
