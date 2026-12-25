---
layout: post
seriesPart: 4
seriesLabel: Query speed
title: "What lets a trace lookup skip 64 of 65 blocks?"
authors: ["Evgenii Orlov"]
thumb: thumb.png
image: thumb.png
excerpt: "One trace lookup read five S3 ranges. A substring search that opened just one more block needed 35. The difference starts with what the predicate can prove before the reader opens a page."
tags: ["Engine"]
---

A fraud investigator has a trace ID from a payment dispute. Last month's application logs contain the same ID in a structured field, but an older gateway wrote it somewhere in a message. The two searches may find the same request. The reader has much stronger evidence for ruling out rows in the first case.

On December 25 we searched 1,002,000 OpenTelemetry events on a server backed by S3. A trace equality predicate left one of 65 blocks to check. The query log recorded one row read. The reader could exclude the other 64 blocks before opening their data pages.

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>Exact trace ID</b><span>64 pruned, 1 scanned</span></div>
<div class="fig-strip is-dense" aria-hidden="true" style="--cols:65"><div class="fig-blocks"><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-read"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i></div></div>
</div>
<div class="fig-group">
<div class="fig-head"><b>Two substring patterns</b><span>63 pruned, 2 scanned</span></div>
<div class="fig-strip is-dense" aria-hidden="true" style="--cols:65"><div class="fig-blocks"><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-read"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-read"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i><i class="is-skip"></i></div></div>
</div>
<ul class="fig-legend is-row"><li><i class="is-skip"></i>Block pruned</li><li><i class="is-read"></i>Rows checked</li></ul>
<div class="fig-group">
<div class="fig-head"><b>S3 range requests</b><span>cold cache</span></div>
<ol class="fig-bars has-notes">
<li class="fig-bar is-lx"><span>Trace ID</span><span class="fig-track"><i style="--w: 6.25%"></i></span><b>5 GETs</b><small>367.8 KB</small></li>
<li class="fig-bar"><span>Substrings</span><span class="fig-track"><i style="--w: 43.75%"></i></span><b>35 GETs</b><small>2.29 MB</small></li>
<li class="fig-bar"><span>Group by</span><span class="fig-track"><i style="--w: 93.75%"></i></span><b>75 GETs</b><small>20.55 MB</small></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i style="--x: 25%">20</i><i style="--x: 50%">40</i><i style="--x: 75%">60</i><i style="--x: 100%">80</i></span></div>
</div>
</div>
<figcaption>One square per block, shown in schematic order. The three queries ran cold over the same 1,002,000 events on an m7gd.2xlarge. One extra block in the substring search coincided with 30 extra requests.</figcaption>
</figure>

## What a negative probe proves

An immutable part carries the time interval of each block. A query confined to ten minutes can discard any disjoint interval. A sort key beginning with service can then exclude entire ranges of services by binary search over the first key of each block. The preceding block can still end in the requested service, so the reader keeps it at the boundary.

Suppose the remaining blocks contain a week of the same service. A long hexadecimal trace ID is one token. A block containing that exact ID must contain its folded token. The writer has already extracted runs of letters and digits, folded them and hashed them. The reader can probe for the one hash before it reads the strings.

The high bits of the hash select a cell in a filter. Inside the cell an Elias-Fano encoding stores sorted fingerprints. It packs the low bits at a fixed width and represents the ordered high bits by positions of set bits. A negative probe rules out that token. A positive probe can mean two hashes reduced to the same fingerprint. An overfull cell conservatively admits every probe.

Large text columns can have dedicated filters. Smaller columns can share one. A positive in the shared filter might be a hit in an unrelated field. Even a dedicated filter gives no row number. Consecutive blocks put corresponding filter data in stripes so the reader can test a word across blocks with nearby reads.

The executor must also respect the Boolean expression. If a query requires both a trace ID and an error, proving the ID absent suffices. If it accepts either one, that same negative probe leaves every error in contention.

## Why a substring can pass the filter and fail the match

Create a five-row audit file. One row is a deliberate near miss.

```shell
cat > audit.ndjson <<'END'
{"service":"vault","message":"token denied for key 413"}
{"service":"iam","message":"denied: root login"}
{"service":"vault","message":"deni nied"}
{"service":"vault","message":"token denied for key 482"}
{"service":"iam","message":"permission granted"}
END
```

Pass the selected query as one argument to `lynxdb query --file audit.ndjson -F table` or `lynxdb sql --file audit.ndjson -F table`. Use a quoted here-document or a file to keep shell quoting out of the expression.

```ppl
source=main
| where message like "%denied%"
| stats count() as attempts by service
| sort -attempts
```

```sql
SELECT service, count(*) AS attempts
FROM main
WHERE message LIKE '%denied%'
GROUP BY service
ORDER BY attempts DESC
```

