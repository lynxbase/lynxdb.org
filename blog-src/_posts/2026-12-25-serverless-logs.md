---
layout: post
title: "When should a log query outlive its process?"
authors: ["Evgenii Orlov"]
seriesPart: 3
seriesLabel: Serverless
thumb: thumb.png
image: thumb.png
excerpt: "A count over a million events took 165 ms against raw Parquet, 244 ms with remote indexes and 93 ms with local indexes. All three ran in the CLI. The cost of the next investigation depends on which files, indexes and caches survive the first one."
tags: ["Using LynxDB"]
---

A security engineer has a sample of denied requests from a gateway. The immediate question is which services were affected. Tomorrow an auditor might ask for the same breakdown for every day since a credential was issued. A dashboard polling every ten seconds would ask it 8,640 times a day.

Raw audit logs have to survive all three uses. A process holding yesterday's hot columns in memory earns its keep on the dashboard. For a single investigation the engineer can start [LynxDB](https://lynxdb.org) where the data is accessible, read the necessary columns and exit. Here, **serverless** means the CLI owns query execution. The caller supplies CPU, memory and credentials, and pays for any object requests.

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>Eight files visible to one query</b><span>32 blocks</span></div>
<div class="fig-strip" aria-hidden="true" style="--cols:32"><div class="fig-ranges is-over"><span style="--c:1;--n:24">6 indexed files</span><span style="--c:25;--n:8">2 raw</span></div><div class="fig-blocks"><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-meta"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i><i class="is-read"></i></div></div>
<ul class="fig-legend is-row"><li><i class="is-meta"></i>24 from metadata</li><li><i class="is-read"></i>8 from Parquet</li></ul>
</div>
<div class="fig-cols">
<div class="fig-box"><b>Tier 0 · sidecar counts</b><span>0 Parquet GETs</span><em>300,000 rows</em></div>
<div class="fig-box"><b>Tier 2 · raw scan</b><span>2 Parquet GETs</span><em>100,000 rows</em></div>
</div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Combined count</b><span>300,000 + 100,000 = 400,000 rows</span></div>
</div>
</div>
<figcaption>A count while files were landing. Each square is one block. The eight files in the listing had 50,000 rows each. The two files still waiting for indexes contributed 100,000 rows.</figcaption>
</figure>

## Check the question on four lines

The examples use the December 25 development build at 0d26260e. Check for `--lake` in `lynxdb query --help` and for `lynxdb sql` before using them. Start with a file small enough to spot a missing group.

```shell
cat > auth.ndjson <<'EOF'
{"service":"api","status":403,"trace_id":"a1","message":"access denied"}
{"service":"api","status":403,"trace_id":"b2","message":"access denied"}
{"service":"billing","status":403,"trace_id":"c3","message":"access denied"}
{"service":"api","status":200,"trace_id":"d4","message":"ok"}
EOF
```

Save the selected query as `denied.ppl` or `denied.sql`. The service name breaks ties so two runs over the same input return equal counts in the same order.

```ppl
source=main
| where status = 403
| stats count() as denied by service
| sort -denied, +service
```

```sql
SELECT service, count(*) AS denied
FROM main
WHERE status = 403
GROUP BY service
ORDER BY denied DESC, service
```

Use the command matching the file. Both bind the local input to `main`.

```shell
lynxdb query --file auth.ndjson --format table --no-stats "$(cat denied.ppl)"
lynxdb sql --file auth.ndjson --format table --no-stats "$(cat denied.sql)"
```

Both dialects printed the following rows locally.

```console
┌────────┬─────────┐
│ denied │ service │
├────────┼─────────┤
│      2 │ api     │
│      1 │ billing │
└────────┴─────────┘
(2 rows)
```

The two groups account for three of four requests. A check that compares only the number of groups would miss a dropped API request. For an automated investigation, capture `--format json` as one object per line on stdout, keep diagnostics on stderr and check the exit code before consuming either. Use `--format markdown` when attaching the same result to an incident report.

## A round trip that kept the count and lost a key

As a check, we exported those four rows to local Parquet on macOS arm64 with the same development revision. Save this projection as `export.ppl` or `export.sql`.

