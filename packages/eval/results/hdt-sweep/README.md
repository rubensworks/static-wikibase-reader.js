# hdt-js read settings, backend B

Cold loads of 5 entity pages (Q10, Q567, Q375, Q562, Q945) on backend B under the 4G profile
(150 ms round trip, 1.6 Mbps down, 750 kbps up), local static server with gzip, 2026-12-26.
These ran on a partial snapshot of 1,148 entities (172,789 triples), before the full fetch finished.

- `join-queries-*`: the first entity queries, which joined statements, qualifiers and references in SPARQL.
- `describe-queries-*`: subject-bound describe queries plus an ontology query, an intermediate version.

The final app also drops the ontology query and loads the query engine in parallel with the data;
its numbers are in `../render.csv`, not here.

| Run | hdt-js options | OK | Ready p50 ms | Ready max ms | Requests p50 | HDT KB p50 | All KB p50 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| join-queries-1 | defaults | 5/5 | 21997 | 22353 | 44 | 3181 | 3631 |
| join-queries-2 | readCost:16384,dictionaryPageSize:16384 | 5/5 | 19099 | 20328 | 76 | 2576 | 3025 |
| join-queries-3 | readCost:8192,dictionaryPageSize:4096,pageSize:4096 | 5/5 | 23988 | 25201 | 125 | 2442 | 2892 |
| join-queries-4 | readCost:32768,dictionaryPageSize:8192,pageSize:8192 | 5/5 | 23730 | 24462 | 87 | 2873 | 3322 |
| join-queries-5 | readCost:4096,dictionaryPageSize:2048,pageSize:2048 | 4/5 | 27792 | 28797 | 157 | 2152 | 2602 |
| describe-queries-1 | defaults | 5/5 | 22596 | 23022 | 44 | 3183 | 3633 |
| describe-queries-2 | readCost:16384,dictionaryPageSize:16384 | 5/5 | 16332 | 20717 | 67 | 1849 | 2299 |
| describe-queries-3 | readCost:16384,dictionaryPageSize:4096,pageSize:4096 | 5/5 | 20948 | 21540 | 107 | 1350 | 1799 |
| describe-queries-4 | readCost:8192,dictionaryPageSize:2048,pageSize:2048 | 5/5 | 23052 | 24766 | 143 | 1149 | 1599 |

The HDT file was 2,049 KB with a 735 KB index, so with the default settings one entity page read more bytes
than both files together. Smaller pages cut bytes but add round trips, which dominate under 4G.