```console
┌──────────┬─────────┐
│ attempts │ service │
├──────────┼─────────┤
│        2 │ vault   │
│        1 │ iam     │
└──────────┴─────────┘
(2 rows)
```

Both dialects returned these two rows on development build `0d26260e` with the fixture supplied on standard input. This checks the predicate. To examine stored block behavior, use the server below with a larger input.

A match can sit inside a longer token, so checking the whole word would be unsafe. For the six ASCII bytes of `denied` the sliding windows of four folded bytes are `deni`, `enie` and `nied`. The words `deni nied` supply only the first and last. Even if another row supplies `enie`, the block still needs an exact test. Try replacing that message with `deni enie nied`. Every window is present in the same row and the answer stays at two vault attempts.

The 4-gram filter targets a false positive rate of 1 in 128 per fingerprint probe. Multiplying three independent probabilities would badly misprice this search. The windows overlap and real logs repeat common fragments. A mandatory literal under four folded bytes supplies no full window. At the other extreme a column of random identifiers can exceed 32,768 distinct 4-grams per block. The writer then falls back to a 256-bit character mask. A mask containing the entire hexadecimal alphabet has little power to reject a random hexadecimal fragment.

## From a word to a page

A block can also store exact inverted lists for selected words. In a flat text column the list identifies rows. In a dictionary column it identifies entries. If 12,000 rows repeat eight strings, testing those eight strings once and matching their integer codes can replace thousands of repeated string comparisons.

A singleton ID fits in the directory. For longer lists the writer compares a bitmap, runs of consecutive IDs and an Elias-Fano list. Larger indexes split postings into independently compressed sections ordered by frequency. A lookup can read the word directory and only the section it needs. An unlisted word can still occur below the inclusion threshold.

An exact word list can settle a whole-word predicate. A phrase requires order and adjacency, so intersecting two lists usually gives candidates. The reader locates the text pages for those candidates and verifies the remaining condition against their values. For dictionary pages it can map matching entries to a row mask with SIMD operations on codes, then intersect that mask with the presence bitmap. The final projection needs values only for surviving rows. A faster SIMD kernel helps inside an opened block. It cannot remove a round trip for a page the reader decides to fetch.

## Measure bytes and requests separately

Save this as `lynxdb.yaml` for a local experiment. The sort key applies to newly created indexes. The memory limits below bound one query and all running queries respectively.

```yaml
listen: 127.0.0.1:3100
data_dir: ./audit-store
storage:
  mode: local
  sort_key: [service]
query:
  result_cache_bytes: 0
  max_memory: 512mb
  max_total_memory: 2gb
```

Start `lynxdb server --config lynxdb.yaml` and run `lynxdb ingest audit.ndjson --index main` from another terminal. Repeat the query without `--file`. Check the query log after it flushes. Five rows fit in one block. For a useful comparison ingest a day of real logs, wait for the parts to merge and compare a rare ID, a common substring and a group by service.

```ppl
source=system.query_log
| where event_type = "finish"
| sort -_time
| head 8
| fields query_id, blocks_pruned, blocks_scanned, rows_read, s3_gets, s3_bytes
```

```sql
SELECT query_id, blocks_pruned, blocks_scanned, rows_read, s3_gets, s3_bytes
FROM system.query_log
WHERE event_type = 'finish'
ORDER BY _time DESC LIMIT 8
```

