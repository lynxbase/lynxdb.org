// Snapshot of benchmark.lynxdb.org/api/v1/suites/{suite}?scale={scale}&version={version}.
// Each row holds warm query time (geometric-mean score on SearchBench; total seconds elsewhere),
// storage (bytes), load time (s), and completed queries when a suite has partial runs.
const search = {
  suite: 'searchbench',
  version: '27.1.1.16',
  build: 'LynxDB 27.1.1.16, 1 January 2027.',
  relative: true,
  totalQueries: 71,
  queries: '71 warm SQL queries · geometric mean',
  machine: 'LynxDB on AWS m6i.8xlarge · Peers on GCP n2-standard-32',
};
const workloads = {
  logs: {
    ...search, scale: '1b', dataset: '1 billion OpenTelemetry events',
    rows: 1e9,
    method: 'SearchBench log-search subset (71 SQL queries: 32 count, 14 group-by, 16 recent-log, and 9 trace-join). Only SereneDB and LynxDB completed all 71 queries. SereneDB ranks first overall (×1.43 vs ×2.90, loading in 310 s vs 920 s) and leads on count (1.76 s vs 8.73 s) and group-by (2.25 s vs 5.06 s); LynxDB leads on trace joins (3.95 s vs 13.91 s), recent logs (126 ms vs 208 ms), and disk size (35.15 GiB vs 112.22 GiB). Each host had 32 vCPUs and approximately 128 GiB of RAM; CPU models and disks differed.',
    results: {
      SereneDB: [1.434251, 120492957248, 309.557, 71],
      LynxDB: [2.904606, 37741876313, 919.858, 71],
      ClickHouse: [12.271461, 179451220292, 400.743, 70],
      'Elasticsearch DSL': [4.64363, 164514773135, 11911.485, 67],
      OpenSearch: [9.903395, 146603821835, 11593.821, 62],
      Quickwit: [2.373234, 137915568128, 6735.221, 58],
      VictoriaLogs: [29.22784, 53869102743, 5565.192, 57],
    },
  },
  archive: {
    ...search, scale: '10b', dataset: '10 billion OpenTelemetry events',
    rows: 1e10,
    method: 'SearchBench log-search subset (71 SQL queries) across the three engines with 10B runs. SereneDB and LynxDB completed all 71 queries; ClickHouse completed 60 warm queries. SereneDB ranks first overall (×1.47 vs ×4.73, loading in 3,034 s vs 9,348 s) and leads on count (15.0 s vs 112.1 s), group-by (21.4 s vs 73.1 s), and recent logs (252 ms vs 328 ms); LynxDB leads on trace joins (43.3 s vs 344.4 s), stores 10B rows in 343.83 GiB vs 1,122.25 GiB, and sustains 98.4% of its 1B ingest rate. Each host had 32 vCPUs and approximately 128 GiB of RAM; CPU models and disks differed.',
    results: {
      SereneDB: [1.465376, 1205008745517, 3033.785, 71],
      LynxDB: [4.730464, 369182589441, 9348.489, 71],
      ClickHouse: [19.635355, 1801826790194, 4054.769, 60],
    },
  },
  json: {
    suite: 'jsonbench', version: '7791d8b', build: 'LynxDB build 7791d8b, 27 December 2026.',
    scale: '1000m', dataset: '1 billion Bluesky JSON lines',
    queries: '5 warm queries', machine: 'AWS m6i.8xlarge · 32 vCPUs · 128 GiB RAM',
    rows: 999999241, input: 482.1e9, ingest: 459.3,
    method: 'JSONBench Q1–5. LynxDB rejected 759 malformed lines and flattened nested fields. Load time includes 459.3 s of ingestion and 723.35 s of compaction. Quickwit did not complete ingestion.',
    results: {
      LynxDB: [0.158884, 100548122315, 1182.65],
      ClickHouse: [3.739, 195786684093, 5883.897],
      VictoriaLogs: [34.676963, 121355378338, 1077.838],
      Elasticsearch: [27.091, 384737949332, 22255.087],
      OpenSearch: [516.98, 285091599049, 64359.732],
    },
  },
  hits: {
    suite: 'clickbench', version: '7791d8b', build: 'LynxDB build 7791d8b, 27 December 2026.',
    scale: '100m', dataset: '100 million web requests',
    queries: '43 warm queries', machine: 'AWS c8g.4xlarge · 16 vCPUs · 32 GiB RAM',
    rows: 99997497,
    method: 'ClickBench Q1–43 on 99,997,497 rows. LynxDB loaded 100 Parquet files on gp3 with background merges. ClickHouse used gp2. Both disks were configured for comparable throughput.',
    results: {
      LynxDB: [5.500661, 16639670548, 133.549],
      ClickHouse: [4.911, 9420194803, 158],
      CedarDB: [27.528, 7885983744, 98],
      DuckDB: [13.517, 20451700736, 107],
      StarRocks: [25.79, 17881259080, 472],
    },
  },
};

