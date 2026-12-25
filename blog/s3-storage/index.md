Source: https://lynxdb.org/blog/s3-storage/

# Five S3 reads for a trace, zero on the second pass

Evgenii Orlov · 25 December 2026 · 9 min read

A trace lookup over 1,002,000 events took 123.85 ms with empty caches and 0.84 ms warm. The result cache was off. We follow the bytes from the write-ahead log to the five S3 ranges, then measure what a late batch costs after a partition has moved off NVMe.

A payment fails. The incident responder has a trace ID and needs the events on either side of the failure. Keeping every day of telemetry on local disks buys a fast first lookup at the cost of provisioning for the entire retention period. Moving yesterday's logs to S3 changes two things. The first lookup can pay several network round trips. And when a shipper reconnects, its oldest events belong to a day the server has already moved.

We tested those two cases on one [LynxDB](https://lynxdb.org) server. The first query eliminated 64 of 65 blocks before scanning. The late write touched just one of the two cold parts for its day. Both decisions depend on the boundaries the writer records when it seals a file.

**Two reads of the same trace ID** (1 of 65 blocks survives)

**Empty cache**: L1 miss, L2 miss

**S3 range reads**: 5 GETs, 367.8 KB; Fill both cache tiers

**Verify the candidate**: 123.85 ms cold

**Warm cache**: L1 hit

**No remote reads**: 0 GETs, 0 B; Serve the ranges from RAM

**Verify the candidate**: 0.84 ms median

**Time to return the matching row** (milliseconds)

*   Cold: 123.85 ms
*   Warm: 0.84 ms

_An equality lookup over 1,002,000 events on an m7gd.2xlarge. The cold run fetched 367.8 KB. The warm time is the median of 15 repetitions with the result cache off._

## What survives loss of a host

A part is an immutable file of sorted rows in LynxDB's LXPT format. A manifest identifies the parts a reader should see. Uploading a part and publishing it are separate operations. Between accepting a batch and committing the parts that contain it, the writer needs a way to replay the batch.

We sent the same million OpenTelemetry events in eight concurrent NDJSON streams, 333.12 MB on the wire. The December 25 run used an m7gd.2xlarge in eu-north-1b with eight Graviton3 vCPUs, NEON, 32 GiB of RAM, 442 GiB of XFS instance-store NVMe and an S3 gateway endpoint. The baseline was build 26.12.4.43+78.g0d26260, Go 1.27.5 with SIMD enabled. Sizes transferred are decimal, memory limits are binary. The experiment also included a patched build for tiering diagnostics.

| Storage and acknowledgement | Elapsed | Rows/s | MB/s |
| --- | ---: | ---: | ---: |
| `s3_primary`, S3 WAL | 3.164 s | 316,071 | 105.29 |
| `hybrid`, local WAL | 0.357 s | 2,802,237 | 933.49 |

The second row measures a burst into a local write-ahead log (WAL). The clock stopped before the background copy. Losing the instance store at that point can lose acknowledged hot data. A process restart with the disk intact can replay the local WAL. A team that must recover after losing the disk needs to account for that distinction before using the faster number.

With `s3_durable`, batches from multiple indexes can share an S3 WAL object. For S3 Standard the default group closes at 4 MiB of uncompressed input or after 250 ms. A batch can carry the group past the size threshold. The timer limits time spent gathering a group, and the upload still has to finish. At low traffic a small request can spend most of its latency waiting for the timer.

Our burst produced 52 WAL PUTs with 3.60x Zstd compression. Once the committed sequence watermark covered the last record in each segment, the server deleted all 52. Compaction left five parts. The run recorded 9.29x compression for the stored data. The WAL and the columnar files encode different representations, so sizing the transient backlog from the final compression ratio would underestimate it.

## What fences a paused writer

Suppose writer A has published manifest 41. It prepares 42 and pauses long enough for a replacement to start. An advisory object at `_catalog/lease.json` lets the replacement detect a live writer. The defaults are a 30 second expiry and a refresh every 10 seconds. An expired lease tells B it can try to take over. It says nothing about whether A will wake up.

The engine's fault test stalls A immediately before its conditional PUT. B opens the manifest at 41, increments the writer epoch and creates 42 with no changes to the part set. It then commits sequences 43 through 50. When A resumes, its PUT for 42 carries `If-None-Match: *`. The key exists. A reads the winner, sees the newer epoch and returns `ErrFenced`. None of B's records is overwritten.

There is a second reason to read the winner. If a PUT succeeded and its response was lost, retrying against the same key also finds an existing object. A commit nonce identifies a replay of the writer's own successful operation. Treating every conditional failure as a takeover would stop a healthy writer after an ambiguous timeout.

At boot the server reconstructs the live set from manifest metadata and installs lazy handles for remote parts. A clean restart in the test reached readiness in 1.1 to 1.5 seconds with **zero GETs against part files**. Catalog and manifest reads still count toward startup, and an unclean shutdown can add WAL replay. Readiness tells you little about the first lookup.

## Put the WAL and parts on S3

For a private test host, pick an unused bucket name, grant the instance role bucket listing plus object read, write and delete access under the test prefixes, and give the server a writable NVMe directory. This example binds to loopback. The measured server also required an API key.

```shell
export AWS_REGION=eu-north-1
export LYNXDB_STORAGE_S3_BUCKET=replace-with-your-unique-test-bucket
export LYNXDB_INGEST_WAL_S3_BUCKET="$LYNXDB_STORAGE_S3_BUCKET"
aws s3 mb "s3://$LYNXDB_STORAGE_S3_BUCKET" --region "$AWS_REGION"
```

Save the following as `lynxdb.yaml`. The two environment variables supply the bucket names. Set durability explicitly since the default is `memory`.

```yaml
listen: 127.0.0.1:3100
data_dir: /nvme/lynxdb/primary
storage:
  mode: s3_primary
  s3:
    region: eu-north-1
    prefix: primary/
  cache:
    ram_bytes: 1gb
    disk_bytes: 8gb
    direct_io: true
    write_through: true
ingest:
  durability: s3_durable
  wal:
    s3_region: eu-north-1
    s3_prefix: primary-wal/
query:
  result_cache_bytes: 0
```

Start the server with `lynxdb server --config lynxdb.yaml`. In another shell, create a small input to check routing. The two rows let you test the lookup independently of the benchmark corpus.

```shell
cat > events.ndjson <<'END'
{"trace_id":"e882ef17265343e8a61b8e3f7d21d172","service":"gateway","status":502}
{"trace_id":"f3e840a213ec43a3bf3dd7b633ca1122","service":"gateway","status":200}
END
lynxdb ingest events.ndjson --index otel_s3
```

Pass the selected expression to `lynxdb query` for PPL or `lynxdb sql` for SQL. To check the input before ingest, use `lynxdb query --file events.ndjson` or `lynxdb sql --file events.ndjson` and change the source to `main`.

```ppl
source=otel_s3
| where trace_id = "e882ef17265343e8a61b8e3f7d21d172"
| fields trace_id, service, status
```

```sql
SELECT trace_id, service, status
FROM otel_s3
WHERE trace_id = 'e882ef17265343e8a61b8e3f7d21d172'
```

## Where five requests go

The block filter can rule out a trace ID cheaply. Reading the surviving block still requires locating its columns, checking the candidate rows and obtaining the requested values. A count of blocks cannot predict the count of requests. Multiple ranges can belong to one block, and one GET can cover ranges from several blocks in the same object.

The reader first checks an L1 slab cache in RAM and an L2 cache on NVMe. The latter uses 64 MiB segments by default. On Linux, direct I/O keeps the kernel from holding another copy of that working set in its page cache. Filesystems that reject `O_DIRECT` with `EINVAL` can fall back to buffered I/O. Flushes and merges can populate the caches as they upload, so even the first query after ingest can hit.

On a miss, concurrent readers can share an outstanding fetch. For distinct ranges the coalescer will bridge gaps of up to 128 KiB for metadata or 256 KiB for column data, with an 8 MiB default cap on a combined range. Two 32 KiB chunks separated by 96 KiB can arrive in one 160 KiB response. That saves a request at the price of transferring 2.5 times the useful data. Check both byte and request counters when changing the gap.

We added 2,000 OTLP log records to the million NDJSON rows. Each warm series below has 15 observations, in milliseconds, with result caching disabled. The cold column is **one observation after clearing the data caches**. With 15 samples p99 says little beyond the slowest observed run.

| Query | After write, p50 / p95 / p99 | Cold ms | GETs and bytes | Warm again, p50 / p95 / p99 |
| --- | --- | ---: | --- | --- |
| SQL trace ID | 0.84 / 1.01 / 1.03 | 123.85 | 5, 367.8 KB | 0.84 / 1.00 / 1.01 |
| PPL two substring matches | 1.49 / 1.57 / 1.58 | 398.85 | 35, 2.29 MB | 1.50 / 1.59 / 1.61 |
| SQL group by | 2.04 / 2.23 / 2.25 | 289.22 | 75, 20.55 MB | 1.99 / 3.02 / 4.77 |

Both warm columns recorded zero S3 GETs. The substring query read about a ninth as many bytes as the group by and took longer cold. A single cold sample cannot isolate the cause. In particular, range requests can overlap in time, while a second set of reads may depend on the result of the first.

To distinguish a cache hit from a query that pruned all the data, inspect finished queries on the server.

```ppl
source=system.query_log
| where event_type = "finish"
| sort -_time
| head 8
| fields query_id, duration_ms, blocks_scanned, blocks_pruned, s3_gets, s3_bytes
```

```sql
SELECT query_id, duration_ms, blocks_scanned, blocks_pruned, s3_gets, s3_bytes
FROM system.query_log
WHERE event_type = 'finish'
ORDER BY _time DESC LIMIT 8
```

Then check which cache served the reads.

```ppl
source=system.caches
| fields tier, entries, used_bytes, limit_bytes, hits, misses, hit_ratio, singleflight_shared
```

```sql
SELECT tier, entries, used_bytes, limit_bytes, hits, misses,
       hit_ratio, singleflight_shared
FROM system.caches
```

```console
┌─────────┬───────────┬───────┬─────────────┬────────┬─────────────────────┬──────────────┬────────────┐
│ entries │ hit_ratio │ hits  │ limit_bytes │ misses │ singleflight_shared │ tier         │ used_bytes │
├─────────┼───────────┼───────┼─────────────┼────────┼─────────────────────┼──────────────┼────────────┤
│     349 │         0 │     0 │      8.0 GB │    476 │                   0 │ nvme_l2      │    66.5 MB │
│       0 │         0 │     0 │         0 B │      0 │                   0 │ query_result │        0 B │
│     349 │    0.9157 │ 8,006 │      1.0 GB │    737 │                  85 │ ram_l1       │   256.0 MB │
└─────────┴───────────┴───────┴─────────────┴────────┴─────────────────────┴──────────────┴────────────┘
```

This AWS snapshot has 349 entries in each data cache and **zero L2 hits**. All 8,006 hits landed in RAM. The trace number measures a working set that fits in L1. To size the NVMe tier for a longer investigation, repeat with a working set larger than RAM and watch for L2 hits as well as a drop in remote bytes.

## Offload yesterday and admit late events

For the hybrid experiment, stop the first server, unset `LYNXDB_INGEST_WAL_S3_BUCKET` and keep the storage bucket variable. Use a separate data directory and prefix. These short intervals force movement in a test. They would generate unnecessary writes for a fleet that regularly delivers logs hours late.

```yaml
listen: 127.0.0.1:3100
data_dir: /nvme/lynxdb/hybrid
storage:
  mode: hybrid
  partition: 24h
  hot_max_bytes: 40mb
  move_factor: 0.2
  cold_recompact_ratio: 0.01
  cold_recompact_max_deltas: 2
  cold_recompact_after: 5s
  s3:
    region: eu-north-1
    prefix: hybrid/
    cold_after: 3s
  cache:
    ram_bytes: 1gb
    disk_bytes: 8gb
ingest:
  durability: local_wal
query:
  result_cache_bytes: 0
```

Start with `lynxdb server --config hybrid.yaml` after saving this second file. Ingest a file spanning several previous UTC days with `lynxdb ingest history.ndjson --index otel_hybrid`. Include an ISO timestamp in `_time` on each row. Once the parts move, send another file with timestamps confined to the first few minutes of the earliest day.

With 20% headroom the 40 MiB hot budget starts applying pressure at 32 MiB. Closed partitions also qualify by age. The mover streams a part to S3, publishes the change in location and retires the local copy. Four closed days moved 54.05 MB in 0.905 seconds in our run. The current day stayed on NVMe.

Late events form new sorted runs alongside the cold base. By default the planner considers a rewrite after delta rows exceed one eighth of the base, after more than eight delta runs, or after 24 quiet hours. The test lowered all three thresholds. The largest eligible cold run by row count is the base. The planner computes the outer bounds of the remaining runs and finds the contiguous region of the base they touch, using sort keys and time bounds already in memory. Planning this range requires no S3 GETs.

**Which cold parts change?** (cold\_recompact)

Overlapping range

Disjoint range

**Part …RYE53**: plus a late run; …001d

**Part …Q39CN**: 130,530 rows; 4.8 MB

**Merge**: Read and rewrite

**Skip**: Keep the same ID

**Part …G0ZP**: 134,970 rows; 5.0 MB

**Part …Q39CN**: 130,530 rows; 4.8 MB

_The December 21 partition after late events arrived. The merge took 197 ms and left the second part in place. The abbreviated part IDs show which file changed._

Three cases matter when estimating rewrite cost.

- A delta wholly in a gap can become its own part if large enough. A small one can merge with a neighbor.
- A selected range covering at most 75% of the base parts can be rewritten alone. The threshold counts parts, so a single large file can still dominate bytes.
- A wider selection or missing key bounds sends the job to a full merge. Two small batches at opposite ends of a day can span every part between them.

```ppl
source=system.part_log
| where event_type = "tier_move" or event_type = "cold_recompact"
| sort _time
| fields event_type, partition, part_id, merged_from, rows, bytes_on_disk, duration_ms
```

```sql
SELECT event_type, partition, part_id, merged_from, rows, bytes_on_disk, duration_ms
FROM system.part_log
WHERE event_type IN ('tier_move', 'cold_recompact')
ORDER BY _time
```

In the patched run, the December 21 merge recorded 197 ms and 134,970 output rows in 5.0 MB. Its two inputs were a cold part and a delta. A second cold part, 130,530 rows in 4.8 MB, retained its identity. Comparing part IDs in `system.parts` before and after the write gives an independent check on the amount of history rewritten.

## Price a raw TiB

The trade-off extends to the bill. At the run's $0.4536 per instance-hour and a sustained 100.4 MiB/s, one raw TiB would use about 2.90 instance-hours ($1.32). The model adds 170,500 WAL PUTs and 872,000 flush, merge and manifest PUTs at $0.005 per thousand ($5.21). That gives **$6.53 per raw TiB** before retention, reads and idle time. It extrapolates a short burst. Changing the batch size or the spread of late events changes the PUT count.

At the measured 9.29x compression, one raw TiB occupies about 110.2 GiB. At the run’s $0.023 per GiB-month that adds $2.54 each month for the compressed parts alone. These estimates assume a same-region gateway endpoint. Keeping a server up between bursts incurs additional compute time.

If the shipper already produces immutable Parquet, you can [route creation events to SQS](https://lynxdb.org/blog/lake-indexing/#connect-s3-to-sqs) and leave the files in place. [The next article](https://lynxdb.org/blog/lake-indexing/) measures that path from SQS receipt through manifest publication.

### Contact

*   General inquiries: [contact@lynxdb.org](mailto:contact@lynxdb.org)
*   Support: [support@lynxdb.org](mailto:support@lynxdb.org)
