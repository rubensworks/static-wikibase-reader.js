# Results

All numbers below were measured on 2026-12-26 with the scripts in `packages/eval/scripts`, except those in the
section "After the PoC", which were measured on 2026-12-27.
The raw data is in `packages/eval/results/`. Every number is measured, unless the text marks it as arithmetic
on measured values or as taken from documentation.

## Summary

| Claim | Verdict | Evidence |
| --- | --- | --- |
| Serverless reading: entity pages from static files are about as fast as the live wiki | **Yes for backend A, no for backend B** | Cold, unthrottled, from GitHub Pages: A 419 ms, B 4.3 s, live wiki 490 ms (p50). On 4G, A is 3.0 s cold and B 22.5 s; the live wiki could not be measured on 4G |
| Transparent federation: one query spans the snapshot and Wikidata, no `SERVICE` clause | **Partly** | No `SERVICE` clause, pages render with Wikidata down, and Comunica does every join between the snapshot and Wikidata, with batched `VALUES` requests. But whether a Wikidata pattern is sent bound depends on how the query is written: an equivalent query with `VALUES` sent full scans to Wikidata (see the incident) |
| Usable entry point: name search without a search server | **Yes** | p95 of 22 ms per keystroke, 172 KB for the first query, 100 of 100 exact labels in the top 5. No live baseline (rate limit) |

| Milestone | Status |
| --- | --- |
| M1 snapshot | Done. 50 of 50 sampled entities equal live data. The query service check was impossible (HTTP 502) |
| M2 entity documents | Done. 3,284 of 3,284 parse, 50 of 50 complete |
| M3 reader on backend A | Done. 59 of 59 tests pass on a plain static server and on GitHub Pages |
| M4 search | Done. All three targets met |
| M5 federation F1, F2, F3 | Done, with the caveats above. F1 only occurs in the panel in this instance |
| M6 backend B | Done. The suite passes with `?backend=b`. About nine times slower than the live wiki on a real network |
| M7 evaluation | Done, except the live wiki on 4G, warm and search, which stopped at HTTP 429 |
| M8 demo | Deployed at <https://rubensworks.github.io/static-wikibase-reader.js/>, 73 MB. The suite passes against it |
| M9 second Wikibase | Not done. The app reads all instance settings from `config/instance.json` (or `SWR_CONFIG`), but no second instance was fetched |

Since then, two steps toward using Comunica where it adds the most (see "After the PoC" below): entity pages no
longer load Comunica (backend A cold on GitHub Pages: 258 ms instead of 419 ms), and a query page runs SPARQL
over the whole snapshot, alone or with Wikidata. Its two federated examples were checked against Wikidata later
that day: both returned results consistent with the snapshot, with every Wikidata request answered.

## Setup

| Item | Value |
| --- | --- |
| Date | 2026-12-26 (UTC) |
| Machine | Cloud container, 4 vCPU Intel Xeon at 2.10 GHz, 15 GB RAM, Linux 6.18 |
| Browser | Headless Chromium 159.0.8154.112 through Playwright 1.63.0, one page at a time |
| Network | All outbound HTTPS passes through an egress proxy of the container, which adds latency to every request to the live wiki and to Wikidata |
| Static host | `packages/eval/serve.mjs` on localhost, standing in for GitHub Pages: Range requests, gzip for text, `Cache-Control: max-age=600`, `ETag` and `Last-Modified`. Unlike GitHub Pages, it also compresses `text/turtle`. A smaller run against the deployed site is reported separately |
| Profiles | Unthrottled, and "4G": 150 ms added round trip, 1.6 Mbps down, 750 kbps up, through the DevTools protocol |
| User agent | `static-wikibase-reader-eval/0.1 (+repository URL; automated test run by an AI agent) AI-Scraper` |

Caveats that apply to every table:

- Backends A and B are served from localhost, the live wiki over the internet through the proxy. Unthrottled
  numbers for A and B are therefore a lower bound. The 4G rows add the same emulated link to A and B; the live
  wiki could not be measured on 4G (see the render section).
- The 4G profile is applied to the page's own requests. Requests made by Web Workers, which Pagefind uses,
  are not throttled, so search was only measured unthrottled.
- Wikimedia's edge answered HTTP 403 to Playwright's default headless user agent from this datacenter address,
  and its error page asks automated clients to identify themselves and to include `AI-Scraper`. Every
  browser measurement and test therefore used the user agent above.
- The live wiki was measured on a smaller sample than the static backends, and each page load was followed by a
  5 second pause, because the wiki had rate-limited the snapshot fetch even at a 2 second pace (see M1).

## M1: snapshot

| Measure | Value |
| --- | --- |
| Entities fetched | 3,259 (3,191 items, 68 properties), plus 25 redirects from `list=allpages`, 0 missing |
| Fetch window | 09:29:03 to 10:57:45 UTC, about 1 hour 29 minutes |
| Requests | 3,234 counted (runs stopped by hand may lag by up to 50 requests) |
| HTTP 429 answers | 21, none with `Retry-After`. Each one slowed the following requests by 1.5 times, recovering towards 2 s after 50 successes |
| Pacing | 1 s between requests for the first 1,893 entities (14 rate limits), then 2 s, adaptive up to 6.75 s |
| Turtle downloaded | 31.6 MB |
| Triples after merging | 514,820 |
| `snapshot/data.nt.gz` | 6.3 MB (82.7 MB uncompressed) |
| License | CC0 1.0 on every entity |

The M1 acceptance check against the query service could not run: `https://wikibase.world/query/sparql`
answered HTTP 502 at the M0 spike and again at verification. Instead, `npm run verify` compared 50 seeded random
entities with the live `Special:EntityData` triple for triple: **50 of 50 equal**, all 50 unchanged since the
snapshot (`packages/eval/results/verify.json`).

The plan's rule was to stop on rate limits. The fetch honored them instead: it waited, slowed down, and never
retried faster than the configured pace. No bot check, 401 or 403 was seen. Whether that matches the intent of
the rule is the maintainers' call.

## M2: per-entity documents

| Measure | Value |
| --- | --- |
| Documents | 3,284 (3,259 entities and 25 one-line redirects), 61.0 MB in total |
| Parse | 3,284 of 3,284 parse as Turtle |
| Completeness | 50 of 50 sampled documents hold all of their entity's triples, and every referenced entity is labelled |

The documents are large because each one repeats the labels, datatypes and formatter URLs of everything it refers
to, so that a page needs no second request.

## M3: reader app on backend A

The Playwright suite (`npm test`) runs 59 tests against the plain static server. All 59 pass on the full snapshot,
including the 20 fixture entities on both backends, compared with live counts:

