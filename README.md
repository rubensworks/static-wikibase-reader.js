# Static federated Wikibase reader

A read-only reader for one existing Wikibase that runs entirely in the browser.
It loads the wiki's data from static files, and joins it live with [Wikidata](https://www.wikidata.org/)
through [Comunica](https://comunica.dev/), with no server software of its own.

This is a proof of concept. It reads [Wikibase World](https://wikibase.world/) (`wikibase.world`),
a Wikibase about Wikibase instances, hosted on Wikibase Cloud.

**Demo:** <https://rubensworks.github.io/static-wikibase-reader.js/>

## Data source, snapshot date and license

- **Source:** every item and property of <https://wikibase.world/>, fetched one entity at a time from
  `Special:EntityData/<id>.ttl?flavor=dump`, because the instance offers no dump and its query service answered
  HTTP 502 during this work.
- **Snapshot date:** 2026-12-26, fetched between 09:29 and 10:58 UTC. The exact start and end times, entity and triple counts, and
  tool versions are in [`snapshot/manifest.json`](snapshot/manifest.json).
- **License of the data:** [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), as every entity
  document of the instance states (`cc:license`). The pipeline refuses to build if any entity carries another license.
- Wikidata data shown in pages is fetched live from the [Wikidata Query Service](https://query.wikidata.org/)
  and is also CC0.

The snapshot is a copy. For current data, follow the "View the live entity" link on every page.

No license has been chosen yet for the code in this repository.

## What it does

- **Entity pages** with labels, descriptions, aliases, statements with ranks, qualifiers and references,
  from static files only. Pages keep rendering when Wikidata is unreachable, with a notice. They read the data
  with direct lookups and load Comunica only for the "From Wikidata" panel and "what links here".
- **A query page** (`#/query`): SPARQL over the whole snapshot in the browser, optionally together with Wikidata,
  with example queries, the query in the link, and downloads as CSV, TSV, SPARQL JSON, Turtle or N-Triples.
  The snapshot is downloaded once (8.5 MB, 4.7 MB as GitHub Pages compresses it) and kept in memory;
  `?snapshot=ranges` reads it with range requests instead, which answers sooner on slow links. Requests to Wikidata go through the same guard against unbound queries, plus a limit of 60 per query.
- **Your publications on Wikidata** (`#/orcid/<iD>`): one SPARQL query over a public ORCID record (JSON-LD) and
  the two Wikidata query services of the split graph, main and scholarly, that shows which works have an item and
  which items have the person as author (P50), and a second query that lists the works Wikidata has with the person
  as author but the record lacks. For a record with 394 DOIs, whose author has 195 works on Wikidata, a check took
  21 requests to Wikidata and 2.2 to 3.2 s (two runs, 2026-12-27).
- **Search** by label, alias or ID, from a static [Pagefind](https://pagefind.app/) index.
- **Federation with Wikidata** without any `SERVICE` clause. Comunica gets two sources, the snapshot and the
  Wikidata endpoint, and decides itself which patterns go where:
  - F1: labels of Wikidata items that appear as values. In this instance that only happens in the F2 panel,
    since every quantity is unitless.
  - F2: a "From Wikidata" panel on entities that link to Wikidata.
  - F3: list pages that combine snapshot items with Wikidata facts.
- **Two backends**, chosen with `?backend=a` (default) or `?backend=b`:
  - A: one Turtle document per entity, with the labels of everything it refers to.
  - B: one [HDT](https://www.rdfhdt.org/) file with its index, read with HTTP range requests through
    [hdt-js](https://github.com/rubensworks/hdt.js).
- "What links here" and the list pages query the HDT file on both backends.
- A per-source request log in the footer of every page, also exposed as `window.__swr` for the measurements.

## How it was measured

See [`docs/results.md`](docs/results.md) for every number, the hardware, network and date they were taken on,
and the negative results. [`docs/feasibility.md`](docs/feasibility.md) records the M0 checks and decisions.

Measured from a cloud container (4 vCPU, headless Chromium). The site was served from GitHub Pages and the live
wiki was reached over the internet through the same proxy, unthrottled and with an emulated 4G link
(1.6 Mbit/s, 150 ms). p50 values. Backend A on both networks and backend B unthrottled were measured again on
2026-12-27, after entity pages stopped loading Comunica; the rest is from 2026-12-26:

| | Backend A | Backend B | Live wiki |
| --- | --- | --- | --- |
| Entity page, cold, unthrottled | 258 ms, 140 KB (419 ms, 434 KB before) | 4.1 s, 1.8 MB | 490 ms to DOMContentLoaded, 643 KB |
| Entity page, cold, 4G | 1.3 s (3.0 s before) | 22.5 s | not measured (rate limited) |

- **Serverless reading** holds for backend A. Backend B is about nine times slower than the live wiki even without
  throttling, mostly because of dependent round trips in hdt-js and a browser cache that its concurrent range
  requests defeat.
- **Search** meets every target: 22 ms per keystroke (p95), 172 KB for the first query, and 100 of 100 exact labels in
  the top 5.
- **Federation** works without `SERVICE` clauses, pages render with Wikidata down, and Comunica does the joins with
  the snapshot. But whether a Wikidata pattern is sent bound depends on how the query is written: an early version
  with `VALUES` sent unbound scans to the Wikidata Query Service; [`docs/results.md`](docs/results.md) describes that
  incident and its cause.
- **The query page** (2026-12-27, GitHub Pages, unthrottled) answers its first query after 326 ms with the
  snapshot in memory, then runs nine example queries in 4.0 s without any request. On 4G the in-memory snapshot
  delays the first answer to 26 s; range requests bring that to 9 s. Its two federated examples, run once each
  against Wikidata, took 9.6 s (23 Wikidata requests) and 1.2 s (4), with results consistent with the snapshot.

## Repository layout

| Path | Contents |
| --- | --- |
| `config/instance.json` | Everything about the instance: URLs, RDF namespaces, languages, Wikidata link, list pages, fetch pacing |
| `packages/pipeline` | Snapshot fetch, normalization, per-entity documents, HDT, search index, verification |
| `packages/app` | The reader app: Preact, Comunica, named SPARQL queries in `src/queries/*.rq` |
| `packages/eval` | Playwright suite, static test server, measurement and report scripts, raw results |
| `snapshot/` | The merged snapshot as gzipped N-Triples, its manifest and the entity list |
| `docs/` | Feasibility report and results |

## Running it

Requires Node.js 22.18 or later.

```sh
npm ci
npm run build          # documents, HDT, search index and app, from snapshot/data.nt.gz
npm run serve          # plain static server on http://localhost:4180/
npm test               # Playwright suite (needs the build)
```

Refreshing the snapshot fetches every entity from the live wiki, one request at a time with at least
2 seconds between requests, and backs off on HTTP 429. It takes over an hour for this instance.
Only run it with the instance maintainers' agreement.

```sh
npm run snapshot       # resumable; files already fetched are skipped
npm run normalize      # merge into snapshot/data.nt.gz and write the manifest
npm run verify         # compare 50 sampled entities with the live wiki, check every document
```

Measurements, which also load pages from the live wiki and query Wikidata:

```sh
cd packages/eval
node scripts/fixtures.ts                       # 20 fixture entities with their live counts
node scripts/measure.ts all                    # raw CSV in results/
node scripts/report.ts                         # results/summary.md
```

## Pointing it at another Wikibase

All instance-specific values live in `config/instance.json`; set `SWR_CONFIG` to use another file.
The app is built with that config, so another Wikibase needs a snapshot and a build of its own.