const section = document.getElementById('benchmark');
const find = selector => section.querySelector(selector);
const rows = find('.bench-rows');
const metrics = { search: 0, disk: 1, load: 2 };
const scale = new URLSearchParams(location.search).get('bench');
let workload = Object.values(workloads).find(item => item.scale === scale) || workloads.logs;
let metric = 'search';
let pinned = 'ClickHouse';

function format(value) {
  if (metric === 'disk') return (value / 2**30).toLocaleString('en-US', {maximumFractionDigits: 2}) + ' GiB';
  if (metric === 'load') return Math.round(value).toLocaleString('en-US') + ' s';
  if (workload.relative) return '×' + value.toFixed(2);
  return value < 1 ? Math.round(value * 1000) + ' ms' : value.toFixed(2) + ' s';
}

function compare(engine) {
  const column = metrics[metric];
  const peer = workload.results[engine];
  const ratio = peer[column] / workload.results.LynxDB[column];
  let amount;
  let label;
  if (metric === 'disk') {
    amount = Math.round(Math.abs(1 - 1 / ratio) * 100) + '%';
    label = (ratio > 1 ? 'less disk than ' : 'more disk than ') + engine;
  } else if (ratio < 1) {
    const slower = 1 / ratio;
    if (slower >= 1.5) {
      amount = Number(slower.toPrecision(3)).toLocaleString('en-US') + '×';
      label = (metric === 'load' ? 'slower to load than ' : 'slower than ') + engine;
    } else {
      amount = Math.round((slower - 1) * 100) + '%';
      label = (metric === 'load' ? 'longer to load than ' : 'more query time than ') + engine;
    }
  } else {
    amount = Number(ratio.toPrecision(3)).toLocaleString('en-US') + '×';
    label = (metric === 'load' ? 'faster to load than ' : 'faster than ') + engine;
  }
  if (metric === 'search' && workload.totalQueries && peer[3] < workload.totalQueries) {
    label += ' (' + peer[3] + '/' + workload.totalQueries + ')';
  }
  find('.bench-result strong').textContent = amount;
  find('.bench-result span').textContent = label;
  for (const row of rows.children) row.classList.toggle('compared', row.dataset.name === engine);
}

function markPinned() {
  for (const button of rows.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.dataset.name === pinned);
  }
}

function showStats() {
  const { rows: count, input, ingest, results, suite } = workload;
  const [, bytes, load] = results.LynxDB;
  const duration = ingest ?? load;
  const rate = count / duration;
  const stats = [
    ['LynxDB ingest', rate >= 1e6 ? (rate / 1e6).toFixed(2) + 'M rows/s' : Math.round(rate / 1000) + 'K rows/s'],
    ['On disk', (bytes / count).toFixed(1) + ' B/row'],
  ];
  if (suite === 'searchbench') stats.push(['CPU during load', '≈31 / 32 vCPUs']);
  if (suite === 'jsonbench') {
    stats.unshift(['Raw JSON input', (input * 8 / ingest / 1e9).toFixed(1) + ' Gbit/s']);
  }
  if (suite === 'clickbench') stats.push(['Query spill', '0 B']);
  const list = find('.bench-stats');
  list.replaceChildren();
  for (const [name, value] of stats) {
    const group = document.createElement('div');
    group.innerHTML = '<dt></dt><dd></dd>';
    group.firstChild.textContent = name;
    group.lastChild.textContent = value;
    list.append(group);
  }
  find('.bench-method').textContent = workload.method +
    (workload.relative
      ? ' Search time shows the geometric mean of relative warm query times ((t + 10 ms) / (best + 10 ms)); engines completing more queries rank first.'
      : ' Search time sums the best warm run per query.') +
    (ingest ? ' The input rate uses 482.1 GB of uncompressed JSON before compaction.' : '');
  const build = find('.bench-build');
  if (build) build.textContent = workload.build;
}

