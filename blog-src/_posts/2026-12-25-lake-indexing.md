---
layout: post
seriesPart: 2
seriesLabel: Indexing
title: "When can a Parquet indexer delete an SQS message?"
authors: ["Evgenii Orlov"]
thumb: thumb.png
image: thumb.png
excerpt: "We killed the indexer after it wrote 40 sidecars but before it published their manifest. The recovery path depends on which write you acknowledge. The same choice determines what 362.62 files per second means."
tags: ["Storage"]
---

An investigator looking for a failed transaction needs the original log body, even if nobody has searched that month's archive since it landed. Copying every Parquet row into a second database buys a faster search at the price of another ingest pipeline and another retention policy. We kept the original S3 objects and gave the indexer permission to write only under a separate prefix.

That leaves two writes to coordinate. A worker can finish a search index for one object while every reader still sees yesterday's list of indexes. In that interval, deleting the queue message removes the easiest way to recover after a crash.

<figure class="fig">
<div class="fig-panel">
<div class="fig-head"><b>A crash between two writes</b><span>40 Parquet objects</span></div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>Sidecars written to S3</b><span>40 conditional PUTs succeeded. CURRENT still points to the old snapshot.</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-dash">
<div class="fig-dash__label">Worker killed before manifest publication</div>
<div class="fig-cols">
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>ack_mode = manifest</b><span>Receipts held by worker</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>SQS redelivery</b><span>40 retries find existing keys</span><em>40 HTTP 412 responses</em></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Publish CURRENT</b><span>40 manifest entries</span></div>
</div>
<div class="fig-ladder" style="--ladder:minmax(0,1fr)">
<div class="fig-box"><b>ack_mode = sidecar</b><span>Receipts already deleted</span></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Backfill</b><span>Recover existing sidecars</span><em>0 source GETs</em></div>
<span class="fig-arrow fig-arrow--down"></span>
<div class="fig-box"><b>Publish CURRENT</b><span>40 manifest entries</span></div>
</div>
</div>
</div>
</div>
</div>
<figcaption>Two crash tests on the validation build, each with 40 SQS messages. Both recovered every entry. Only the early acknowledgement path required a backfill.</figcaption>
</figure>

## One index per object revision

Take a producer that closes a file every few seconds. S3 delivers an object-created event. LynxDB decodes the bucket and key, checks the configured source prefix and resolves the size and ETag. If the event already supplies both, the worker can avoid a metadata request. The key alone would be unsafe. A compactor can replace the object between notification and consumption.

The worker starts at the end of the file. It reads up to 128 KiB to find the Parquet footer and uses the schema and column offsets there to plan the forward read. The validation build retains those bytes. If the whole object fits, the decoder already has its input. On a larger file, read-ahead stops where the saved tail begins. Every ranged read carries an `If-Match` condition on the source ETag.

The decoder splits each row group into virtual blocks with a target of 16,384 rows. A block never crosses a row group. As pages pass through memory, the builder records byte ranges in `PageDir`, including for files where the producer omitted an offset index. It can later identify the pages that overlap a surviving block without storing a second copy of the log body.

The resulting `.lxidx` file starts with a 64-byte `LXIX` v1 header. Filter groups, word directories and posting lists precede a metadata region called the hotcache. A 32-byte trailer locates that region. A reader can fetch the block directory and exact counts first, then decide which other regions to read. Set `puffin: true` to package the payload as a `lynxdb-lxidx-v1` blob in an Apache Iceberg Puffin file with `PFA1` magic. Writing that object alone does not commit an Iceberg snapshot.

On 2,000 files containing four million rows, sidecars averaged 2,648 bytes. That works out to **5.30 MB of sidecars for 235 MB of compressed Parquet, or 2.25%**, excluding manifests. The writer's default limit is 5.5% per file. When space runs out it drops staged word indexes first, then optional filter groups, then value and time counts. If even the minimum layout exceeds the limit, the build fails. A small sidecar can therefore mean more work at query time.

## Two different reasons for an HTTP 412

A failed conditional read means the source changed. In a test we overwrote a 150.4 MB object 450 ms into indexing. The next range request failed with 412. The worker fetched fresh metadata and indexed the replacement. Without the condition, offsets derived from one revision could point into compressed pages from another.

A failed conditional **write** can mean another worker already did the work. The sidecar key includes a hash of the canonical source URI, the size and a sanitized ETag. The first four hexadecimal digits of the hash distribute keys across 65,536 possible directories. A create with `If-None-Match: *` wins once per key. A second worker can use the existing sidecar after a 412.

