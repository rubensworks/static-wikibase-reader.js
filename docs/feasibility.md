# M0 feasibility spike

Date: 2026-12-26. All checks were run from a cloud container with unrestricted outbound network access.

## Decisions

| # | Decision | Outcome |
| --- | --- | --- |
| 1 | Target instance | Wikibase World (`wikibase.world`), the default |
| 2 | Maintainer consent for a full snapshot | The human owner of this PoC approved a full snapshot at the M0 gate, through the polite per-entity route below |
| 3 | HDT over HTTP range requests | [hdt.js](https://github.com/rubensworks/hdt.js) (npm name `hdt-js`), pinned to commit `861a3f08e24437fc2d3418b139e453ef69a82bd4` (2026-12-25), chosen at the gate |
| 4 | Repository and hosting | `rubensworks/static-wikibase-reader.js` (public), GitHub Pages deployed by GitHub Actions |
| 5 | Data license | CC0 1.0. Every `Special:EntityData` document carries `cc:license <http://creativecommons.org/publicdomain/zero/1.0/>`. The pipeline fails if any entity carries another license |
| 6 | UI languages | English. The wiki's content language is `en`, so English is also the main language. Labels exist in a few other languages (`en-gb`, `fr`, `id`), which the fallback chain uses |

## Instance size

From `meta=siteinfo` and `list=allpages` on 2026-12-26:

| Measure | Value |
| --- | --- |
| Item namespace ID | 120 (`Item:`) |
| Property namespace ID | 122 (`Property:`) |
| Items (non-redirect pages) | 3,191 |
| Properties | 68 |
| Item redirects | 25 |
| All wiki pages (`statistics.pages`) | 3,390 |
| MediaWiki version | 1.43.13, on Wikibase Cloud |

The triple count is only known after the snapshot; see `snapshot/manifest.json` and `docs/results.md`. The largest item seen during the spike, `Q1` (Wikidata), has 433 statements and a 112 KB Turtle export.

## Export route

| Route | Status |
| --- | --- |
| Maintainer dump (`dumpRdf.php`) | Not available. Wikibase Cloud has no export tool ([T312131](https://phabricator.wikimedia.org/T312131)) |
| `Special:EntityData/<id>.ttl?flavor=dump` | Works. HTTP 200, `text/turtle`. `robots.txt` explicitly allows `/wiki/Special:EntityData/*.` |
| Paged `CONSTRUCT` against `https://wikibase.world/query/sparql` | Not usable. Three requests (GET and POST, trivial and counting queries) all returned HTTP 502 from the Wikibase Cloud gateway |

The per-entity route is used: 3,259 sequential requests with a 1 second delay, a User-Agent that names this repository, `Retry-After` handling, resume after interruption, and a hard stop on HTTP 401/403 or on an HTML response where Turtle was expected. (Later change: the fetch hit HTTP 429 at that pace, so it moved to a 2 second delay with back-off; see `docs/results.md`, M1.)

No bot check was seen during the spike. The plan notes that an earlier automated fetch got a bot-check page; that may apply to HTML wiki pages or to other clients.

Because the query service is down, the M1 acceptance check "triple count within 1% of the live query service" cannot run. M1 instead checks completeness against `list=allpages` and checks sampled entities triple for triple against live `Special:EntityData`.

## Link to Wikidata

The instance uses **pattern 2**: property `P36` "Wikidata entity identifier" is an external ID that stores the QID as a plain string (`wdt:P36 "Q2013"` on `Q1`). Its formatter URL is `http://www.wikidata.org/entity/$1`, but the instance emits no `wikibase:directClaimNormalized` value triples, so queries build the IRI with `BIND(IRI(CONCAT(...)))`.

Pattern 1 also occurs for units: quantities use Wikidata items as units, such as `wikibase:quantityUnit <http://www.wikidata.org/entity/Q199>`. Those are Wikidata IRIs that appear as values, which is what F1 needs.

Many properties also carry a `P36` statement that points to the matching Wikidata property, such as `P3` "instance of" to `P31`.

Recorded in `config/instance.json` as `wikidata.link = { "pattern": "string-id", "property": "P36" }`.

## Range requests on the host

`curl -r 0-99 https://pages.github.com/images/logo.svg` returned HTTP 206 with 100 bytes. That file is served by the same GitHub Pages CDN that will serve this site. The check is repeated on this site's own `data.hdt` after the first deployment, and the result is recorded in `docs/results.md`.

GitHub Pages limits: 1 GB published site, a soft 100 GB per month of bandwidth, 10 minutes per deployment. The raw snapshot is expected to be tens of megabytes, far below these.

## HDT over HTTP

The published `@comunica/query-sparql-hdt` 5.0.1 wraps the native `hdt` package and runs in Node.js only.

[hdt.js](https://github.com/rubensworks/hdt.js) is a pure TypeScript HDT reader and writer. Its README states that it:

- runs in browsers, and reads remote files lazily through HTTP Range requests (`HdtDocument.fromUrl`);
- implements the RDF/JS source interface plus Comunica's extended source interface, so Comunica can use a document directly as a source;
- writes HDT from a stream of quads (`serializeHdt`) and writes the hdt-cpp compatible `.hdt.index.v1-1` (`serializeIndex`), so the pipeline needs no hdt-cpp or hdt-java.

Its npm release is `0.0.0` (2026-12-23). The gate chose the repository head instead, installed from Git and built by its `prepare` script.

## Federation endpoint

`https://query.wikidata.org/sparql` is used, configured in `config/instance.json`. It is the main-graph endpoint; scholarly items are out of scope.