function draw() {
  const { results, suite, scale, version, machine, queries, dataset, relative, totalQueries } = workload;
  const column = metrics[metric];
  const showCompleted = metric === 'search' && Boolean(totalQueries);
  const data = Object.entries(results)
    .map(([name, values]) => [name, values[column], values[3] ?? totalQueries])
    .sort((a, b) => (showCompleted ? b[2] - a[2] : 0) || a[1] - b[1]);
  // Use the same log axis for every bar, starting a factor of two below the minimum.
  const values = data.map(([, value]) => value);
  const base = Math.min(...values) / 2;
  const range = Math.log(Math.max(...values) / base);
  rows.replaceChildren();
  for (const [name, value, completed] of data) {
    const self = name === 'LynxDB';
    const row = document.createElement(self ? 'div' : 'button');
    row.className = 'bench-row' + (self ? ' own' : '');
    row.dataset.name = name;
    row.innerHTML = '<span></span><i aria-hidden="true"></i><b></b>';
    row.firstChild.textContent = name;
    if (showCompleted) {
      const count = document.createElement('small');
      count.textContent = completed + '/' + totalQueries;
      row.lastChild.append(count, ' ' + format(value));
    } else {
      row.lastChild.textContent = format(value);
    }
    row.style.setProperty('--extent', Math.log(value / base) / range);
    if (!self) {
      row.type = 'button';
      const summary = format(value) + (showCompleted ? ', ' + completed + ' of ' + totalQueries + ' queries' : '');
      row.setAttribute('aria-label', 'Compare LynxDB with ' + name + ', ' + summary);
      row.onpointerenter = row.onfocus = () => compare(name);
      row.onpointerleave = row.onblur = () => compare(pinned);
      row.onclick = () => {
        pinned = name;
        compare(name);
        markPinned();
      };
    }
    rows.append(row);
  }
  markPinned();
  compare(pinned);
  find('.bench-toolbar > span').textContent = showCompleted && relative
    ? 'Completed first · Log scale, lower is better'
    : 'Log scale · Lower is better';
  find('.bench-workload').textContent = dataset + '\n' + (metric === 'search' ? queries : metric === 'load' ? 'Total load time' : 'Storage after loading');
  find('.bench-host').textContent = machine;
  find('.bench-source').href = 'https://benchmark.lynxdb.org/systems/' + suite +
    '?scale=' + scale + '&version=' + version + '&metric=' + (metric === 'search' ? 'hot' : metric === 'disk' ? 'storage' : 'load');
  for (const button of section.querySelectorAll('[data-suite]')) {
    button.setAttribute('aria-pressed', workloads[button.dataset.suite] === workload);
  }
  for (const button of section.querySelectorAll('[data-metric]')) {
    button.setAttribute('aria-pressed', button.dataset.metric === metric);
  }
}

for (const button of section.querySelectorAll('[data-suite]')) {
  button.onclick = () => {
    workload = workloads[button.dataset.suite];
    if (!(pinned in workload.results)) pinned = 'ClickHouse';
    const url = new URL(location.href);
    url.searchParams.set('bench', workload.scale);
    history.replaceState(null, '', url);
    showStats();
    draw();
  };
}
for (const button of section.querySelectorAll('[data-metric]')) {
  button.onclick = () => { metric = button.dataset.metric; draw(); };
}
find('.bench-suites').hidden = false;
find('.bench-chart').hidden = false;
showStats();
draw();
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  section.classList.add('in-view');
  observer.disconnect();
}).observe(rows);