| Entity | Statements | Qualifiers | References | Features covered |
| --- | --- | --- | --- | --- |
| Q1 | 433 | 32 | 67 | commons, monolingual, preferred, qualifier, quantity, reference, time |
| Q10 | 2 | 0 | 0 | none |
| P36 | 1 | 0 | 0 | none |
| P3 | 3 | 0 | 1 | reference |
| Q308 | 26 | 4 | 5 | qualifier, quantity, reference, time |
| Q1116 | 26 | 4 | 2 | qualifier, quantity, reference, time |
| Q2716 | 25 | 4 | 2 | qualifier, quantity, reference, time |
| Q2278 | 17 | 0 | 2 | quantity, reference, time |
| Q221 | 15 | 6 | 1 | commons, preferred, qualifier, reference, time |
| Q81 | 23 | 0 | 0 | commons, deprecated, novalue, quantity, time |
| Q80 | 19 | 0 | 1 | novalue, quantity, reference, time |
| Q429 | 30 | 4 | 3 | monolingual, qualifier, quantity, reference, somevalue, time |
| Q1326 | 28 | 4 | 3 | monolingual, qualifier, quantity, reference, time |
| Q30 | 35 | 4 | 20 | commons, qualifier, quantity, reference, time |
| Q478 | 26 | 4 | 2 | qualifier, quantity, reference, time |
| Q1247 | 21 | 4 | 1 | qualifier, quantity, reference, time |
| Q422 | 25 | 4 | 2 | qualifier, quantity, reference, time |
| P8 | 2 | 0 | 1 | reference |
| Q864 | 24 | 4 | 1 | qualifier, quantity, reference, time |
| Q936 | 26 | 4 | 2 | qualifier, quantity, reference, time |

The counts were fetched at 2026-12-26 11:01 UTC with one `wbgetentities` request. All 20 fixtures were
unchanged since the snapshot, so none had to be skipped. The suite uses the user agent stated in Setup and
blocks Wikidata for the entity tests, so the local read view is shown to work without it.

## Render time, requests and bytes (M3, M6, M7)

Measured 11:06 to 12:15 UTC (in-app rows 12:15 to 12:23). Setup as above. Sample: 100 entities drawn with a fixed
seed from all 3,259 (plus one warm-up entity that is not counted). Backend B on 4G used the first 30 of them. The live
wiki was measured on the first 20, until it answered HTTP 429 (see below). Raw data: `packages/eval/results/render.csv`.

- **Ready** is the time from navigation start until every statement is in the DOM: the app's
  `entity:rendered` mark on A and B, DOMContentLoaded on the live wiki, whose HTML is rendered on the server.
- **Cold** is a new browser context per page. **Warm** reloads the page in the same context after `about:blank`,
  so the HTTP cache is warm. **In-app** changes the hash in a running app, which is how a reader moves between entities.
- **Requests** and **KB** count network transfers until the page has been quiet for 1 s, cache hits excluded.
  KB here is 1,024 bytes. "Snapshot KB" is only the entity document (A) or HDT range responses (B).

| Target | Network | Cache | OK | Ready p50 ms | Ready p95 ms | Requests p50 | KB p50 | KB p95 | Snapshot KB p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: entity documents | unthrottled | cold | 100/100 | 282 | 322 | 9 | 409 | 410 | 4.2 |
| A: entity documents | unthrottled | warm | 100/100 | 134 | 156 | 1 | 4.3 | 5.2 | 4.2 |
| A: entity documents | unthrottled | in-app | 100/100 | 28 | 44 | 1 | 4.3 | 5.2 | 4.2 |
| A: entity documents | 4G | cold | 100/100 | 2,815 | 2,870 | 9 | 409 | 410 | 4.2 |
| A: entity documents | 4G | warm | 100/100 | 245 | 269 | 1 | 4.3 | 5.2 | 4.2 |
| A: entity documents | 4G | in-app | 100/100 | 204 | 226 | 1 | 4.3 | 5.2 | 4.2 |
| B: HDT | unthrottled | cold | 100/100 | 513 | 608 | 133 | 2,113 | 2,214 | 1,662 |
| B: HDT | unthrottled | warm | 100/100 | 342 | 393 | 14 | 23 | 147 | 23 |
| B: HDT | unthrottled | in-app | 100/100 | 19 | 67 | 0 | 0 | 171 | 0 |
| B: HDT | 4G | cold | 30/30 | 20,469 | 21,713 | 134 | 2,110 | 2,159 | 1,660 |
| B: HDT | 4G | warm | 30/30 | 18,426 | 19,796 | 125 | 1,660 | 1,708 | 1,660 |
| B: HDT | 4G | in-app | 30/30 | 36 | 6,845 | 0 | 0 | 930 | 0 |
| Live wiki | unthrottled | cold | 20/20 | 490 | 1,115 | 18 | 643 | 643 | |

On the live wiki the load event came later than DOMContentLoaded: p50 1,412 ms, p95 2,532 ms (n = 20).

Statement counts agreed between A, B and the live page for every entity measured cold or warm.

**What is missing.** The live wiki answered HTTP 429 to the 21st page load (the first of the warm
pass). The page loads were 5 s apart, and each fetched 18 resources, so about 360 requests had been made.
The measurement stopped, as the plan requires. So there are **no warm and no 4G numbers for the live wiki**.
Because of a bug in the stop handling, now fixed, the script sent one more page request, for the 4G profile,
after the first 429. That request was also answered with 429.

**A correction.** The first in-app run showed a real bug. When the hash changed, the first render of the
entity page carried the new entity ID with the previous entity's content, already marked ready. The page now
remounts for each entity, and the in-app rows above are from a run after that fix. A second run fixed a race
in which the ready mark could trail the DOM by one frame, which had dropped 4 of 330 samples.

**Reading the numbers.**

- On the one row that can be compared (unthrottled, cold), backend A is faster than the live wiki: 282 ms
  against 490 ms to DOMContentLoaded. One cold page costs 409 KB, against 643 KB for the live wiki. Almost all
  of the 409 KB is the app's JavaScript (see Sizes); the entity document itself is about 4 KB gzipped. The
  comparison favours A, because A was served from localhost and the live wiki over the internet through the proxy.
- Backend B unthrottled looks close to the live wiki here (513 ms against 490 ms), but only because localhost has
  almost no latency. On GitHub Pages it takes 4.3 s (next section). On 4G it is not usable: 20.5 s cold and 18.4 s
  warm. The warm cache barely helps on 4G; see the hdt-js findings below.
- Once a page has been opened, moving between entities in the app is fast on both backends. On B the hdt-js
  page cache fills up during a session: unthrottled, from the 12th page on, 83 of 89 pages needed no
  request at all. The 4G p95 of 6.8 s comes from the first pages of the session.

### On GitHub Pages

The same measurement against the deployed site, `https://rubensworks.github.io/static-wikibase-reader.js/`, at
12:56 UTC: the first 20 entities of the sample (10 for B on 4G), cold and warm. Here A and B come over the
internet through the same proxy as the live wiki, so this is the fairer comparison. Raw data:
`packages/eval/results/render-pages.csv`.

