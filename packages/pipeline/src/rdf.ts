import { createReadStream, readFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import type * as RDF from '@rdfjs/types';
import { Parser, StreamParser, Writer } from 'n3';

export const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  wikibase: 'http://wikiba.se/ontology#',
  schema: 'http://schema.org/',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  cc: 'http://creativecommons.org/ns#',
  prov: 'http://www.w3.org/ns/prov#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
};

const writer = new Writer({ format: 'N-Triples' });

export function toNt(q: RDF.Quad): string {
  return writer.quadToString(q.subject, q.predicate, q.object);
}

export function parseTurtle(text: string, baseIRI?: string): RDF.Quad[] {
  return new Parser({ format: 'text/turtle', blankNodePrefix: '', baseIRI }).parse(text);
}

export function parseTurtleFile(path: string): RDF.Quad[] {
  return parseTurtle(readFileSync(path, 'utf8'));
}

/**
 * Streams the quads of an N-Triples file, gzipped or not.
 */
export async function* readNt(path: string): AsyncGenerator<RDF.Quad> {
  const input = createReadStream(path);
  const stream = path.endsWith('.gz') ? input.pipe(createGunzip()) : input;
  const parser = new StreamParser({ format: 'N-Triples', blankNodePrefix: '' });
  yield* stream.pipe(parser) as AsyncIterable<RDF.Quad>;
}
