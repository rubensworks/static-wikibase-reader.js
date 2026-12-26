# N3 Store against rdf-stores for backend A

Backend A parses each entity document with the N3 parser and loads it into an in-memory store that Comunica
queries. Measured on 2026-12-26, after the main measurements, with the setup of `docs/results.md`: local static
server, 100 sampled entities, Chromium 159.

| Run | Store | Ready p50 / p95 ms, cold unthrottled | In-app unthrottled | Cold 4G | In-app 4G |
| --- | --- | --- | --- | --- | --- |
| `n3.csv` | N3 `Store` | 289 / 323 | 33.4 / 48.2 | (2,815 / 2,870 in `../render.csv`) | (204 / 226 in `../render.csv`) |
| `rdfstores.csv` | rdf-stores 2.11.0, `createDefault` | 301 / 355 | 27.6 / 41.6 | | |
| `rdfstores-parallel.csv` | the same, with the imports started alongside the document fetch | 304 / 355 | 26.9 / 45.7 | 2,800 / 2,844 | 198 / 213 |

The statement counts are equal in all runs. The JavaScript is the same size within 451 bytes gzipped (454,138 against
454,589), because Comunica already bundles rdf-stores; the store only moves to a chunk of its own.

`bench/stores.mjs` loads all 3,284 entity documents into each store and looks up every subject, in Node 22.24:

| Store | Build ms | Subject lookups ms |
| --- | --- | --- |
| N3 `Store` | 6,699 | 5,538 |
| rdf-stores `createDefault` | 1,246 | 1,845 |
| rdf-stores `createOrdered` | 1,436 | 1,368 |

A second run gave 4,818 / 4,098 ms for N3, 1,010 / 1,610 ms for `createDefault` and 1,247 / 1,307 ms for
`createOrdered`: the absolute times vary between runs, the ratios hold.

The store work is 2.5 to 5 times faster, but on a page it is a few milliseconds. In-app navigation gets about 6 ms
(18%) faster unthrottled. Cold loads are dominated by loading Comunica and do not improve; unthrottled they were about
15 ms slower, which may be the extra chunk or run-to-run noise.