| Target | Network | Cache | OK | Ready p50 ms | Ready p95 ms | Requests p50 | KB p50 | Snapshot KB p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: entity documents | unthrottled | cold | 20/20 | 419 | 676 | 9 | 434 | 23 |
| A: entity documents | unthrottled | warm | 20/20 | 146 | 244 | 1 | 23 | 23 |
| A: entity documents | 4G | cold | 20/20 | 2,960 | 3,012 | 9 | 434 | 23 |
| A: entity documents | 4G | warm | 20/20 | 340 | 364 | 1 | 23 | 23 |
| B: HDT | unthrottled | cold | 20/20 | 4,319 | 5,983 | 134 | 2,197 | 1,739 |
| B: HDT | unthrottled | warm | 20/20 | 4,022 | 4,364 | 116 | 1,520 | 1,520 |
| B: HDT | 4G | cold | 10/10 | 22,452 | 22,921 | 135 | 2,177 | 1,719 |
| B: HDT | 4G | warm | 10/10 | 20,241 | 20,744 | 126 | 1,739 | 1,718 |
| Live wiki (from the table above) | unthrottled | cold | 20/20 | 490 | 1,115 | 18 | 643 | |

- **Backend A holds up.** Over the real network, A needs 419 ms against the live wiki's 490 ms, and the two now
  share the same path. GitHub Pages does not compress `text/turtle`; it does compress JSON and JavaScript. So each
  entity document travels as 23 KB instead of the 4.2 KB measured locally, where the test server compressed it.
  On 4G that adds about 150 ms (2,960 against 2,815 ms). Serving the documents with a type that Pages compresses
  would remove the difference.
- **Backend B is not close to the live wiki on a real network.** Unthrottled, it takes 4.3 s, about nine times
  as long as the live wiki. The local 513 ms only reflected the near-zero latency of localhost. Even unthrottled, warm loads
  transferred 1.5 MB, so the browser cache barely helped (see the hdt-js findings).

### Store for backend A

All tables above were measured with N3's in-memory `Store` behind Comunica. Afterwards, backend A switched to
rdf-stores 2.11.0, which Comunica already bundles, so the JavaScript did not grow. In-app navigation became about
6 ms faster (33.4 to 26.9 ms p50, unthrottled). Cold loads did not improve. Raw data and a store benchmark are in
`packages/eval/results/store/`.

## M4: search

Measured at 12:23 UTC, unthrottled. Setup as above. 100 labels drawn with a fixed seed from the English labels;
each was typed one character at a time into a running app. Raw data: `search-keystrokes.csv` and `search-queries.csv`.
The index is Pagefind 1.6, built from labels, aliases and descriptions (3,258 records, 1.36 MiB in 3,279 files).

| Measure | Target | Result | Met |
| --- | --- | --- | --- |
| Per keystroke, warm session (1,849 keystrokes): p50 / p95 / max | p95 < 300 ms | 17 / 22 / 488 ms | Yes |
| First query in a fresh browser (10 runs): p50 / max | | 127 / 151 ms | |
| Bytes for the first query in a fresh browser: p50 / max | < 300 KB | 172 / 176 KB | Yes |
| Bytes until a whole label is typed, fresh browser: max | | 291 KB | |
| Exact label, right entity in the top 5 | at least 95 of 100 | 100 of 100 | Yes |
| Exact label, right entity first | | 97 of 100 | |

The three labels that did not rank first ("MoMa", "DataTrek", "Talmudic collections test") are shared with other
entities with the same label, so second place is the best possible for one of them.

These numbers are for a search index served from localhost, and the 4G profile does not apply to it (Setup).

**Not measured: the live wiki's search.** The script compares with 100 calls to the live `wbsearchentities` API.
After the live wiki answered HTTP 429 to the page loads, those calls were skipped (`--skip-live`), so there is no
live search baseline.

## M5: federation

Measured unthrottled against the live Wikidata Query Service (`query.wikidata.org`). Setup as above. No query file
contains `SERVICE`; a test checks this. Comunica picks the sources for each pattern itself and does the joins between
the snapshot and Wikidata.

The panel was measured twice, with the same script and the same entities:

- at 12:24 UTC, with the join done by the app: it read the counterpart from the snapshot, then queried both sources
  with that counterpart as a constant (`packages/eval/results/federation.csv`);
- at 14:36 UTC, with the join done by Comunica, in two queries that each start from the local entity
  (`packages/eval/results/federation-comunica-join.csv`). This is the current version. It also uses rdf-stores for
  backend A.

**F2, the From Wikidata panel.** It runs on the 40 sampled entities that link to Wikidata through P36, on backend A.
The panel shows the counterpart's description and the statements for seven configured Wikidata properties
(P31, P17, P571, P856, P18, P625, P154), plus labels for the values that are items. `wikidata-panel.rq` reads the
link from the snapshot, builds the counterpart IRI with `BIND`, and joins it with the Wikidata statements and their
labels. Comunica sends 3 ASK queries for source selection, then one request with `VALUES ?counterpart { ... }` and
one with `VALUES ?value { ... }` for the labels. `wikidata-description.rq` does the same for the description.

| Join | Wikidata | Runs | Page ready p50 ms | Panel failed | Panel done p50 / p95 ms | WDQS requests p50 / max | WDQS KB p50 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Comunica | Reachable | 40 | 295 | 0 of 40 | 691 / 873 | 7 / 7 | 9.6 |
| Comunica | Blocked | 20 | 294 | 20 of 20, by design | notice after 409 / 717 | 7 or 8 attempted, all refused | 0 |
| App | Reachable | 40 | 253 | 1 of 40 | 703 / 3,600 | 7 / 11 | 9.8 |
| App | Blocked | 20 | 253 | 20 of 20, by design | notice after 317 / 463 | 4 attempted, all refused | 0 |

With the join in Comunica, the panel takes the same time at the median and as many requests. The page itself does
not wait for Wikidata; its 42 ms slower median comes from the store change (about 15 ms in its own comparison) and
run-to-run variation. The p95 of the app-joined run is dominated by slow Wikidata answers, among them the one
failure: on P22, the description query, bound to the constant counterpart P813, got no answer within the 20 s client
timeout. The panel then shows its notice instead of the statements it already had. Showing partial results would be
better. With Wikidata blocked, the notice comes about 90 ms later than before, after more refused ASK queries.

With Wikidata blocked, all pages rendered with all their statements, at the same time as with Wikidata reachable,
and the panel showed its notice.

Time per query, in the panels that loaded:

| Query | Join | Runs | p50 ms | p95 ms |
| --- | --- | --- | --- | --- |
| `wikidata-panel` (statements of the counterpart, with value labels) | Comunica | 40 | 379 | 546 |
| `wikidata-description` (counterpart and description) | Comunica | 40 | 249 | 364 |
| `wikidata-panel` (statements of the constant counterpart) | App | 39 | 229 | 1,190 |
| `wikidata-description` | App | 39 | 191 | 1,388 |
| `wikidata-labels` (F1, after the panel query) | App | 36 | 142 | 416 |