Publication proceeds separately. The flusher merges pending entries into an immutable, Zstd-compressed `LXSM` v1 snapshot. It then updates `v1/_lxidx_manifest/CURRENT` to point to the new snapshot, conditional on the previous pointer's ETag. If another publisher advanced the pointer, the loser reloads the winning snapshot, merges its pending changes and retries. This compare-and-swap prevents two disjoint batches from silently replacing each other.

Until readers see a matching manifest entry, they can scan the source Parquet directly. During one overwrite, the query reported a missing sidecar and returned the replacement rows before EventBridge caught up 1.2 seconds later. **Queue lag changes the amount of work a reader does.** A query that lists the source can still find the new file.

## Kill the process between writes

We sent 40 messages, waited for sidecars to land and killed the process before publication. We repeated the test with each acknowledgement setting on the validation build.

| Acknowledgement | State after the kill | Recovery |
| --- | --- | --- |
| `manifest` | 40 receipts held | SQS redelivered all 40. Conditional writes recorded 40 races. The new manifest contained 40 entries. |
| `sidecar` | Receipts deleted, 40 unlisted objects | A backfill found the existing objects and published 40 entries at epoch 1 with zero source Parquet GETs. |

Early acknowledgement shifts work to reconciliation. The patched backfill probes deterministic keys and reads sidecar trailers to recover metadata. Schedule that pass if you choose `sidecar`. With Kafka the worker commits only contiguous completed offsets per partition. Finishing offset 102 cannot advance the committed position past an unfinished 101.

A worker can also outlive its initial SQS visibility lease. One five-file envelope covered 752 MB and took 50.79 seconds to process on a single worker. A heartbeat every two seconds extended a seven-second lease with `ChangeMessageVisibility`. We saw zero redeliveries. Expiry is still possible during a network failure, so the conditional writes matter even when heartbeats are enabled.

## Connect S3 to SQS

Use a fresh bucket you own in `eu-north-1` and fresh Standard queues in the same account. Set `BUCKET` to the bucket name first. These commands use the AWS CLI and `jq`. Both the bucket notification command and the queue policy command replace existing settings. Merge with the current configuration if you reuse resources.

```shell
export AWS_REGION=eu-north-1
: "${BUCKET:?Set BUCKET to your test bucket name}"
export BUCKET
account=$(aws sts get-caller-identity --query Account --output text)
base="arn:aws:sqs:${AWS_REGION}:$account"
aws sqs create-queue --queue-name otel-failed
attrs=$(jq -nc --arg target "${base}:otel-failed" '{
  VisibilityTimeout:"60",
  RedrivePolicy:({deadLetterTargetArn:$target,maxReceiveCount:"3"}|tojson)
}')
QUEUE_URL=$(aws sqs create-queue --queue-name otel-created \
  --attributes "$attrs" --query QueueUrl --output text)
export QUEUE_URL

policy=$(jq -nc --arg q "${base}:otel-created" --arg acct "$account" \
  --arg b "arn:aws:s3:::$BUCKET" '{
  Version:"2012-10-17", Statement:[{
    Effect:"Allow", Principal:{Service:"s3.amazonaws.com"},
    Action:"sqs:SendMessage", Resource:$q,
    Condition:{ArnEquals:{"aws:SourceArn":$b},
               StringEquals:{"aws:SourceAccount":$acct}}
  }]
}')
aws sqs set-queue-attributes --queue-url "$QUEUE_URL" \
  --attributes "$(jq -nc --arg p "$policy" '{Policy:$p}')"
```

Once the policy has propagated, route only new Parquet objects from the source directory. Restricting the prefix keeps sidecar writes out of the queue.

```shell
notification=$(jq -nc --arg q "${base}:otel-created" '{
  QueueConfigurations:[{
    QueueArn:$q, Events:["s3:ObjectCreated:*"],
    Filter:{Key:{FilterRules:[
      {Name:"prefix",Value:"otel/logs/"},
      {Name:"suffix",Value:".parquet"}
    ]}}
  }]
}')
aws s3api put-bucket-notification-configuration --bucket "$BUCKET" \
  --notification-configuration "$notification"
```

Give the server role `s3:ListBucket` for the relevant prefixes, `s3:GetObject` for source and index objects, and `s3:PutObject` only under `indexes/otel/`. On the input queue grant `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility` and `sqs:GetQueueAttributes`. The queue's redrive policy handles transfers to the dead-letter queue.

Save this as `lynxdb.yaml` on the worker host. Pass the exported variables to the server process. The listener is local to the host.

