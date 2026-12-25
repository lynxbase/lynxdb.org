/*
  Observability lake chapters for the home page. Commands and snapshot names are examples.
  The two corpora are different: 20 OTel files for lookups, 2,000 small files for indexing.
  See /blog/serverless-logs/#measure-the-lifetime-of-the-cache and
  /blog/lake-indexing/#the-cost-of-the-last-acknowledgement (December 25 AWS run).
  Timings below pace the illustration. They are never used to calculate benchmark results.
*/
import { dollar, paint } from './hero-screens.js';

const comparison = (title, unit, rows) => {
  const max = Math.max(...rows.map(([, value]) => value));
  return `<div class="lake-chart">
    <div class="lake-label"><b>${title}</b><span>${unit}</span></div>
    ${rows.map(([label, value, display]) => `<div class="lake-bar">
      <span>${label}</span><i style="--ratio:${value / max}" aria-hidden="true"></i>
      <b>${display ?? value}</b></div>`).join('')}
  </div>`;
};

const lookup = {
  label: 'Parquet',
  title: 'Find one trace in a million events',
  context: 'Observability data lake · Amazon S3',
  command: `lynxdb query --lake s3://acme/otel/ \\
  --index-dir ./index --cache-dir ./cache \\
  "where trace_id = '$TRACE_ID'"`,
  steps: [
    ['Open the S3 prefix', '20 Parquet files'],
    ['Check local .lxidx indexes', '80 blocks'],
    ['Read matching pages', '1 candidate block'],
  ],
  result: '199 ms with a warm cache',
  detail: 'The CLI reads the archive in place and exits. No cluster stays running.',
  visual: comparison('Trace lookup', 'warm p50 · ms', [
    ['Raw Parquet', 335.12], ['S3 index', 265.40, '265.40'], ['NVMe index', 199.04],
  ]) + comparison('Parquet bytes read', 'cold · MB', [
    ['Raw Parquet', 59.34], ['Indexed', 43.11],
  ]),
  note: '7 runs · AWS m7gd.2xlarge · eu-north-1',
};

const queue = {
  label: 'S3 + SQS',
  title: 'Index new files as they land',
  context: 'S3 · 4M rows · 235 MB',
  command: `lynxdb sql 'SELECT name, files_indexed, manifest_epoch
  FROM system.lake_indexers'`,
  steps: [
    ['S3 object events enter SQS', '2,000 messages'],
    ['32 workers build .lxidx files', '5.515 s active'],
    ['Publish CURRENT, then acknowledge', '10.263 s total'],
  ],
  result: '362.62 files/s while indexing',
  detail: 'Workers batch updates to the manifest. SQS receipts wait for publication.',
  visual: `<div><div class="lake-label"><b>Parquet files indexed</b><span data-count>2,000 / 2,000</span></div>
    <div class="lake-files" aria-hidden="true">${'<i></i>'.repeat(200)}</div>
    <div class="lake-label"><span>1 square = 10 files</span><span>32 workers</span></div></div>` +
    comparison('Source GETs', 'per 2,000 files', [['Baseline', 4000, '4,000'], ['Patched', 2000, '2,000']]),
  note: 'Patched build · AWS m7gd.2xlarge · eu-north-1',
};

const iceberg = {
  label: 'Iceberg',
  title: 'Replay an incident against the same snapshot',
  context: 'Apache Iceberg · example table',
  command: `lynxdb sql --lake s3://acme/traces/ \\
  --lake-snapshot 42 \\
  'SELECT service, count(*) FROM main GROUP BY service'`,
  steps: [
    ['Resolve the Iceberg table root', 'metadata/'],
    ['Read snapshot 42 manifests', 'A + B'],
    ['Skip files added later', 'C excluded'],
  ],
  result: 'Only files A and B enter the query',
  detail: 'Pin a retained snapshot to repeat a query after the table changes.',
  visual: `<div><div class="lake-label"><b>Parquet files on S3</b><span>example</span></div>
    <div class="lake-snapshot"><span>Current · 43</span><i>A</i><i>B</i><i>C</i></div>
    <div class="lake-snapshot lake-selected"><span>Pinned · 42</span><i>A</i><i>B</i><i>skip</i></div></div>
    <div><div class="lake-label"><b>Optional search index</b><span>.puffin</span></div>
    <p>Store search data in Puffin files. The Iceberg snapshot still decides which data files belong in the query.</p></div>`,
  note: 'Table history · one new file in snapshot 43',
};

