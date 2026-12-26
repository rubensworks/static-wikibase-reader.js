import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HdtDocument, serializeHdt } from 'hdt-js';
import type { InstanceConfig } from './config.ts';
import { ntPath, paths } from './config.ts';
import { readNt } from './rdf.ts';

/**
 * Writes data.hdt and its hdt-cpp compatible index next to it, so that browsers never need to build the index.
 */
export async function buildHdt(config: InstanceConfig, issued: string): Promise<Record<string, number>> {
  mkdirSync(paths.out, { recursive: true });
  const file = resolve(paths.out, 'data.hdt');
  await pipeline(
    Readable.from(serializeHdt(readNt(ntPath()), { baseIri: config.siteUrl, issued: new Date(issued) })),
    createWriteStream(file),
  );
  const document = await HdtDocument.fromFile(file, { index: false, loadIntoMemory: true });
  await pipeline(Readable.from(document.serializeIndex()), createWriteStream(`${file}.index.v1-1`));
  await document.close();
  return {
    hdtBytes: statSync(file).size,
    indexBytes: statSync(`${file}.index.v1-1`).size,
  };
}