```yaml
listen: 127.0.0.1:3100
data_dir: ./lake-worker
lake:
  max_total_memory: 4gb
  indexers:
    - name: otel
      enabled: true
      queue:
        type: sqs
        sqs:
          queue_url: "${QUEUE_URL}"
          region: eu-north-1
          format: aws_s3_notification
          visibility_timeout: 60s
          heartbeat_interval: 20s
          max_delivery_attempts: 3
      source:
        bucket: "${BUCKET}"
        prefix: otel/logs/
        region: eu-north-1
      sidecar_store:
        type: s3
        s3:
          bucket: "${BUCKET}"
          prefix: indexes/otel/
          region: eu-north-1
      options:
        workers: 16
        max_memory: 2gb
        ack_mode: manifest
        manifest_flush_every: 128
        manifest_flush_interval: 5s
```

Start the worker with `lynxdb server --config lynxdb.yaml`. The validation build gives each of these 16 workers a budget of 128 MiB from the 2 GiB indexing pool. The pool accounts for indexing allocations. It does not cap total process RSS.

Run a one-time pass in another shell with the same bucket and region. Notifications cover new writes, so this pass picks up objects that predate the rule. In a 100-file overlap test, the live consumer and backfill skipped 51 existing objects between them and published exactly 100 entries.

```shell
export LAKE="s3://$BUCKET/otel/logs/"
export INDEX="s3://$BUCKET/indexes/otel/"
lynxdb index-lake "$LAKE" --index-prefix "$INDEX" \
  --region eu-north-1 --workers 8 --max-memory 2gb
```

## Check publication and search the archive

Run the following on the server with `lynxdb query` or `lynxdb sql`. The table shows two rows projected from the benchmark capture after pausing both indexers. On the example server the indexer name is `otel`.

```ppl
source=system.lake_indexers
| fields name, files_indexed, files_dlq, manifest_epoch
| sort name
```

```sql
SELECT name, files_indexed, files_dlq, manifest_epoch
FROM system.lake_indexers ORDER BY name
```

```console
┌───────────┬───────────────┬────────────────┬─────────────────────┐
│ files_dlq │ files_indexed │ manifest_epoch │ name                │
├───────────┼───────────────┼────────────────┼─────────────────────┤
│         0 │         2,000 │             17 │ ceiling_patched_w16 │
│         0 │         2,000 │              9 │ ceiling_patched_w32 │
└───────────┴───────────────┴────────────────┴─────────────────────┘
```

If `files_dlq` increases, inspect the failed deliveries before replaying them. Three damaged Parquet files and two malformed envelopes reached the dead-letter queue after three attempts each. All ten healthy files in that batch finished.

```ppl
source=system.lake_indexer_errors
| where action = "left_for_sqs_dlq"
| fields ts, indexer, source_uri, attempts, error
```

```sql
SELECT ts, indexer, source_uri, attempts, error
FROM system.lake_indexer_errors
WHERE action = 'left_for_sqs_dlq'
```

For the archive itself, pass the next query as the final argument to `lynxdb query` for PPL or `lynxdb sql` for SQL. Save the selected expression below as `incident.ppl` or `incident.sql` and run the matching command.

```shell
lynxdb query --lake "$LAKE" --index-prefix "$INDEX" \
  --region eu-north-1 --cache-dir ./lake-cache --analyze "$(cat incident.ppl)"
lynxdb sql --lake "$LAKE" --index-prefix "$INDEX" \
  --region eu-north-1 --cache-dir ./lake-cache --analyze "$(cat incident.sql)"
```

The incident search matches two patterns in an OpenTelemetry log body. In both dialects each underscore matches any one character. For example, `deadlockAtxA99481` also matches the first pattern. Inspect the matching bodies before treating the count as evidence for one specific ID.

```ppl
source=main
| where like(body, "%deadlock_tx_99481%")
     or like(body, "%oom_killer_invoked_shard_42%")
| stats count() by severity_text
```

```sql
SELECT count(*) AS "count()", severity_text FROM main
WHERE body LIKE '%deadlock_tx_99481%'
   OR body LIKE '%oom_killer_invoked_shard_42%'
GROUP BY severity_text
```

```console
┌─────────┬───────────────┐
│ count() │ severity_text │
├─────────┼───────────────┤
│       1 │ ERROR         │
│       1 │ FATAL         │
└─────────┴───────────────┘
(2 rows)
```

