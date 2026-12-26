/*
  Illustrative workloads for the marketing console. Times, rates, memory,
  file ranges and hit locations are simulated, not benchmark measurements.
  The JSONBench result uses the 1B Bluesky collection counts from the
  measurement run on 657aa79f (lynxdb-bench s20261125b, job 001).
*/
export const count = new Intl.NumberFormat('en').format;

// Each example runs the same query on the same 500 MB of access events.
// A stream is split into batches after decoding, not into parallel HTTP requests.
const sources = [
  ['Glob', "lynxdb query --file './logs/api-*.ndjson.gz'", '20 gzip files · ./logs/', 'Inflate gzip', 8, 156],
  ['File', 'lynxdb query --file ./logs/api.ndjson', '1 local file · NDJSON', 'Read file', 10, 124],
  ['HTTP', 'curl -fsSL https://example.org/api.ndjson |\n  lynxdb query --file -', 'HTTPS · standard input', 'Read stream', 4, 132],
  ['S3', 'lynxdb query --lake s3://acme/api/', 'S3 · Parquet row groups', 'Read Parquet', 6, 148],
  ['tar.gz', 'tar -xOzf ./logs/edge.tar.gz |\n  lynxdb query --file -', 'tar.gz · standard input', 'Extract logs', 7, 152],
];

const localExamples = sources.map(([label, input, start, read, rate, peak]) => {
  const ms = Math.round(4000 / rate);
  return {
    label, start, rate, peak,
    context: 'Local execution · No server',
    command: `${input} --format table \\
  "where status >= 500
   | stats count() as errors by service
   | sort - errors"`,
    scan: 'Parallel filter', action: 'Scan', item: 'batches', files: 500,
    hits: [12, 38, 89, 113, 141, 196, 209, 250, 294, 319, 365, 382, 408, 467, 489],
    key: ['No 5xx', 'HTTP 5xx'], laneCount: 'hits',
    stats: (n, hits) => `${n} MB · ${count(n * 5000)} rows · ${hits} matched`,
    operation: 'Errors by service',
    stages: [[read, 0, ms], ['Filter 5xx', 18, ms + 16], ['Count & sort', ms - 42, ms + 48]],
    result: `errors    service
     7    gateway
     5    payments
     3    inventory`,
    summary: '15 errors · 3 services',
  };
});

// Positions are absolute item offsets, so the terminal, per-lane counts
// and highlighted groups still agree when the next batch replaces a row.
export const chapters = [
  {
    label: 'Parquet',
    context: '1 PB on S3 · Parquet',
    command: `lynxdb query --lake s3://acme/otel/hour=14/ \\
  --index-dir ./index --analyze \\
  "where trace_id = '4bf92f3577b34da6a3ce929d0e0e4736'
   | stats count() as spans by service | sort - spans"`,
    start: 'S3 · 1 PB archive · 2,000 files in hour=14',
    scan: 'Parallel index scan', action: 'Scan', item: 'indexes',
    hits: [57, 245, 693, 845, 923, 1374, 1640, 1871, 1885],
    key: ['Skipped', 'Candidate'], laneCount: 'hits',
    stats: (n, hits) => `${count(n * 32)} blocks checked · ${count(n * 32 - hits)} skipped · ${hits} opened`,
    operation: 'Trace lookup', stages: [['Index probe', 0, 148], ['Read pages', 23, 171], ['Aggregation', 103, 189]],
    rate: 8, peak: 144,
    result: `service         spans
gateway            12
payments            7
inventory           3`,
    summary: '22 spans · 3 services',
  },
  { label: 'Local first', sources: localExamples },
  {
    label: 'S3 + SQS',
    context: 'S3 events · 32 workers',
    command: `lynxdb sql 'SYSTEM RESUME LAKE INDEXER otel'`,
    start: 'otel · 32 workers · s3://acme/otel/',
    scan: 'Parallel indexing', action: 'Drain', item: 'messages',
    hits: [84, 193, 434, 701, 832, 871, 1316, 1820],
    key: ['New file', 'Already indexed'], laneCount: 'reused',
    stats: (n, hits) => `${count(n - hits)} indexes written · ${hits} reused · ${count(2000 - n)} pending`,
    operation: 'S3 source reads', stages: [['Fetch files', 0, 2080], ['Build .lxidx', 90, 2370], ['Publish & ack', 2370, 2640]],
    rate: 7, peak: 597,
    result: `S3 objects fetched       1,992
Manifest epoch              42

indexer     indexed    reused    failed
otel          1,992         8         0`,
    summary: 'Manifest published · 2,000 messages acknowledged',
  },
  {
    label: 'Iceberg',
    context: 'Apache Iceberg · Snapshot 42',
    command: `lynxdb sql --lake s3://acme/traces/ \\
  --lake-snapshot 42 \\
  "SELECT service, count(*) AS errors FROM main
   WHERE status = 503 GROUP BY service"`,
    start: 'Snapshot 42 pinned · 2,000 files in the manifest',
    scan: 'Manifest pruning', action: 'Check', item: 'files',
    hits: [21, 107, 143, 451, 652, 1172, 1433, 1540, 1742, 1746, 1927],
    key: ['Pruned', 'Selected'], laneCount: 'kept',
    stats: (n, hits) => `${count(n - hits)} files pruned · ${hits} opened · snapshot 42`,
    operation: 'Snapshot query', stages: [['File stats', 0, 122], ['Read status', 15, 154], ['Group rows', 78, 171]],
    rate: 6, peak: 128,
    result: `service        errors
payments           38
gateway            21
inventory           6`,
    summary: '65 errors · 3 services',
  },
  {
    label: 'Costs',
    context: '1 PB on S3 · Storage estimate',
    command: `lynxdb index-lake s3://acme/logs/sample/ \\
  --index-prefix s3://acme/index/sample/ \\
  --workers 8 --max-memory 2gb`,
    start: '100 GB sample · 2,000 Parquet files · 8 workers',
    scan: 'Index storage', action: 'Index', item: 'files',
    key: ['Pending', '.lxidx written'],
    stats: n => `${(n / 20).toFixed(1)} GB source · ${count(n * 1.125)} MB of indexes`,
    operation: 'Index build', stages: [['Read S3', 0, 80000], ['Encode', 600, 85700], ['Write index', 920, 89000]],
    rate: 9, peak: 836,
    result: `Estimated storage for 1 PB at 2.25% overhead
  Second copy      1,000 TB
  .lxidx files      22.5 TB`,
    summary: '977.5 TB less storage than a second copy',
  },
  {
    label: 'JSONBench',
    context: 'Bluesky · 1 billion events',
    command: `lynxdb query --analyze \\
  "source=bluesky
   | stats count() as events by commit.collection
   | sort - events | head 3"`,
    start: 'bluesky · 1,000,000,000 events · 1,000 files',
    scan: 'Parallel aggregation', action: 'Count', item: 'files',
    key: ['Pending', 'From index'], files: 1000,
    stats: n => `${count(n * 1000000)} events counted · 0 data blocks opened`,
    operation: 'Count by collection', stages: [['Read index', 0, 18], ['Sum counts', 2, 21], ['Sort top 3', 21, 23]],
    rate: 5, peak: 64,
    result: `commit.collection             events
app.bsky.feed.like       473,243,192
app.bsky.graph.follow    332,659,015
app.bsky.feed.post        94,474,144`,
    summary: '3 rows · index only',
  },
];