Local parts need no S3 calls. For remote parts use the [S3 primary configuration](/blog/s3-storage/). For existing Parquet, [connect S3 to SQS](/blog/lake-indexing/#connect-s3-to-sqs) and compare the same expression with and without the sidecars. Set `LAKE`, `INDEX` and `PPL` to the source prefix, index prefix and the first PPL expression, which counts denied attempts. For SQL, replace `lynxdb query` with `lynxdb sql` and pass the SQL expression in `"$SQL"`. The source must have the same columns.

```shell
lynxdb query --lake "$LAKE" --region eu-north-1 --analyze \
  --index-prefix "$INDEX" "$PPL"
lynxdb query --lake "$LAKE" --region eu-north-1 --analyze \
  --no-sidecar "$PPL"
```

The following measurements are for managed S3 parts. The December run used an m7gd.2xlarge in eu-north-1 with eight Graviton3 vCPUs, NEON, 32 GiB RAM, 1 GiB L1, 8 GiB NVMe L2 and the query result cache off. The baseline was `0d26260e`, Go 1.27.5. Each cold result is one observation after clearing caches. The warm percentiles are from 15 repetitions after refilling them.

| Predicate | Blocks scanned | Cold GETs | Cold bytes | Cold ms | Warm p50 / p95 / p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Trace equality | 1 | 5 | 367.8 KB | 123.85 | 0.84 / 1.00 / 1.01 |
| Two substring needles | 2 | 35 | 2.29 MB | 398.85 | 1.50 / 1.59 / 1.61 |
| Group by | 65 | 75 | 20.55 MB | 289.22 | 1.99 / 3.02 / 4.77 |

All three warm runs used zero GETs. The cold group by moved nine times as many bytes as the substring search and finished sooner. Independent reads can overlap. A reader that needs a directory before it knows which postings to fetch can spend two network round trips on very few bytes. The counters alone cannot tell us which dependency determined this particular cold time.

## Saving bytes without saving requests

On two ClickBench files (two million rows, 105 columns, 297.41 MB of Snappy Parquet), we filtered `SearchPhrase` and grouped by region. To repeat the test, use this expression with the lake commands above and a prefix containing `hits_0` and `hits_1`. If your exporter wrote unannotated binary fields, use `--binary-as-string` consistently for indexing and querying.

```ppl
source=main
| where like(SearchPhrase, "%cuda 7269%")
| stats count() as hits, avg(ResolutionWidth) as avg_w by RegionID
| sort -hits
```

```sql
SELECT RegionID, count(*) AS hits, avg(ResolutionWidth) AS avg_w
FROM main WHERE SearchPhrase LIKE '%cuda 7269%'
GROUP BY RegionID ORDER BY hits DESC
```

These CLI measurements used the same Graviton host, seven iterations per condition. The local index lived on NVMe. The warm column used a persistent `--cache-dir`.

| Path | Cold Parquet GETs | Parquet MB | Cold sidecar GETs | Cold p50 / p95 ms | Warm p50 / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Raw Parquet | 3 | 3.04 | 0 | 587.91 / 645.56 | 626.80 / 641.36 |
| S3 sidecar | 3 | 1.34 | 6 | 482.66 / 495.71 | 271.84 / 302.90 |
| Local sidecar | 3 | 1.34 | 0 | 216.92 / 236.88 | 276.36 / 305.67 |

Both indexes cut Parquet traffic by 56% while leaving the number of Parquet requests unchanged. The cold S3 path also fetched six sidecar ranges. The 266 ms difference between the two indexed medians largely disappeared on the warm run. For a scheduled job, test whether the next process actually inherits that cache directory before using the warm figure in a capacity estimate.

## When the footer answers an aggregate

Consider sorted rows for one service with user IDs `a, a, b` in the first block and `b, c, c` in the second. With the key `[service, user]`, each block records two distinct runs at depth two in `KeyRuns`. The second block shares both leading key fields with the previous block at the boundary. Its `KeyShared` is two. The exact user count is 2 + 2 - 1 = 3. If another independently sorted part can contain user a again, the boundary correction alone is insufficient.

Time grouping has a different shortcut. `TimeCounts` records UTC bucket counts at day, hour or minute resolution where available. A compatible aggregation can add whole buckets directly. A request starting at 12:00:17 cannot take all of the 12:00 minute on faith. A filter on a message also invalidates a plain time count unless the engine can establish which whole buckets qualify.

The effect of order shows up in [November's JSONBench measurements](/blog/lynxdb-on-jsonbench/). These were local disk tests on a different machine, an AWS m6i.8xlarge with 32 vCPUs, 128 GB RAM and gp3 storage. The input was one billion Bluesky documents, 482.1 GB of JSON. The driver restarted the server and dropped the page cache before each query. Cold is the first execution, hot the faster of the next two. Times sum five queries.

| November 2026 run | Disk GB | Cold s | Hot s |
| --- | ---: | ---: | ---: |
| LynxDB, sorted, Nov 20 | 92.7 | 0.48 | 0.18 |
| ClickHouse 26.11.1, published Nov 16 | 195.8 | 9.24 | 6.87 |
| LynxDB, daily partitions without a key, Nov 25 | 107.8 | 34.95 | 10.19 |

The sorted entry used one 366-day partition and ordered by kind, operation, collection and account, then time. A November 24 rerun of ClickHouse 26.12.1 took 5.32 s cold and 3.91 s hot. Row counts differed slightly across engines. The November 25 comparison against 26.12.1 found small answer differences in two queries. The [benchmark site](https://benchmark.lynxdb.org/) tracks results separately from this historical snapshot.

In the November 25 measurement run on `657aa79f`, the sorted version of the exact distinct-account query opened 14 of 61,246 blocks and peaked at 190 MiB. The daily unkeyed version read 11.8 GB and peaked at 14.5 GiB. Even keeping the key and switching to daily partitions raised the hot time for that query from 0.053 s to 1.05 s. Each day could contain the same accounts.

For an incident archive, choose the key against the questions that recur across shifts. A service-first key buys little for a global hunt across unknown services. Test that hunt separately, including the first cold read. It is often the query that matters most when the alarm rings.