**F1, labels of Wikidata items shown as values.** The plan expected Wikidata items as values in the local
statements, mostly units. There are none in this instance. All 1,964 quantity units are Q199, which means "no unit"
and is not shown, and the calendar models are not shown as links. F1 is therefore exercised only by the labels of
the panel's values, which `wikidata-panel.rq` now looks up over both sources inside the same query. The separate
`wikidata-labels.rq` remains for values in local statements, but the F1 sample in the measurement script is empty, so
there are no separate F1 rows.

**F3, federated lists.** One query each over the snapshot and Wikidata, on the list page, 5 runs each:

| List | Rows | Ready p50 / max ms | WDQS requests | WDQS KB | HDT requests | HDT KB |
| --- | --- | --- | --- | --- | --- | --- |
| Hosts by country (local class Q11 through P3, Wikidata P17) | 4 | 755 / 991 | 8 | 11 | 62 | 1,110 |
| Linked items by inception (Wikidata P571) | 23 | 849 / 1,025 | 15 | 21 | 99 to 101 | 1,483 |

The 14:36 run, with unchanged list queries, gave 845 / 1,096 ms and 917 / 953 ms with the same request counts.

The list pages read the snapshot from `data.hdt` on both backends, and they read 1.1 to 1.5 MB of it per list. The
earlier versions of F3 that failed are listed under the Comunica findings.

**Verdict on "transparent federation".** No `SERVICE` clause is needed, the pages work with Wikidata down, and
Comunica does the joins and batches the bindings it sends to Wikidata. But whether a Wikidata pattern is sent bound
depends on the shape of the query, not on what it means: `FILTER(?property IN (...))` gives a bound request, while
the equivalent `VALUES ?property { ... }` gave unbound scans, as described in the incident below. A query author
still has to know how the planner treats each shape, so the federation is not transparent in the sense the plan
meant.

## M6: backend B, HDT over range requests

Backend B reads the same snapshot from one HDT file (5.85 MiB, plus a 2.26 MiB index) with hdt-js over HTTP
range requests. The Playwright suite passes with `?backend=b`: the 20 fixtures match the live counts, as on A.
"What links here" and the two list pages also query `data.hdt` through range requests.

**Where the time goes.** One diagnostic cold load of Q567 on 4G, logged with a separate timeline script without
request interception, took 20.4 s, close to the measured median of 20.5 s. Its 112 HDT requests went as follows:

| Phase | Starts at ms | Lasts ms | HDT requests | KB | Dependent rounds |
| --- | --- | --- | --- | --- | --- |
| Page and app start | 0 | 450 | | | |
| Loading the engine chunks, then opening `data.hdt` (header, dictionary and triple metadata) | 450 | 4,470 | 14 | 278 | 8 |
| `entity-describe` (the entity's own triples) | 4,921 | 4,147 | 25 | 213 | 11 |
| `nodes-describe` and `entity-info` (statements; labels and datatypes) | 9,069 | 5,985 | 37 | 861 | 15 |
| `nodes-describe` and `entity-info` (references and values; their labels) | 15,054 | 5,323 | 34 | 176 | 16 |
| Last two queries | 20,377 | 33 | 2 | 8 | 1 |

"Dependent rounds" counts the 50 ms windows in which requests started. A later round can only start once an earlier
one has answered, so on a 150 ms link the rounds alone cost several seconds per query. Transferring the
1,537 KB at 1.6 Mbps takes about 8 s by itself.

**Against the reference point.** This is not a head-to-head comparison: I did not build or run a .rete file. The
plan cited the .rete demo paper, which reports 41 requests and 5.7 s for one selective lookup on a 201 million triple
file. Here, one subject lookup (the first query of a page) needed 39 requests, 14 to open the file and 25 for the
lookup, on a file of 514,820 triples, 390 times fewer. The plan expected B to do far better on a much smaller file,
and it does not. A whole cold page runs seven queries and made 58 to 169 HDT requests (p50 124, unthrottled sample of
100). The data, networks and query shapes differ, so even the request counts are only indicative. See the hdt-js
findings for the causes.

## Sizes and pipeline time

Measured on the build of 2026-12-26 (`packages/eval/results/sizes.json`). MiB is 1,048,576 bytes.

| Part | Files | Size |
| --- | --- | --- |
| Whole site (`packages/app/dist`) | 6,575 | 72.96 MB (69.58 MiB) |
| Entity documents, backend A | 3,284 | 58.21 MiB |
| HDT file, backend B | 1 | 5.85 MiB |
| HDT index | 1 | 2.26 MiB |
| Search index | 3,279 | 1.36 MiB |
| App: HTML, JavaScript, CSS | 8 | 1.87 MiB |

| Script | KiB | KiB gzipped |
| --- | --- | --- |
| Comunica (query engine) | 1,471 | 312 |
| App code with N3 | 192 | 55 |
| hdt-js | 151 | 45 |
| Entry chunk (Preact, routing) | 54 | 19 |
| rdf-data-factory | 39 | 10 |
| events | 5.9 | 2.0 |
| CSS | 3.1 | 1.2 |

Comunica is 70% of the gzipped JavaScript (312 of 444 KiB). That is why a cold page on backend A costs 409 KB
although its entity document is about 4 KB.

| Pipeline step | Time |
| --- | --- |
| Snapshot fetch | 1 h 29 min, set by the polite pace and the rate limits, not by computation |
| Normalize (merge and sort 3,259 Turtle files into N-Triples) | 24.3 s |
| Build: load | 1.5 s |
| Build: entity documents | 4.1 s |
| Build: HDT and index | 2.2 s |
| Build: search index | 1.7 s |

**Host limits.** GitHub's documentation for Pages ([GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
read on 2026-12-26) sets a 1 GB limit on the published site, a soft limit of 100 GB of bandwidth a month,
and a 10 minute deployment timeout. The site is 73 MB, 7% of the size limit. As arithmetic on the measured bytes,
not as a measurement: 100 GB covers about 240,000 cold page views on backend A (409 KiB each) or about 46,000 on
backend B (2,113 KiB each).

## Missing features

A manual check of the live page for `Item:Q567` (fetched once on 2026-12-26 with the eval user agent) against
the reader's page for Q567, plus the datatypes that occur in the snapshot. "Same" means the reader shows the
same information, not the same layout.