On the 20-file, one-million-row OTel corpus (56.21 MB, half Snappy and half Zstd) on the Graviton host described below, the warm PPL run visited two Tier 1 blocks and issued zero remote GETs. A cold reader still needs the matching pages. The [serverless query walkthrough](/blog/serverless-logs/) measures that difference.

## The cost of the last acknowledgement

We ran the burst in Stockholm on December 25, 2026 on one `m7gd.2xlarge` with eight Graviton3 vCPUs, 32 GiB RAM, XFS on local NVMe and an S3 gateway endpoint. Each of 2,000 `lynxdb_v1` messages described one Parquet file. Half used Zstd and half Snappy. The mean was 117.5 KB. These results compare development build `0d26260e` with the AWS validation branch, using Go 1.27.5 with NEON. Direct S3 notifications above use a different envelope.

| Measurement | Baseline, 16 workers | Patched, 16 | Patched, 32 |
| --- | ---: | ---: | ---: |
| Flush threshold, entries | 128 | 128 | 256 |
| Active drain | 23.114 s | 11.155 s | 5.515 s |
| Files/s while draining | 86.53 | 179.29 | 362.62 |
| Compressed MB/s | 10.17 | 21.07 | 42.61 |
| Final manifest durable | 23.367 s | 15.295 s | 10.263 s |
| Peak RSS | 411.6 MiB | 409.7 MiB | 596.8 MiB |
| Source GETs | 4,000 | 2,000 | 2,000 |
| Manifest snapshots | 88 | 17 | 9 |
| SQS delete calls | 2,000 | about 201 | about 201 |

<figure class="fig">
<div class="fig-panel">
<div class="fig-group">
<div class="fig-head"><b>Sidecars written during the burst</b><span>files per second</span></div>
<ol class="fig-bars">
<li class="fig-bar"><span>Baseline, 16</span><span class="fig-track"><i style="--w: 21.63%"></i></span><b>86.53</b></li>
<li class="fig-bar"><span>Patched, 16</span><span class="fig-track"><i style="--w: 44.82%"></i></span><b>179.29</b></li>
<li class="fig-bar is-lx"><span>Patched, 32</span><span class="fig-track"><i style="--w: 90.66%"></i></span><b>362.62</b></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i style="--x: 25%">100</i><i style="--x: 50%">200</i><i style="--x: 75%">300</i><i style="--x: 100%">400</i></span></div>
</div>
<div class="fig-group">
<div class="fig-head"><b>Time until all entries were published</b><span>seconds</span></div>
<ol class="fig-bars">
<li class="fig-bar"><span>Baseline, 16</span><span class="fig-track"><i style="--w: 97.36%"></i></span><b>23.367 s</b></li>
<li class="fig-bar"><span>Patched, 16</span><span class="fig-track"><i style="--w: 63.73%"></i></span><b>15.295 s</b></li>
<li class="fig-bar is-lx"><span>Patched, 32</span><span class="fig-track"><i style="--w: 42.76%"></i></span><b>10.263 s</b></li>
</ol>
<div class="fig-axis" aria-hidden="true"><span><i style="--x: 0%">0</i><i style="--x: 25%">6</i><i style="--x: 50%">12</i><i style="--x: 75%">18</i><i style="--x: 100%">24</i></span></div>
</div>
</div>
<figcaption>The same 2,000 files, 235 MB of compressed Parquet, on one m7gd.2xlarge. The first two runs used a 128-entry flush threshold. The 32-worker run used 256.</figcaption>
</figure>

At fixed concurrency, throughput doubled. Reusing the footer buffer halved the measured source requests. Moving manifest publication off the workers let a background loop combine pending entries while workers started the next file. Cumulative mutex delay fell from 118,960 ms to 34.02 ms. The first number exceeds wall time because multiple goroutines waited together.

At 32 workers the final partial batch waited for the five-second flush timer. Measured through durable publication the rate was **194.9 files/s**. Use that number to estimate the time to finish a finite backlog. Use the active rate to estimate instance time only if work keeps arriving.

At the run's rates, scaling the patched request counts to 100,000 files gives 100,450 S3 reads at $0.0004 per thousand, 100,900 writes at $0.005 per thousand and about 20,250 SQS consumer calls at $0.40 per million. The sum is **$0.5528 in API charges**. At $0.4536 per instance-hour, 276 seconds of active compute adds about $0.0347, bringing the projection to **$0.5875**. It excludes producer sends, idle time, storage and subsequent queries.

About 91% of those API dollars pay for writes. Even a worker that reads every source byte for free still spends $0.50 writing one sidecar per file. If you control the producer, measure the effect of closing fewer, larger files before adding another worker.
