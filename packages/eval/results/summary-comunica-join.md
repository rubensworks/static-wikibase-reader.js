## Federation

| Query | Wikidata | Runs | Failed | Page ready p50 ms | Federated part p50 ms | p95 ms | WDQS req p50 | max | WDQS KB p50 | Rows p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F2-panel | reachable | 40 | 0% | 295 | 691 | 873 | 7 | 7 | 9.6 |  |
| F2-panel | unreachable | 20 | 100% | 294 | 409 | 717 | 7 | 8 | 0.0 |  |
| F3-list hosts-by-country | reachable | 5 | 0% | 845 | 845 | 1086 | 8 | 8 | 11 | 4 |
| F3-list linked-by-inception | reachable | 5 | 0% | 917 | 917 | 946 | 15 | 15 | 21 | 23 |

Per query, in panels that loaded (F1 is the labels query of panel values):

| Query | Runs | p50 ms | p95 ms | Errors |
| --- | --- | --- | --- | --- |
| wikidata-panel | 40 | 379 | 546 | 0 |
| wikidata-description | 40 | 249 | 364 | 0 |
| wikidata-labels | 0 | n/a | n/a | 0 |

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