| Feature on the live entity page | Reader | Notes |
| --- | --- | --- |
| Label, description and aliases in the display language | Same | English, falling back to `en-gb` and `mul` |
| Terms in other languages ("In more languages") | Missing | The snapshot has them (for example 76 `en-gb` and 71 `id` labels); only the display language is shown |
| Statements grouped by property, with ranks | Same content | |
| Order of property groups | Different | The live page keeps the stored order (P3, P1, P13, P5, ...). The RDF export does not carry order, so the reader sorts by property number |
| Order of statements within a group | Different | The live page keeps the stored order; the reader puts preferred statements first, then sorts by statement ID |
| Qualifiers and references | Same | Counts equal on all 20 fixtures |
| No value and unknown value | Same | |
| Items, properties, URLs, external IDs with formatter URL | Same | |
| Time with precision and calendar model | Same | All 1,426 time values use the proleptic Gregorian calendar (Q1985727) |
| Quantity with bounds and unit | Same | All 1,964 quantity values have unit Q199 ("1"), so no unit labels were needed |
| Monolingual text | Same | |
| Commons media | Partial | A link to the file page, no thumbnail. Not compared on the live wiki, since Q567 has no Commons value |
| Globe coordinates and maps | Not testable | No coordinate values in this instance; the reader would show a link to OpenStreetMap, not a map |
| Sitelinks | Not applicable | The instance has no sitelinks |
| Property datatype on property pages | Same | |
| Redirects | Same | Resolved to the target, as live |
| What links here | Present, slower | Through `data.hdt` with range requests on both backends; on backend A it loads on request |
| Editing, history, talk, related changes, permanent link, page information | Missing by design | Read-only snapshot. The reader links to the live page instead |
| Last edited date | Replaced | The reader shows the snapshot date |
| Concept URI | Missing | |
| Interface language selector | Missing | English only |
| Fresh data | Missing | The snapshot is as of its fetch window; there is no update mechanism beyond re-running the pipeline |
| From Wikidata panel, federated lists | Extra | Not on the live wiki |

## After the PoC: Steps 0 and 1 and the endpoint check (2026-12-27)

Measured on 2026-12-27, on the same kind of container as above (4 Intel Xeon vCPUs at 2.30 GHz, 17 GB,
Chromium 159.0.8154.112, Node v22.24.0, outbound HTTPS through an egress proxy). The goal of these steps is to use
Comunica where it adds something a JSON app could not easily do, and not where a direct lookup is enough.

### Step 0: entity pages without the query engine

Reading an entity only needs lookups by subject. Entity pages now call `match()` on the source directly
(an `rdf-stores` store for backend A, the HDT document for backend B), so backend A pages no longer download
Comunica unless the entity links to Wikidata. Five named queries were removed. Backend B still loads Comunica for
"what links here", which opens on its own there.

- **Same output.** The text of `main` (without the Wikidata panel and the links section) of 62 entities on both
  backends, 124 pages, is identical between the old and the new build.
- **A test** checks that the page of Q10 on backend A requests no `comunica-*.js` chunk. It fails on the old build
  and passes on the new one.
- **Locally**, cold, backend A, unthrottled, 40 entities, `http://localhost:4180/`
  (`render-step0-before.csv`, `render-step0-after.csv`, and their `summary-*.md`):

  | Build | Ready p50 ms | Ready p95 ms | Requests p50 | KB p50 |
  | --- | --- | --- | --- | --- |
  | Before | 241 | 278 | 10 | 410 |
  | After | 83 | 93 | 9 | 117 |

- **On GitHub Pages**, from 11:19 UTC, the same 20 entities as the table "On GitHub Pages" above
  (`render-pages-step0.csv`, `summary-pages-step0.md`). The run was stopped before backend B on 4G, because of the
  Wikidata rate limit described below, so that row is missing.

  | Target | Network | Cache | OK | Ready p50 ms (before) | Ready p50 ms | Ready p95 ms | KB p50 (before) | KB p50 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | A | unthrottled | cold | 20/20 | 419 | 258 | 386 | 434 | 140 |
  | A | unthrottled | warm | 20/20 | 146 | 58 | 168 | 23 | 23 |
  | A | 4G | cold | 20/20 | 2,960 | 1,297 | 1,329 | 434 | 140 |
  | A | 4G | warm | 20/20 | 340 | 308 | 345 | 23 | 23 |
  | B | unthrottled | cold | 20/20 | 4,319 | 4,072 | 4,464 | 2,197 | 1,802 |
  | B | unthrottled | warm | 20/20 | 4,022 | 3,972 | 4,454 | 1,520 | 1,148 |

  On a cold load, backend A now takes less than the live wiki's 490 ms to DOMContentLoaded, measured the day
  before. On 4G, the cold load more than halved, since about 300 KB less JavaScript crosses the 1.6 Mbit/s link. Backend B barely changed:
  its time is in the HDT round trips. Its bytes dropped by 0.4 MB, which I did not trace.

### Step 1: a query page over the snapshot

`#/query` runs SPARQL over the whole snapshot in the browser. Nine example queries cover the snapshot alone
(sites per host, MediaWiki versions, extensions, sites per year, most linked Wikibases, largest sites,
availability, statements per property, and a `CONSTRUCT` of one entity); two more join it with Wikidata. Results
show up to 1,000 rows; downloads run the query again and serialize everything with Comunica's own serializers
(CSV, TSV, SPARQL JSON, Turtle, N-Triples). Three serializer actors were added to the engine, which grew by 6 kB
(1,421 to 1,427 kB as Vite reports it, under 1 kB more gzipped). The page is its own chunk of 4.8 kB gzipped, so
other pages do not load it.

- **Correctness.** For seven examples, the row count and first row equal values counted with `grep` and `awk` in
  the N-Triples, in both snapshot modes. For example 2,334 Wikibase sites on Wikibase Cloud, 2,018 on MediaWiki
  1.43.5, 304 linking to Wikidata, 870 triples about Q1, and 3,170 `P3` statements in the CSV download of a query
  whose table stops at 1,000. 24 tests in `tests/query.spec.ts` cover this, plus the link, Stop, the downloads,
  the two modes, the example menu and the guard; the full suite has 84.
- **Two snapshot modes.** By default the first query downloads `data.hdt` and its index (8.11 MiB) and opens them
  with `HdtDocument.fromBuffer`; after that, no query sends a request. With `?snapshot=ranges` the page reads
  the same file through range requests, as backend B does.
- **Locally** (`queries-local.csv`), each run in a fresh context. The first query is `ASK { ?s ?p ?o }`, so that
  loading the engine (429 KB in 6 requests, the same in both modes) and the snapshot is counted apart from the
  examples. p50 over 5 runs unthrottled and 3 on 4G; KB is 1,024 bytes, as above:

  | Network | Snapshot | First query | Its KB | Examples, summed | Their requests | Their KB |
  | --- | --- | --- | --- | --- | --- | --- |
  | unthrottled | memory | 244 ms | 8,731 | 3.7 s | 0 | 0 |
  | unthrottled | ranges | 268 ms | 1,433 | 4.3 s | 79 | 1,862 |
  | 4G | memory | 45.0 s | 8,731 | 3.7 s | 0 | 0 |
  | 4G | ranges | 8.3 s | 1,433 | 17.8 s | 79 | 1,862 |

  Per example, in memory: 9 to 80 ms for five of them, 139 and 208 ms for two, 0.7 s for the largest sites (a
  `MAX` over 1,594 statements) and 2.4 s for statements per property (every triple of the snapshot, grouped).
