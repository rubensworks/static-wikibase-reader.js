## Render time, requests and bytes per entity page

Ready is the time from navigation start until all statements are in the DOM: the app's `entity:rendered` mark for backends A and B, DOMContentLoaded for the server-rendered live wiki. Requests and bytes count network transfers until the page is quiet (no request for 1 s), cache hits excluded.

| Target | Network | Cache | OK | Ready p50 ms | Ready p95 ms | Requests p50 | KB p50 | KB p95 | Snapshot KB p50 | Wikidata req p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: entity documents | unthrottled | cold | 100/100 | 282 | 322 | 9 | 409 | 410 | 4.2 | 0 |
| A: entity documents | unthrottled | warm | 100/100 | 134 | 156 | 1 | 4.3 | 5.2 | 4.2 | 0 |
| A: entity documents | unthrottled | in-app | 100/100 | 28 | 44 | 1 | 4.3 | 5.2 | 4.2 | 0 |
| A: entity documents | 4g | cold | 100/100 | 2815 | 2870 | 9 | 409 | 410 | 4.2 | 0 |
| A: entity documents | 4g | warm | 100/100 | 245 | 269 | 1 | 4.3 | 5.2 | 4.2 | 0 |
| A: entity documents | 4g | in-app | 100/100 | 204 | 226 | 1 | 4.3 | 5.2 | 4.2 | 0 |
| B: HDT | unthrottled | cold | 100/100 | 513 | 608 | 133 | 2113 | 2214 | 1662 | 0 |
| B: HDT | unthrottled | warm | 100/100 | 342 | 393 | 14 | 23 | 147 | 23 | 0 |
| B: HDT | unthrottled | in-app | 100/100 | 19 | 67 | 0 | 0.0 | 171 | 0.0 | 0 |
| B: HDT | 4g | cold | 30/30 | 20469 | 21713 | 134 | 2110 | 2159 | 1660 | 0 |
| B: HDT | 4g | warm | 30/30 | 18426 | 19796 | 125 | 1660 | 1708 | 1660 | 0 |
| B: HDT | 4g | in-app | 30/30 | 36 | 6845 | 0 | 0.0 | 930 | 0.0 | 0 |
| Live wiki | unthrottled | cold | 20/20 | 490 | 1115 | 18 | 643 | 643 |  | 0 |

Live wiki, DOMContentLoaded and load event:

| Network | Cache | n | DCL p50 ms | Load p50 ms | Load p95 ms |
| --- | --- | --- | --- | --- | --- |
| unthrottled | cold | 20 | 490 | 1412 | 2532 |

Errors and stops:

- live none stopped : Live wiki answered 429 for Q2906. Stopping the live measurements.
- live 4g stopped : Live wiki answered 429 for Q567. Stopping the live measurements.

## Search

| Measure | Value |
| --- | --- |
| Keystrokes measured (warm session) | 1849 |
| Per keystroke p50 / p95 / max ms | 17 / 22 / 488 |
| First query, fresh browser: p50 / max ms | 127 / 151 |
| First query, fresh browser: p50 / max KB | 172 / 176 |
| Whole first label typed, fresh browser: max KB | 291 |
| Exact label, right entity first (static index) | 97/100 |
| Exact label, right entity in top 5 (static index) | 100/100 |
| Exact label, right entity first (live wbsearchentities) | 0/0 |
| Exact label, right entity in top 5 (live wbsearchentities) | 0/0 |
| Live wbsearchentities, full label, p50 / p95 ms | n/a / n/a |

## Federation

| Query | Wikidata | Runs | Failed | Page ready p50 ms | Federated part p50 ms | p95 ms | WDQS req p50 | max | WDQS KB p50 | Rows p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F2-panel | reachable | 40 | 3% | 253 | 703 | 3600 | 7 | 11 | 9.8 |  |
| F2-panel | unreachable | 20 | 100% | 253 | 317 | 463 | 4 | 4 | 0.0 |  |
| F3-list hosts-by-country | reachable | 5 | 0% | 755 | 755 | 949 | 8 | 8 | 11 | 4 |
| F3-list linked-by-inception | reachable | 5 | 0% | 849 | 849 | 991 | 15 | 15 | 21 | 23 |

Per query, in panels that loaded (F1 is the labels query of panel values):

| Query | Runs | p50 ms | p95 ms | Errors |
| --- | --- | --- | --- | --- |
| wikidata-panel | 39 | 229 | 1190 | 0 |
| wikidata-description | 39 | 191 | 1388 | 0 |
| wikidata-labels | 36 | 142 | 416 | 0 |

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

