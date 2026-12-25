Source: https://lynxdb.org/

[Query S3 without a server See how](https://lynxdb.org/blog/serverless-logs/#move-the-query-to-s3)

# S3-native search and analytics

Search logs and analyze traces with SQL or PPL. Read local files, pipe in live events, or query Parquet and Iceberg on S3 without importing the data first.

[Install LynxDB](https://lynxdb.org/#install) [Read the docs](https://docs.lynxdb.org/)

## Keep logs on disk or in S3

Run `lynxdb server` to ingest logs as they arrive. Keep recent data on NVMe and move older partitions to S3, or use S3 as primary storage with a local cache. Search both hot and archived events in the Web UI.

[Run the server](https://docs.lynxdb.org/docs/getting-started/server-mode)

## How LynxDB searches your data

A trace lookup across a million events in 20 Parquet files on S3 took 199 ms with local NVMe indexes and 335 ms without them. [Warm medians on AWS m7gd.2xlarge](https://lynxdb.org/blog/serverless-logs/#measure-the-lifetime-of-the-cache)

### Filter and aggregate

Find the hosts returning the most HTTP 5xx errors and separate slow requests from fast ones. Write the query as a PPL pipeline or a SQL statement.

A PPL query in six steps: source=web, where status >= 500, eval slow = response\_time > 500, stats count() as errors by host and slow, sort by errors descending, head 10

### Extract fields at query time

Read JSON, syslog, and plain text without defining a schema first. Pull a status code or host from the original line when you need it.

A plain-text log line and the fields LynxDB extracts from it: \_time 2026-11-17 08:00:00.105, host web-03, level ERROR, status 502, msg GET /api/v1/users completed

### Skip irrelevant blocks

Token filters rule out blocks before a search reads them. On S3, optional indexes let LynxDB skip Parquet pages without changing the source files.

A search for one path against 48 storage blocks: three are read, the other 45 are skipped

## Measured on a billion events

JSONBench loads 1 billion Bluesky events as JSON and times five queries over them. Its combined score weighs the hot runs at 60%, the cold run at 20%, the size on disk and the load time at 10% each. Lower is better.

[See the raw results](https://github.com/lynxbase/ClickBench/tree/main/json/lynxdb)

AWS m6i.8xlarge. LynxDB measured on 20 November 2026 at commit ad9d7e3b; the other rows are the results published in ClickBench.

**Combined score**log scale

1.  LynxDB**×1.00**
2.  ClickHouse**×19.03**
3.  VictoriaLogs**×29.55**
4.  Elasticsearch**×65.22**
5.  OpenSearch**×399.68**

**Load time**log scale

1.  LynxDB**824 s**
2.  ClickHouse**6,042 s**
3.  VictoriaLogs**1,078 s**
4.  Elasticsearch**22,255 s**
5.  OpenSearch**64,360 s**

**Size on disk**GB

1.  LynxDB**92.7**
2.  ClickHouse**195.8**
3.  VictoriaLogs**121.4**
4.  Elasticsearch**384.7**
5.  OpenSearch**285.1**

| Hot query time | LynxDB | ClickHouse | VictoriaLogs | Elasticsearch | OpenSearch |
| --- | --- | --- | --- | --- | --- |
| **Q1** count by collection | 0.0012 s | 0.239 s | 0.033 s | 0.618 s | 19.922 s |
| **Q2** creates and users | 0.049 s | 2.767 s | 19.155 s | 4.930 s | 59.570 s |
| **Q3** creates by hour | 0.062 s | 2.302 s | 1.521 s | 14.213 s | 412.161 s |
| **Q4** first posters | 0.0028 s | 0.757 s | 5.914 s | 3.443 s | 6.960 s |
| **Q5** longest activity | 0.063 s | 0.805 s | 8.053 s | 3.887 s | 18.367 s |

## Stream logs from your existing shippers

Send events over OTLP, Elasticsearch bulk, Splunk HEC, Loki push, or syslog. Already writing Parquet to S3? [Index new files with SQS or Kafka](https://lynxdb.org/blog/lake-indexing/)

Kubernetes through Fluent Bit, Docker through its syslog driver, the OpenTelemetry Collector, Vector, Fluent Bit, Filebeat, Logstash, Splunk HEC senders, syslog daemons and files send logs to lynxdb server, which stores the 482 GB of JSON in JSONBench in 92.7 GB and answers PPL queries over them

*   Kubernetes Fluent Bit
*   Docker syslog driver
*   OpenTelemetry OTLP
*   Vector \_bulk
*   Fluent Bit \_bulk
*   Filebeat \_bulk
*   Splunk HEC HEC
*   Syslog UDP, TCP

*   NDJSON
*   CSV
*   Elasticsearch \_bulk
*   OTLP/HTTP
*   OTLP/gRPC
*   Splunk HEC
*   RFC 5424 syslog
*   RFC 3164 syslog
*   Combined access logs
*   key=value pairs
*   Plain text lines

## Install LynxDB

One open-source binary for Linux, macOS, and Windows. For SQL, `--lake`, and S3 storage, use the Go tab to build from `main`.

[Read the installation guide](https://docs.lynxdb.org/docs/getting-started/install)

```shell
curl -fsSL https://lynxdb.org/install.sh | sh
```

Picks the archive for your architecture and checks it against the release's SHA256SUMS.

```shell
brew install lynxbase/tap/lynxdb
```

One formula per release line too, such as lynxdb@26.11.

```shell
docker run -d -p 3100:3100 \
  -v lynxdb-data:/data \
  ghcr.io/lynxbase/lynxdb server \
  --addr 0.0.0.0:3100 --data-dir /data
```

Images for linux/amd64 and linux/arm64. Data stays on the volume.

```shell
go install \
  github.com/lynxbase/lynxdb/cmd/lynxdb@main
```

Requires Go 1.27 or later. Builds the CLI and server in one binary.

Check the binary

```console
$ lynxdb version --short
```

Apache 2.0 license [All releases](https://github.com/lynxbase/lynxdb/releases)

### [Query a log file without a server](https://docs.lynxdb.org/docs/getting-started/pipe-mode)

```console
$ lynxdb query --file app.log \
    'stats count() by level'
```

### [Load a log file into the server](https://docs.lynxdb.org/docs/getting-started/server-mode)

```console
$ lynxdb server
$ lynxdb ingest access.log --index web
```

### [Count events in Parquet on S3](https://lynxdb.org/blog/serverless-logs/#move-the-query-to-s3)

```console
$ lynxdb sql --lake s3://my-bucket/logs/ \
    'SELECT count(*) FROM main'
```

### Contact

*   General inquiries: [contact@lynxdb.org](mailto:contact@lynxdb.org)
*   Support: [support@lynxdb.org](mailto:support@lynxdb.org)