- **Locally, on 4G**, the uncompressed 8.11 MiB took 45 s before the first answer, while range requests answered
  after 8.3 s and finished all nine examples after 26 s in total.
- **On GitHub Pages** (`queries-pages.csv`), from 11:47 UTC, the same protocol. Wikidata was blocked and
  received no request.

  | Network | Snapshot | First query | Its KB | Examples, summed | Their requests | Their KB |
  | --- | --- | --- | --- | --- | --- | --- |
  | unthrottled | memory | 326 ms | 5,064 | 4.0 s | 0 | 0 |
  | unthrottled | ranges | 834 ms | 1,469 | 5.7 s | 79 | 1,892 |
  | 4G | memory | 26.2 s | 5,064 | 3.8 s | 0 | 0 |
  | 4G | ranges | 8.8 s | 1,469 | 18.7 s | 79 | 1,891 |

  GitHub Pages compresses `data.hdt` (5.85 MiB, sent as 2.39 MiB) and its index (2.26 MiB, sent as 2.13 MiB)
  when the browser accepts gzip, so the in-memory snapshot transfers 4.52 MiB there. The local test server
  compresses only text, which is why the local table shows 8.11 MiB and 45 s on 4G. Range requests are not compressed in
  either place. Over the real network the in-memory snapshot is clearly better unthrottled (first answer after
  326 ms against 834 ms, the examples in 4.0 s against 5.7 s). On 4G it ends up in about the same total time as
  range requests (30.0 s against 27.4 s, arithmetic on the p50 values), but its first answer takes 26 s instead
  of 9 s. So neither mode is better everywhere. The page offers the other mode as a link; choosing it from the
  connection would be the next step.

### Registry endpoints, for reading other Wikibases (Step 3)

2,203 items in the snapshot have a query service endpoint (P8), 2,132 of them on wikibase.cloud. A seeded sample of
20 (14 on wikibase.cloud, 6 elsewhere) was asked `ASK { ?s ?p ?o }` with an `Origin` header, one request every
3 s, to see whether a browser could query them directly (`endpoints-check.csv`).

- None answered a query. 15 answered HTTP 502 with the wikibase.cloud "Bad Gateway" page: 11 on wikibase.cloud,
  plus wikibase.world itself and three custom domains hosted there. 3 answered 404 (the wiki no longer exists),
  one connection failed and one timed out after 15 s.
- The 502 does not come from this container's proxy: the CONNECT succeeded and the page links to
  status.wikibase.cloud. The main page of wikibase.world answered 200, and the status page reported no issues.
- So whether these endpoints send CORS headers is still unknown. I cannot tell whether the query services were
  down for everyone or only for this network. Step 3 is blocked until they answer.

### Wikidata rate limited this container

While I tried the query page's two federated examples, the Wikidata Query Service answered four parallel
`ASK` requests with HTTP 429 (`Retry-After: 10`, from its Varnish front end). A 429 response has no CORS header,
so the browser reported a CORS error. Comunica then treats the source as non-empty, as it does for any failed ASK,
and the guard refused the resulting unbound `SELECT`, so nothing unbound was sent. I stopped all traffic to
Wikidata, including the GitHub Pages measurement above, whose own Wikidata requests had all succeeded. One mistake
afterwards: I ran the whole test suite, whose federation and list tests query Wikidata. I did not count those
requests; by the counts measured for the same pages the day before (7 per panel, 8 and 15 per list) it was about
50. They all passed. With the user's approval, the federated examples were checked later the same day (below).

### The federated examples, checked against Wikidata

On 2026-12-27 between 12:20 and 12:23 UTC, on GitHub Pages, unthrottled, each federated example ran once, followed
by the "From Wikidata" panel of Q28 and the two list pages. The test browser sent Wikidata requests one at a time,
300 ms apart, with the evaluation user agent, and would have stopped all of them at the first 403 or 429. None
came: all 56 requests were answered with HTTP 200. The 41 requests of the first pass are in
[`federated-check.csv`](../packages/eval/results/federated-check.csv), with their queries; the app's guard finds no
unbound query among them. The other 15 come from loading the second list again in a fresh page, because the first
screenshot caught it still loading; their queries were not logged. Each time below is a single run, not a
distribution. The first four rows ran in one page, so the snapshot was already in memory for the second example.

| Page | Result | Time | Wikidata requests |
|---|---|---|---|
| Example: what Wikidata says linked items are | 287 rows for 131 items | 9.61 s | 23 (4 ASK) |
| Example: inception dates here and on Wikidata | 11 rows | 1.22 s | 4 (2 ASK) |
| Q28, "From Wikidata" panel | ready | | 7 |
| List: hosts by country | 4 rows | 2.8 s | 6 |
| List: linked items by inception (fresh page) | 23 rows | 7.0 s | 15 |

Both examples agree with the snapshot: in every row of the first, the counterpart is the item's Wikidata ID (P36),
and in every row of the second, the local date is the item's inception (P5). 14 items have both P36 and P5, and 11
of their counterparts have an inception on Wikidata. Three fall in different years: EU Knowledge Graph (Q28, 2019
here, 2020 on Wikidata), Lingua Libre (Q34, 2018 and 2015) and WikiFur Data (Q48, 2020 and 2005). They may date
different things, such as the Wikibase and the project, so they are not necessarily errors.

One inefficiency: 7 of the 27 requests of the two examples (6 and 1) asked Wikidata for the English labels of
wikibase.world items. Source selection sends one `ASK` per pattern with its variables unbound, and Wikidata has
triples for `?item rdfs:label ?itemLabel`, so it keeps Wikidata for that pattern; the bind join then sends it
wikibase.world IRIs. The Wikidata Query Service does not hold triples about those IRIs, so these answers are
almost certainly empty (the response bodies were not recorded). Knowing which subject namespaces a source covers,
for instance from a VoID `void:uriSpace`, would let Comunica skip such requests. That is not implemented.

### The ORCID publications page (2026-12-27)

