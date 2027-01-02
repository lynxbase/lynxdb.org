Source: https://lynxdb.org/

[LynxDB on S3 Read the series](https://lynxdb.org/blog/s3-storage/)

# Search logs where they live.

Run SQL or PPL on local files, Parquet in S3, and Apache Iceberg tables. One open-source database, one binary.

[Quick start](https://docs.lynxdb.org/docs/getting-started/quickstart/) [GitHub](https://github.com/lynxbase/lynxdb)

## Keep logs on disk or in S3

Run `lynxdb server` to ingest logs as they arrive. Keep recent data on NVMe and move older partitions to S3, or use S3 as primary storage with a local cache. Search both hot and archived events in the Web UI.

[Run the server](https://docs.lynxdb.org/docs/getting-started/server-mode)

## Benchmarks

LynxDB

**4.22×** faster than ClickHouse (70/71)

1 billion OpenTelemetry events · 71 warm SQL queries, geometric mean

[View results](https://benchmark.lynxdb.org/systems/searchbench?scale=1b&version=27.1.1.16&metric=hot)

Completed first · Log scale, lower is better

LynxDB on AWS m6i.8xlarge · Peers on GCP n2-standard-32

Methodology

SearchBench log-search subset (71 SQL queries: 32 count, 14 group-by, 16 recent-log, and 9 trace-join). Only SereneDB and LynxDB completed all 71 queries. SereneDB ranks first overall (×1.43 vs ×2.90, loading in 310 s vs 920 s) and leads on count (1.76 s vs 8.73 s) and group-by (2.25 s vs 5.06 s); LynxDB leads on trace joins (3.95 s vs 13.91 s), recent logs (126 ms vs 208 ms), and disk size (35.15 GiB vs 112.22 GiB). Each host had 32 vCPUs and approximately 128 GiB of RAM; CPU models and disks differed. Search time shows the geometric mean of relative warm query times ((t + 10 ms) / (best + 10 ms)); engines completing more queries rank first.

LynxDB 27.1.1.16, 1 January 2027. Query result caching was disabled. LynxDB uses indexes to skip blocks that cannot match a filter. [How block skipping works](https://lynxdb.org/blog/serverless-logs/#what-a-count-can-skip)

## Search a petabyte of logs in S3

Keep Parquet files in your bucket. Configure S3 to notify SQS when new files arrive. LynxDB writes a small index beside the data. [How the S3 indexer works](https://lynxdb.org/blog/lake-indexing/)

Example workload: 1 PB of Parquet in one S3 bucket across six datasets. The lake indexer reads the files named in SQS notifications and writes `.lxidx` sidecars to S3.

## Start with one log file

Install LynxDB and run your first SQL or PPL query on a local file. No server required.

[Quick start](https://docs.lynxdb.org/docs/getting-started/quickstart/)

```shell
curl -fsSL https://lynxdb.org/install.sh | sh
```

Download [x86\_64](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-linux-amd64.tar.gz) [ARM64](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-linux-arm64.tar.gz) [ARMv7](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-linux-armv7.tar.gz)

```shell
brew install lynxbase/tap/lynxdb
```

Download [Apple Silicon](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-darwin-arm64.tar.gz) [Intel](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-darwin-amd64.tar.gz)

Download [Windows x64 (.zip)](https://dl.lynxdb.org/dist/v26.12.5.80-stable/lynxdb-26.12.5.80-windows-amd64.zip)

Unzip the archive and open PowerShell in the extracted folder.

```shell
.\lynxdb.exe version --short
```

```shell
docker run -d -p 3100:3100 \
  -v lynxdb-data:/data \
  ghcr.io/lynxbase/lynxdb server \
  --addr 0.0.0.0:3100 --data-dir /data
```

Runs the server on port 3100 with a persistent data volume.

```shell
go install github.com/lynxbase/lynxdb/cmd/lynxdb@main
```

Requires Go 1.27 or later. Builds the CLI and server from main.

```shell
git clone https://github.com/lynxbase/lynxdb.git
cd lynxdb
go build -o lynxdb ./cmd/lynxdb/
```

Clone from GitHub and build locally with Go 1.27 or later.

[Installation guide](https://docs.lynxdb.org/docs/getting-started/install/) [All releases](https://github.com/lynxbase/lynxdb/releases)

### Contact

*   General inquiries: [contact@lynxdb.org](mailto:contact@lynxdb.org)
*   Support: [support@lynxdb.org](mailto:support@lynxdb.org)
