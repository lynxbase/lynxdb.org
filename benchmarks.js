// Snapshot of benchmark.lynxdb.org/api/v1/suites/{suite}?scale={scale}&version=7791d8b.
// Each row holds the sum of warm query times (s), storage (bytes), and load time (s).
// SearchBench uses the same 16 recent-log queries across engines, even on partial runs.
const search = {
  suite: 'searchbench',
  queries: '16 warm queries on recent logs',
  machine: 'LynxDB on AWS m6i.8xlarge · Peers on GCP n2-standard-32',
  method: 'SearchBench Q68–83. All engines completed these 16 queries. Each host had 32 vCPUs and approximately 128 GiB of RAM. CPU models and disks differed.',
};
const workloads = {
  logs: {
    ...search, scale: '1b', dataset: '1 billion OpenTelemetry events',
    rows: 1e9,
    results: {
      LynxDB: [0.164061, 38133755859, 726.936],
      SereneDB: [0.208, 120492957248, 309.557],
      Quickwit: [0.940899, 137915568128, 6735.221],
      VictoriaLogs: [1.67296, 53869102743, 5565.192],
      ClickHouse: [3.353, 179451220292, 400.743],
      'Elasticsearch DSL': [5.116335, 164514773135, 11911.485],
      OpenSearch: [6.709478, 146603821835, 11593.821],
    },
  },
  archive: {
    ...search, scale: '10b', dataset: '10 billion OpenTelemetry events',
    rows: 1e10,
    method: search.method + ' LynxDB sustained 95.4% of its 1B ingest rate at 10B. Three engines reported 10B results. LynxDB completed 64 of the full 71 queries.',
    results: {
      SereneDB: [0.252, 1205008745517, 3033.785],
      LynxDB: [1.162308, 378321914100, 7621.68],
      ClickHouse: [40.108, 1801826790194, 4054.769],
    },
  },
  json: {
    suite: 'jsonbench', scale: '1000m', dataset: '1 billion Bluesky JSON lines',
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
    suite: 'clickbench', scale: '100m', dataset: '100 million web requests',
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
  return value < 1 ? Math.round(value * 1000) + ' ms' : value.toFixed(2) + ' s';
}

function compare(engine) {
  const column = metrics[metric];
  const ratio = workload.results[engine][column] / workload.results.LynxDB[column];
  const difference = Math.round(Math.abs(1 - 1 / ratio) * 100);
  let amount = difference + '%';
  let label;
  if (metric === 'disk') {
    label = ratio > 1 ? 'less disk than' : 'more disk than';
  } else if (ratio < 1) {
    label = metric === 'load' ? 'longer to load than' : 'more query time than';
  } else {
    amount = Number(ratio.toPrecision(3)).toLocaleString('en-US') + '×';
    label = metric === 'load' ? 'faster to load than' : 'faster than';
  }
  find('.bench-result strong').textContent = amount;
  find('.bench-result span').textContent = label + ' ' + engine;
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
    ' Search time sums the best warm run per query.' +
    (ingest ? ' The input rate uses 482.1 GB of uncompressed JSON before compaction.' : '');
}

function draw() {
  const { results, suite, scale, machine, queries, dataset } = workload;
  const column = metrics[metric];
  const data = Object.entries(results).map(([name, values]) => [name, values[column]]).sort((a,b) => a[1] - b[1]);
  // Use the same log axis for every bar, starting a factor of two below the minimum.
  const base = data[0][1] / 2;
  const range = Math.log(data.at(-1)[1] / base);
  rows.replaceChildren();
  for (const [name, value] of data) {
    const self = name === 'LynxDB';
    const row = document.createElement(self ? 'div' : 'button');
    row.className = 'bench-row' + (self ? ' own' : '');
    row.dataset.name = name;
    row.innerHTML = '<span></span><i aria-hidden="true"></i><b></b>';
    row.firstChild.textContent = name;
    row.lastChild.textContent = format(value);
    row.style.setProperty('--extent', Math.log(value / base) / range);
    if (!self) {
      row.type = 'button';
      row.setAttribute('aria-label', 'Compare LynxDB with ' + name + ', ' + format(value));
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
  find('.bench-workload').textContent = dataset + '\n' + (metric === 'search' ? queries : metric === 'load' ? 'Total load time' : 'Storage after loading');
  find('.bench-host').textContent = machine;
  find('.bench-source').href = 'https://benchmark.lynxdb.org/systems/' + suite +
    '?scale=' + scale + '&version=7791d8b&metric=' + (metric === 'search' ? 'hot' : metric === 'disk' ? 'storage' : 'load');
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
    pinned = 'ClickHouse';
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