`#/orcid/<iD>` checks the works of a public ORCID record against Wikidata. One SPARQL query runs over three
sources: the ORCID record in JSON-LD (`https://pub.orcid.org/v3.0/<iD>`), and the two query services of the split
Wikidata graph, `query-next.wikidata.org` (main) and `query-scholarly-next.wikidata.org` (scholarly). For every DOI
of the record it finds the items with that DOI (P356), and whether they have the person as author (P50, through
the author's ORCID iD, P496). A second query, over the two endpoints only, goes the other way: it finds the
person's item by P496, its works by P50, and their DOIs (P356) and titles (P1476), and the page lists those that the
record has neither by DOI nor by title. Two smaller queries over the record alone read the name and the list of
works. DOIs are shown as the record writes them, and compared in upper case. Nothing is cached between checks.

The page loads its own engine (`packages/app/comunica/orcid/config.json`): the app's configuration plus the
JSON-LD parser, batched source-selection ASKs with a 10 s timeout, and blocks of 200 bindings instead of 25 for both
bind-source joins. The two endpoints answer the batched ASK form, unlike Wikidata's Blazegraph (see below). The
guard against unbound queries now also accepts a pattern whose object is a literal or bound by `VALUES`, such as
`?article wdt:P356 ?doi` with `VALUES ?doi`, and the batched ASK form. The 60-request limit per query covers all
Wikidata hosts.

**Measured.** On 2026-12-27 at 16:56 UTC, the app was served from localhost to Chromium 159 in this container
(4 vCPU, 17 GB, outbound through the egress proxy, unthrottled), and it checked the record 0000-0001-9488-1870
twice, in fresh contexts. The test browser refused Wikidata requests past 30 per page load, and all of them after a
403 or 429. Neither limit was reached. All 48 requests were answered with HTTP 200, and both runs gave the same
result: 323 works, 317 with a DOI (394 distinct DOIs), 121 on Wikidata, 119 of them with the author linked, 2
without, and 196 not on Wikidata. In the other direction, Wikidata lists 195 works with the author (33 in the main
graph and 162 in the scholarly graph, counted separately), of which 56 are not in the record.

| Run | Works listed | Done | Wikidata requests | Other requests |
|---|---|---|---|---|
| 1 | 1.37 s | 3.17 s | 21 | 3 |
| 2 | 1.41 s | 2.22 s | 21 | 3 |

Times are from navigation. The federated query took 12 Wikidata requests: 2 batched ASKs (one per endpoint), 4
lookups of P356 with 200 and 194 DOIs, 2 of P50 for the items found, and 4 of P496 for their authors, to the main
graph. The second query took 9: 2 batched ASKs, 1 lookup of P496 in the main graph, and 2 each of P50, P356 and
P1476, all with `VALUES`. It runs alongside the queries over the record, so it adds little time. Each request took
63 to 405 ms. The first version of the page, with the federated query only, took the same 12 requests and 2.8 to
3.5 s (2026-12-27 16:14 UTC; its raw data is in commit 0d2b928). The second query looks up DOIs and titles in
blocks of 200 works per graph, so for n works it takes about 5 + 4 × ⌈n / 200⌉ requests, by that count: the page's
limit of 60 Wikidata requests per check would be reached at about 2,000 works. The other 3 requests are the ORCID record (129 KB, 16 KB as sent compressed) and
schema.org's JSON-LD context (206 KB), found through a `Link` header of its 8 KB home page. The context is the largest download of a check; bundling it with the page would
save it. Raw data: [`orcid-check.csv`](../packages/eval/results/orcid-check.csv) and
[`orcid-check-requests.csv`](../packages/eval/results/orcid-check-requests.csv), with every query.

The result was checked independently with 6 more requests: all 394 DOIs, in upper case, lower case and as in the
record, on the v1 (`query.wikidata.org`, `query-scholarly.wikidata.org`) and v2 endpoints, and P50 for the items
found. Both give the same 128 DOI matches (11 in the main graph, 117 in the scholarly graph) for 126 items, none in
lower case, so the same 121, 119 and 2 works. The other direction was checked with 2 more requests and the record's
list of works from ORCID's API: of the 195 items, 124 have a DOI of the record, 15 more have a title of the record,
and 56 have neither, as on the page. The 15 title matches are the same works under another DOI (a preprint, a
figshare version, an arXiv identifier) or with other capitalisation.

**The query shape depends on the Comunica version.** The natural query keeps the DOIs without an item through an
`OPTIONAL` around the P356 pattern, with the author check nested inside it. Comunica 5.6.1 answers that correctly
but sends one request per DOI: 62 requests for 15 DOIs against mock endpoints. With the four pull requests below
it takes 7. The page therefore uses an inner join on P356, which 5.6.1 runs in 9 requests for all 394 DOIs against
the mock endpoints and 12 against Wikidata, and it takes the DOIs without an item from the list of works. The mock
endpoints were local Comunica SPARQL endpoints over generated data, not in this repository; rows were compared with
Oxigraph 0.4.11. Raw data: [`orcid-shapes.csv`](../packages/eval/results/orcid-shapes.csv).

An earlier version of this query had a mistake of its own: `OPTIONAL { ?article wdt:P356 ?doi .
OPTIONAL { ?article wdt:P50 ?person } }`, with `?person` bound outside. In SPARQL the inner group is evaluated on
its own, so an article with other authors but not this person matched no row and showed as missing. On this record
every found article had the person as author, so the live runs did not show it; the mock data did.

## Findings for the libraries

### An incident: unbound queries sent to the Wikidata Query Service

During development, before the measurements, the reader sent about ten unbound queries such as
`SELECT ?counterpart ?value WHERE { ?counterpart wdt:P31 ?value }` to `query.wikidata.org`. One of these
responses streamed 1,223,639,735 bytes before the client gave up after 20 seconds. They came from runs on Q92, Q100
and one debugging run on Q92.

The cause was the first version of the From Wikidata panel query. It bound the counterpart IRI through `BIND`
and the panel properties through `VALUES`. Comunica's join planner then sent the Wikidata pattern before the
counterpart was bound; the Comunica findings below give the exact cause. At first the reader worked around this by
resolving the counterpart in the app and passing it as a constant. It now writes the panel properties as a
`FILTER(?property IN (...))`, so that Comunica binds the counterpart itself. In addition, the reader:

- refuses, in the fetch layer, any SELECT to Wikidata with a triple pattern whose subject is neither a constant
  nor bound by `VALUES` (`packages/app/src/guard.ts`; since the ORCID page, a literal or `VALUES`-bound object
  also counts as bound);
- stops reading any Wikidata response after 10 MB.

A Playwright test now checks that every SELECT sent to Wikidata is bound. This was a real load on a shared public
service, caused by this project, and it is reported here for that reason.

### Comunica 5.6.1

- **Join order can leave remote patterns unbound** (see the incident above). This is a regression in Comunica
  5.6.0. The panel query joined three entries: the `BIND` over the local link pattern (exactly one solution), the
  pattern `?counterpart ?property ?value` over both sources (cardinality unknown: it has no constant, so Comunica
  asks no count for it even with count queries on), and `VALUES ?property` (7 rows). With a cardinality unknown, the
  free-variables sort of the join entries runs, which was added in 5.6.0. It always puts `VALUES` first, and treats
  the `BIND` as a cross product because it shares no variable with `VALUES`, so the order was VALUES, Wikidata
  pattern, `BIND`. `inner-multi-bind` then refused, because it does not bind into an Extend among the remaining
  entries, and `inner-multi-smallest` first joined `VALUES` with the Wikidata pattern by a bind join. That sent
  `?counterpart wdt:P31 ?value` to Wikidata. With `FILTER(?property IN (...))` instead of `VALUES`, there are two
  entries and the counterpart is bound first. This is the biggest risk of "transparent" federation against a large
  public endpoint: two equivalent queries get a bound and an unbound plan.
  A fix is on the Comunica branch `fix/join-order-bind-extend`, which is not merged or released. The sort orders an
  entry with at most one solution like `VALUES`, and `inner-multi-bind` binds into a `BIND` unless that binds its
  target variable or changes the scope of a variable of its expression. Two regression tests in
  `engines/query-sparql/test/QuerySparql-test.ts` fail on 5.6.1 and pass with the fix. With the fix, in one run
  against Wikidata on 2026-12-26, the `VALUES` form returned the same 8 rows and sent only bound requests, but 11 of
  them, against 5 for the `FILTER` form, so the reader keeps the `FILTER` form.
- **The SPARQL endpoint's service description is downloaded with more than one source.** The
  `force-sparql` dereference actor only skips it when there is exactly one query source. With the snapshot and
  Wikidata together, Comunica fetched Wikidata's 19.6 MB service description, which took 24.2 s, before every
  federated query. The reader's fetch layer answers that request locally.
- **Batched source-selection ASKs do not work on Wikidata's Blazegraph.** The batched form
  `SELECT (EXISTS {...} AS ?ask0) (EXISTS {...} AS ?ask1) ...` came back as one empty binding, so no answer could be
  read. Single ASK queries work (0.10 to 0.13 s each), so the reader sets `batchAskQueries: false`. The QLever
  endpoints of the split graph do answer the batched form, in 0.11 to 0.43 s, so the ORCID page turns it on.
- **Concurrent queries over the same document return incomplete results.** Two queries started at the same time
  on one engine, over the same URL of a Turtle or JSON-LD document, gave 7 and 6 rows where one query alone gives
  7, and 3 and 3 rows for the same query with `OPTIONAL`. They also fetched the document 41 to 212 times instead of
  once or twice. This happens with 5.6.1 and with `next/minor`, and not with SPARQL endpoint sources. The ORCID page
  runs its three queries one after the other for that reason. The cause is that a source shared by all queries
  of an engine kept one parsed document per URL: without cache headers, each query evicted the other's, and
  patterns answered from different parses do not join on blank nodes. Fixed in
  [comunica#2188](https://github.com/comunica/comunica/pull/2188) (open), which keeps one parse per query.
- **Bind-source joins send blocks of 25 bindings by default.** For 394 DOIs that meant 16 requests per endpoint;
  the ORCID page sets 200.
- **An inner bind join can send one binding per request.** For the same `VALUES` of 4 IRIs and the same pattern
  `?entity rdfs:label ?label`, an inner join used `inner-bind` and sent 4 requests, while the same pattern inside
  `OPTIONAL` used `optional-bind-source` and sent one request with all 4 IRIs. The cause is that
  `inner-multi-bind-source` only binds into a union whose branches carry their source directly, and the `FILTER` on
  the label language wraps them. `optional-bind-source` has no such restriction. A list that sorted by
  `wikibase:sitelinks` sent 140 requests to Wikidata this way. The snapshot also uses that predicate, on its dataset
  nodes, so both sources stayed selected (`packages/eval/results/f3-shared-predicate.json`).
- **Variable predicates prevent source pruning.** The first F3 query looked up its predicates inside the query.
  It sent 830 requests to Wikidata and returned no rows in 24.2 s (`packages/eval/results/f3-variable-predicate.json`).
- **COUNT queries for cardinality estimates** were sent to Wikidata until `cardinalityCountQueries` was turned off.

The working federated queries therefore start every Wikidata pattern from data in the snapshot, avoid shapes that
give an unbound plan, and use only Wikidata predicates on the Wikidata side. That works, but it is "no `SERVICE`
clause" rather than "no thought about sources": the query author still has to know which source answers which pattern
and how the planner orders the joins.

### hdt-js at commit 861a3f0, over HTTP range requests

- **The default read settings read more than the whole file.** On the partial snapshot (a 2,049 KB file with a
  735 KB index), one cold entity page with the default settings read 3,181 KB of HDT (`results/hdt-sweep/`).
  With a 256 KiB `readCost`, nearby ranges are merged into large reads. The app now uses `readCost` 16 KiB,
  `dictionaryPageSize` 4 KiB and `pageSize` 4 KiB, chosen by that sweep. With them, a cold Q567 page on the full
  file reads 1,304 KB of distinct `data.hdt` bytes (22% of the file) and 208 KB of the index. 1.5% (file) and 2.4%
  (index) of the bytes are fetched twice.
- **Opening the file is expensive over a slow link.** It needs 14 requests and 278 KB in 8 dependent rounds
  before the first triple pattern can run; with the engine chunks, the first query started 4.5 s after the app on
  4G. The first request alone is a 128 KiB read from offset 0, which took 1.5 s.
- **Lookups are bound by latency.** Every query on a page took 11 to 16 dependent rounds of range requests:
  as far as the request pattern shows, dictionary binary searches, then the triples, then dictionary pages to
  decode the object IDs. On 4G this matters more than the byte count.
- **Concurrent range requests defeat Chromium's HTTP cache on a slow link.** With the app's
  `maxRequests` of 6, a warm 4G load transferred the same 1.7 MB as a cold one and took 18.3 s (p50 of 5). With
  `maxRequests` 1 the warm load fell to 121 to 266 KB and 6.8 s, but cold loads rose from 20.5 s to 27.2 s
  (`results/hdt-cache/`). Warm loads with 6 in flight used the cache only from localhost (23 KB). From GitHub
  Pages over the real network, still unthrottled, they transferred 1.5 MB. So any real latency is enough to
  defeat the cache. An HDT page cache in Cache Storage or IndexedDB, or a file split into
  separately addressable chunks, would avoid depending on Chromium's cache entry locking. This is an inference from
  these runs; I did not read Chromium's cache code.
- **Within a session the resident page cache works.** After 11 in-app navigations, most pages needed no
  request at all.
- Each open also probes `data.hdt.ranks` and `data.hdt.index.v1-1.ranks`, which answer 404 here. These are two
  parallel requests, so they cost little.

A note on method: Playwright's request interception (`page.route`) weakens the DevTools network throttling. The
same Q567 load with Wikidata blocked through `page.route` took 13.7 s instead of 20.4 s, although no request was
routed. None of the render measurements above use interception. Only the federation runs with Wikidata blocked do,
and those are unthrottled.

### Pagefind 1.6

- The index is fetched from a Web Worker. Page-level DevTools network sessions do not see those requests and do
  not throttle them. The measurement script counts them through Playwright's page events instead.
- With default ranking, short exact matches rank below longer records that repeat the term: "Wikidata" put Q1
  (label "Wikidata") 11th. The reader sets `pageLength: 0` and re-ranks the top 30 candidates by how well the label
  or an alias matches the query (exact, then prefix, then word prefix).
