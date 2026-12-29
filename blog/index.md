Source: https://lynxdb.org/blog/

# Blog

Querying logs with LynxDB, how its engine reads them, and what each release changes.

[Feed](https://lynxdb.org/blog/feed.xml)

Engine

29 December 2026 · 15 min read

## [How to cache 4 GiB in Go without making the garbage collector scan it](https://lynxdb.org/blog/go-cache-gc/)

In a LynxDB test, filling a cache with 4 GiB of data added just 350 KiB to the part of memory that Go’s garbage collector scans for pointers. How can it skip the data itself?

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

LynxDB on S3 · 1

25 December 2026 · 9 min read

## [Five S3 reads for a trace, zero on the second pass](https://lynxdb.org/blog/s3-storage/)

A trace lookup over 1,002,000 events took 123.85 ms with empty caches and 0.84 ms warm. The result cache was off. We follow the bytes from the write-ahead log to the five S3 ranges, then measure what a late batch costs after a partition has moved off NVMe.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

LynxDB on S3 · 2

25 December 2026 · 9 min read

## [When can a Parquet indexer delete an SQS message?](https://lynxdb.org/blog/lake-indexing/)

We killed the indexer after it wrote 40 sidecars but before it published their manifest. The recovery path depends on which write you acknowledge. The same choice determines what 362.62 files per second means.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

LynxDB on S3 · 3

25 December 2026 · 8 min read

## [When should a log query outlive its process?](https://lynxdb.org/blog/serverless-logs/)

A count over a million events took 165 ms against raw Parquet, 244 ms with remote indexes and 93 ms with local indexes. All three ran in the CLI. The cost of the next investigation depends on which files, indexes and caches survive the first one.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

LynxDB on S3 · 4

25 December 2026 · 9 min read

## [What lets a trace lookup skip 64 of 65 blocks?](https://lynxdb.org/blog/query-speed/)

One trace lookup read five S3 ranges. A substring search that opened just one more block needed 35. The difference starts with what the predicate can prove before the reader opens a page.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

Engine

27 November 2026 · 16 min read

## [Twenty-eight bytes from the end: inside the LynxDB engine](https://lynxdb.org/blog/inside-the-lynxdb-engine/)

LynxDB opens a part file from its last 28 bytes, which locate a footer that describes every block: its first sort key, its key runs, its rows per hour. This post follows the Bluesky events from JSON lines into that footer, shows which queries end there and what the design costs, and sets each piece beside ClickHouse's MergeTree.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

Benchmarks

27 November 2026 · 17 min read

## [Fourteen blocks of 61,246: how LynxDB answers JSONBench in 0.18 s](https://lynxdb.org/blog/lynxdb-on-jsonbench/)

LynxDB answers JSONBench's five queries over 1 billion Bluesky events in 0.18 s on a warm cache; ClickHouse's published result is 6.9 s. Most of the answer comes from metadata kept per block: the exact distinct count in Q2 opens 14 of 61,246 blocks. Without its sort key LynxDB takes 10.2 s, and ClickHouse is faster.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

Using LynxDB

27 November 2026 · 4 min read

## [Five questions for an access log, answered from the shell](https://lynxdb.org/blog/querying-an-access-log/)

lynxdb query loads a log file, runs one PPL query over it and exits, with no server to start. We ask a 1,000-line access log where its server errors come from and when they happened.

[Evgenii Orlov](https://lynxdb.org/blog/@evgenii.orlov/)

### Contact

*   General inquiries: [contact@lynxdb.org](mailto:contact@lynxdb.org)
*   Support: [support@lynxdb.org](mailto:support@lynxdb.org)