const costs = {
  label: 'Costs',
  title: 'Keep one copy of your logs',
  context: 'S3 storage · indexing costs',
  steps: [
    ['Original Parquet on S3', '235 MB'],
    ['Extra .lxidx storage', '5.30 MB · 2.25%'],
    ['1 TiB at the same ratio', '23.04 GiB of indexes'],
  ],
  result: '28% lower indexing cost',
  detail: 'Per 100,000 small files, projected. Workers reuse reads and batch SQS deletes.',
  visual: comparison('Extra storage', '2,000 files · MB', [
    ['Second copy', 235], ['Sidecars', 5.30, '5.30'],
  ]) + comparison('APIs + active EC2', 'per 100k files', [
    ['Baseline · 16 workers', 0.8155, '$0.8155'], ['Patched · 32', 0.5875, '$0.5875'],
  ]),
  note: 'eu-north-1 · m7gd.2xlarge · On-Demand',
  breakdown: 'At $0.023/GiB-month, indexes add $0.53/month vs $23.55 for a second 1 TiB copy.',
  scope: 'Indexing = $0.5528 S3 + SQS and $0.0347 compute. Excludes storage, idle time, sends and queries. Index size excludes manifests.',
};

export const chapters = [lookup, queue, iceberg, costs];

export function lakeScene(host, data, select) {
  const shell = data.command ? `<pre>${dollar()}${paint(data.command)}</pre>` : '';
  const html = `<div class="lake-main">
    <strong>${data.title}</strong>
    ${shell}
    <ol>${data.steps.map(([action, value]) => `<li><span>${action}</span><b>${value}</b></li>`).join('')}</ol>
    ${data.breakdown ? `<code>${data.breakdown}</code>` : ''}
    <div class="lake-answer"><b>${data.result}</b><p>${data.detail}</p></div>
  </div>
  <div class="lake-side">${data.visual}<small>${data.note}</small></div>
  ${data.scope ? `<small class="lake-scope">${data.scope}</small>` : ''}`;

  function render() {
    select();
    host.classList.remove('is-stepping');
    delete host.dataset.step;
    host.innerHTML = html;
  }

  return {
    end: render,
    async run(wait) {
      render();
      const steps = host.querySelectorAll('li');
      const files = host.querySelectorAll('.lake-files i');
      const count = host.querySelector('[data-count]');
      const answer = host.querySelector('.lake-answer');
      const command = host.querySelector('pre');
      host.classList.add('is-stepping');
      for (const file of files) file.classList.add('pending');
      if (count) count.textContent = '0 / 2,000';
      if (command) {
        const words = data.command.split(/(?<=\s)/);
        let text = '';
        for (const word of words) {
          text += word;
          command.innerHTML = dollar() + paint(text) + '<span class="bx__caret"></span>';
          await wait(55);
        }
        command.innerHTML = dollar() + paint(text);
      }
      for (const [i, step] of steps.entries()) {
        step.classList.add('active');
        host.dataset.step = i;
        if (count && i === 1) {
          for (let j = 0; j < files.length; j += 5) {
            for (let k = j; k < j + 5; k++) files[k].classList.remove('pending');
            count.textContent = `${((j + 5) * 10).toLocaleString('en')} / 2,000`;
            await wait(48);
          }
        } else {
          await wait(600);
        }
        step.classList.replace('active', 'done');
      }
      answer.classList.add('done');
      await wait(3400);
    },
  };
}
