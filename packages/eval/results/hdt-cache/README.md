# hdt-js concurrency and the browser cache, backend B

Backend B under the 4G profile (150 ms round trip, 1.6 Mbps down, 750 kbps up), local static server with
`ETag` and `Last-Modified`, full snapshot, 2026-12-26. Entities Q567, Q3886, Q3453, Q667 and Q2584, after a
warm-up load of Q2906 that is not counted. Setup as in `docs/results.md`.

| Run | hdt-js `maxRequests` | Cache | Ready min / p50 / max ms | Requests | HDT KB |
| --- | --- | --- | --- | --- | --- |
| `warm-6` | 6 (the app's setting) | warm | 17,960 / 18,334 / 18,914 | 125 to 127 | 1,631 to 1,709 |
| `warm-1` | 1 | warm | 4,562 / 6,781 / 9,484 | 17 to 33 | 121 to 266 |
| `cold-1` | 1 | cold | 26,280 / 27,192 / 27,731 | 111 to 117 | 1,672 to 1,731 |

The cold run with `maxRequests` 6 is in `../render.csv` (p50 20,469 ms over 30 entities).

With six range requests in flight on the same URL, a warm cache saved almost nothing under 4G, although the same
warm loads unthrottled transferred only 23 KB (p50). With one request at a time, the cache worked, but cold loads
became a third slower.
