## Render time, requests and bytes per entity page

Ready is the time from navigation start until all statements are in the DOM: the app's `entity:rendered` mark for backends A and B, DOMContentLoaded for the server-rendered live wiki. Requests and bytes count network transfers until the page is quiet (no request for 1 s), cache hits excluded.

| Target | Network | Cache | OK | Ready p50 ms | Ready p95 ms | Requests p50 | KB p50 | KB p95 | Snapshot KB p50 | Wikidata req p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: entity documents | unthrottled | cold | 20/20 | 258 | 386 | 9 | 140 | 155 | 23 | 0 |
| A: entity documents | unthrottled | warm | 20/20 | 58 | 168 | 1 | 23 | 39 | 23 | 0 |
| A: entity documents | 4g | cold | 20/20 | 1297 | 1329 | 9 | 140 | 156 | 23 | 0 |
| A: entity documents | 4g | warm | 20/20 | 308 | 345 | 1 | 23 | 39 | 23 | 0 |
| B: HDT | unthrottled | cold | 20/20 | 4072 | 4464 | 142 | 1802 | 1852 | 1342 | 0 |
| B: HDT | unthrottled | warm | 20/20 | 3972 | 4454 | 126 | 1148 | 1204 | 1148 | 0 |

## Sizes

| Part | Files | MB |
| --- | --- | --- |
| Whole site | 6575 | 69.58 |
| Entity documents (backend A) | 3284 | 58.21 |
| HDT file (backend B) | 1 | 5.85 |
| HDT index | 1 | 2.26 |
| Search index | 3279 | 1.36 |
| App (HTML, JS, CSS) | 8 | 1.87 |

| Script | KB | KB gzip |
| --- | --- | --- |
| assets/comunica-B9S5ntv6.js | 1471 | 312 |
| assets/src-CV2putvz.js | 192 | 55 |
| assets/hdt-js-BOGnvMen.js | 151 | 45 |
| assets/index-BQ-AVdMz.js | 54 | 19 |
| assets/rdf-data-factory-DoYDtxtm.js | 39 | 10 |
| assets/events-BHgCG6Fq.js | 5.9 | 2.0 |
| assets/index-CmithCux.css | 3.1 | 1.2 |

