// Store build and subject lookups over all entity documents, as the describe queries use them.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/home/user/static-wikibase-reader.js/packages/app/package.json');
const { Parser, Store } = require('n3');
const { RdfStore } = require('rdf-stores');
const dir = '/home/user/static-wikibase-reader.js/packages/app/dist/data/entity/';
const docs = readdirSync(dir).map(f => new Parser({ format: 'text/turtle' }).parse(readFileSync(dir + f, 'utf8')));
const subjectsOf = quads => [ ...new Map(quads.map(q => [ q.subject.value, q.subject ])).values() ];
const variants = {
  'n3 Store': quads => { const s = new Store(); s.addQuads(quads); return s; },
  'rdf-stores createDefault': quads => { const s = RdfStore.createDefault(); s.addQuads(quads); return s; },
  'rdf-stores createOrdered': quads => { const s = RdfStore.createOrdered(); s.addQuads(quads); return s; },
};
const drain = stream => new Promise(resolve => { let n = 0; stream.on('data', () => n++); stream.on('end', () => resolve(n)); });
for (let round = 0; round < 3; round++) {
  for (const [ name, build ] of Object.entries(variants)) {
    let buildMs = 0, matchMs = 0, results = 0;
    for (const quads of docs) {
      let t = performance.now();
      const store = build(quads);
      buildMs += performance.now() - t;
      t = performance.now();
      for (const s of subjectsOf(quads)) results += await drain(store.match(s, null, null, null));
      matchMs += performance.now() - t;
    }
    if (round === 2) console.log(`${name}: build ${buildMs.toFixed(0)} ms, subject matches ${matchMs.toFixed(0)} ms, ${results} quads`);
  }
}