```ppl
source=main | fields service, status, trace_id, message
```

```sql
SELECT service, status, trace_id, message FROM main
```

Run either export and repeat the original aggregation against the new file.

```shell
lynxdb query --file auth.ndjson -F parquet -o auth.parquet "$(cat export.ppl)"
lynxdb query --file auth.parquet -F table --no-stats "$(cat denied.ppl)"
```

```shell
lynxdb sql --file auth.ndjson -F parquet -o auth.parquet "$(cat export.sql)"
lynxdb sql --file auth.parquet -F table --no-stats "$(cat denied.sql)"
```

```console
┌────────┬─────────┐
│ denied │ service │
├────────┼─────────┤
│      2 │ api     │
│      1 │         │
└────────┴─────────┘
(2 rows)
```

**Both runs lost the billing label on the denied request.** The two exports were byte-identical. Reading the file directly with the project's Parquet library also showed an empty first service and paired `billing` with status 200. This narrows the failure to the export or shared Parquet handling. It does not isolate a cause. Both group counts and their sum survived, so even comparing the two dialects would miss the error.

Keep the original NDJSON and check the mapping from trace ID to service and status before relying on a converted archive. The S3 measurements below used existing Parquet inputs, independent of this local export.

**Update, December 26:** [LynxDB 26.12.6.17](https://github.com/lynxbase/lynxdb/releases/tag/v26.12.6.17-stable) fixes the row-alignment bug ([#517](https://github.com/lynxbase/lynxdb/pull/517)). We repeated the example with the released Linux amd64 binary: both SQL and PPL exports preserved all four trace IDs, services, statuses and messages when read with PyArrow. Both round trips returned `api: 2` and `billing: 1`. If you exported with an affected build, regenerate the file from the original NDJSON; upgrading the binary cannot repair a previously written file.

## Move the query to S3

Suppose the archive stores these fields as Parquet with an integer status column. Pick a closed day and a separate writable prefix for indexes. Give the CLI identity list and read access to that day's objects and read and write access to the index prefix. Substitute your bucket names below. Run these commands in the same region as the archive to keep cross-region transfers out of the comparison.

```shell
export AWS_REGION=eu-north-1
lake=s3://example-audit/gateway/day=2026-12-21/
idx=s3://example-index/gateway/day=2026-12-21/
aws s3 ls "$lake" --recursive --summarize
lynxdb index-lake "$lake" --region "$AWS_REGION" --index-prefix "$idx" \
  --workers 8 --max-memory 2gb
```

The one-shot indexer reads the Parquet objects. It writes search structures alongside a manifest under `$idx`. The 2 GiB budget applies across indexing workers. It does not cap total process RSS. If the archive already has a shared index, skip the build and use its prefix.

```shell
lynxdb query --lake "$lake" --region "$AWS_REGION" --index-prefix "$idx" \
  --analyze "$(cat denied.ppl)"
lynxdb sql --lake "$lake" --region "$AWS_REGION" --index-prefix "$idx" \
  --analyze "$(cat denied.sql)"
```

Repeat the selected command with `--no-sidecar` in place of `--index-prefix "$idx"`. Compare the result rows first, then compare `parquet_gets`, `parquet_bytes` and `sidecar_gets` on stderr. A sidecar can reduce bytes and add requests. A query that needs only the footer can finish faster without it.

For an Iceberg table, pass the S3 table root to `--lake` and pin a retained snapshot with `--lake-snapshot` and its numeric ID. Record the ID with the result. Listing a table's data directory as ordinary Parquet can include files that compaction removed from the snapshot. A raw prefix has no such snapshot boundary. Use an immutable prefix or record object versions before claiming that two investigations covered identical input.

## What a count can skip

Remove the grouping and the status condition to isolate the work of counting.

```ppl
source=main | stats count() as events
```

```sql
SELECT count(*) AS events FROM main
```

The executor checks each file against the shadow manifest using source URI, size and ETag. Its next step depends on what the sidecar can prove.

- **Tier 0.** For a count the executor can sum exact virtual block counts from the sidecar's hot metadata. It builds a partial result for one file before adding it to the query total. A corrupt sidecar discovered halfway through cannot leave a partial count that a fallback would count again. Active Iceberg equality deletes disable this shortcut because the reader must inspect key columns.
- **Tier 1.** A filter may leave candidate blocks. The page directory maps their row intervals to compressed Parquet ranges. The reader decodes predicate columns first, verifies matches and fetches projected values for surviving rows. A single surviving block can still touch several pages across multiple columns.
- **Tier 2.** A missing or stale index sends that file through the raw reader. Partition pruning and projection still apply. If the indexed path encounters corruption after emitting rows, the raw reader can resume from a file row offset.

During an upload test, eight files were visible when just six had indexes. The count returned 400,000 events. The profile reported 24 Tier 0 blocks and eight Tier 2 blocks, with two Parquet GETs. After all 20 files had landed and the indexer caught up, the count returned one million. The 80 Tier 0 blocks required 20 sidecar GETs and zero Parquet GETs. A dashboard watching only Parquet reads would report zero while S3 was still serving every file's index.

## Measure the lifetime of the cache

The December 25 AWS run used an m7gd.2xlarge in eu-north-1 with eight Graviton3 vCPUs, 32 GiB RAM, XFS instance-store NVMe and an S3 gateway endpoint. The 20 OpenTelemetry files contained one million rows in 80 row groups, 56.21 MB compressed, half the files Zstd and half Snappy. The table shows CLI latency in milliseconds over seven iterations per condition. The warm runs enabled `--cache-dir`.

| Query and sidecar location | Cold p50 / p95 | Warm p50 / p95 | Cold Parquet GETs | Cold sidecar GETs |
| --- | ---: | ---: | ---: | ---: |
| Count, raw | 164.58 / 179.12 | 230.68 / 240.57 | 20 | 0 |
| Count, S3 | 243.54 / 284.96 | 307.63 / 336.32 | 0 | 20 |
| Count, NVMe | 92.73 / 106.14 | 167.67 / 177.78 | 0 | 0 |
| Trace lookup, raw | 515.59 / 532.32 | 335.12 / 398.61 | 80 | 0 |
| Trace lookup, S3 | 713.52 / 728.98 | 265.40 / 280.67 | 81 | 40 |
| Trace lookup, NVMe | 448.51 / 477.66 | 199.04 / 216.63 | 81 | 0 |

<figure class="fig" data-animate>
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>Count all rows</b><span>cold, milliseconds</span></div>
<ol class="fig-bars has-notes">
<li class="fig-bar"><span>Raw</span><span class="fig-track"><i style="--w: 20.57%"></i></span><b>164.58 ms</b><small>20 Parquet GETs</small></li>
<li class="fig-bar"><span>S3 index</span><span class="fig-track"><i style="--w: 30.44%"></i></span><b>243.54 ms</b><small>0 Parquet GETs</small></li>
<li class="fig-bar is-lx"><span>Local index</span><span class="fig-track"><i style="--w: 11.59%"></i></span><b>92.73 ms</b><small>0 Parquet GETs</small></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i style="--x: 25%">200</i><i style="--x: 50%">400</i><i style="--x: 75%">600</i><i style="--x: 100%">800</i></span></div>
</div>
<div class="fig-group">
<div class="fig-head"><b>Find a trace ID</b><span>cold, milliseconds</span></div>
<ol class="fig-bars has-notes">
<li class="fig-bar"><span>Raw</span><span class="fig-track"><i style="--w: 64.45%"></i></span><b>515.59 ms</b><small>80 Parquet GETs</small></li>
<li class="fig-bar"><span>S3 index</span><span class="fig-track"><i style="--w: 89.19%"></i></span><b>713.52 ms</b><small>81 Parquet GETs</small></li>
<li class="fig-bar is-lx"><span>Local index</span><span class="fig-track"><i style="--w: 56.06%"></i></span><b>448.51 ms</b><small>81 Parquet GETs</small></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i style="--x: 25%">200</i><i style="--x: 50%">400</i><i style="--x: 75%">600</i><i style="--x: 100%">800</i></span></div>
</div>
</div>
<figcaption>Median CLI time over seven runs on an m7gd.2xlarge, one million OTel rows in 20 files. The count used only metadata with an index. The trace search still needed Parquet pages.</figcaption>
</figure>

For the trace lookup the remote index cut Parquet traffic from 59.34 MB to 43.11 MB. It added 40 cold sidecar GETs. Those fell to zero on the warm run. The indexed lookup went from losing by 198 ms cold to winning by 70 ms warm. Even the raw query improved with the disk cache. None of the count variants improved.

The two local directories serve different purposes. Use `--index-dir /nvme/auth-index` instead of `--index-prefix` on both build and query commands to own a local index. Use `--cache-dir /nvme/auth-cache` on repeated queries to retain fetched ranges across processes. A job that discards its volume after every invocation should budget for the cold column.

## When a process should stay up

At one decimal petabyte, 100 MB files imply ten million objects. A layout of 1 MB files implies one billion. Even a hypothetical single GET per file at the run's $0.0004 per thousand would cost $4 versus $400 per pass, before listing, computation or extra reads. These are arithmetic examples. The largest count above covered 20 files. Restrict the input by date, tenant or Iceberg partition before projecting a latency from a small sample.

For a continuously growing archive, [connect S3 to SQS](/blog/lake-indexing/#connect-s3-to-sqs) and let a server build shared sidecars as objects arrive. Query clients can still exit. On 2,000 small files the patched 32-worker consumer drained 362.62 files/s, but the last manifest publication took the total to 10.263 seconds. At the measured host rate of $0.4536/hour, leaving that host up for 24 hours costs $10.89 even if no events arrive.

When several engineers and agents repeatedly inspect the same hot window, a server can also own the rows and keep RAM warm. Save this local test configuration as `lynxdb.yaml`.

```yaml
listen: 127.0.0.1:3100
data_dir: ./audit-demo
storage:
  mode: local
ingest:
  durability: local_wal
query:
  max_concurrent: 4
  max_memory: 512mb
  max_total_memory: 2gb
  timeout: 30s
```

Start `lynxdb server --config lynxdb.yaml`. In another shell run `lynxdb ingest auth.ndjson --index main` once. The original query now runs without `--file` or `--lake`. Before repeating it, an agent can discover which table it is about to query.

```ppl
source=system.tables
| where name = "main"
| fields name, total_rows, storage_mode
```

```sql
SELECT name, total_rows, storage_mode
FROM system.tables
WHERE name = 'main'
```

On a fresh demo, expect four rows in the local table. A different count warrants checking the input before comparing results.

## Give an agent a schema check

An agent that infers types from a few messages may quote a numeric HTTP status or group by a field the shipper never sent. Ask the server for the stored types before constructing a predicate. Run this after the first part has flushed.

```ppl
source=system.columns
| where table = "main"
| fields name, type, in_sort_key
| sort name
```

```sql
SELECT name, type, in_sort_key
FROM system.columns WHERE table = 'main'
ORDER BY name
```

```console
┌─────────────┬──────────┬───────────┐
│ in_sort_key │ name     │ type      │
├─────────────┼──────────┼───────────┤
│ true        │ _time    │ timestamp │
│ false       │ message  │ string    │
│ false       │ service  │ string    │
│ false       │ status   │ int       │
│ false       │ trace_id │ string    │
└─────────────┴──────────┴───────────┘
(5 rows)
```

Both dialects printed that schema for the four local rows. The agent can now use a numeric comparison on `status` and bound the scan by `_time`, the leading key. There is a trap in the sample. We supplied no timestamps. The server assigned ingest times, so filtering for the date of the original incident would silently miss the replayed events. Preserve the event timestamp when importing an archive.

The server limits above apply to admitted queries and retained job results. A memory-limit failure calls for a smaller window or fewer groups. An admission refusal calls for backing off. Retrying both immediately can turn a single agent's investigation into a queue of identical expensive requests.

For a hot working set larger than local disk, [the storage modes](/blog/s3-storage/) change which bytes have to survive on the host. For a query that remains expensive on a warm server, [inspect the blocks it reads](/blog/query-speed/) before adding another machine.
