import { commandHTML } from './query-syntax.js';
import { count } from './hero-screens.js';

const LANES = 4, GROUPS = 25, PASSES = 5;
const caret = '<span class="bx__caret"></span>';
const prompt = '<span class="t-p">$</span> ';
const duration = ms => ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
const pad = n => String(n).padStart(4, '0');

const terminal = text => prompt + commandHTML(text);

function layout(data) {
  const lane = `<div class="lake-lane">
    <span></span><div class="lake-track" aria-hidden="true">${'<i></i>'.repeat(GROUPS)}</div><b></b>
  </div>`;
  return `<div class="lake-terminal">
    <pre class="lake-command"></pre>
    <div class="lake-output" hidden>
      <div>${data.start}</div>
      <div class="lake-progress"><span></span> <b></b> <span></span></div>
      <div class="lake-stats"></div>
      <div class="lake-speed"><b></b> · <span></span> peak · <span></span> elapsed</div>
      <pre class="lake-result"></pre>
      <div class="lake-finish" hidden><span class="t-ok">✓</span> ${data.summary}
        <div>${prompt}${caret}</div>
      </div>
    </div>
  </div>
  <div class="lake-side">
    <div class="lake-scan">
      ${data.sources ? `<div class="lake-sources" role="group" aria-label="Local query input">
        ${data.sources.map((source, i) => `<button type="button" data-source-index="${i}" aria-pressed="${i === data.sourceIndex}">${source.label}</button>`).join('')}
      </div>` : ''}
      <div class="lake-label"><b>${data.scan}</b><span class="lake-batch"></span></div>
      <div class="lake-lanes">${lane.repeat(LANES)}</div>
      <div class="lake-key"><span>${data.key[0]}</span><span>${data.key[1]}</span></div>
    </div>
    <div class="lake-chart">
      <div class="lake-label"><b>${data.operation}</b><span class="lake-time"></span></div>
      ${data.stages.map(([label, start, end]) => {
        const total = data.stages.at(-1)[2];
        return `<div class="lake-bar"><span>${label}</span>
          <div><i style="left:${100 * start / total}%;width:${100 * (end - start) / total}%"></i></div><b></b></div>`;
      }).join('')}
    </div>
  </div>`;
}

// Each pass replaces all four ranges. A tick represents a small group of files.
// A hit belongs to one file and opens one block in the trace example.
function player(host, data) {
  const $ = selector => host.querySelector(selector);
  const output = $('.lake-output'), result = $('.lake-result'), finish = $('.lake-finish');
  const batch = $('.lake-batch'), time = $('.lake-time'), stats = $('.lake-stats');
  const [spinner, meter, counter] = $('.lake-progress').children;
  const [rate, peak, elapsed] = $('.lake-speed').children;
  const rows = [...host.querySelectorAll('.lake-lane')].map(row => ({
    name: row.firstElementChild, cells: [...row.querySelectorAll('i')], value: row.lastElementChild,
  }));
  const bars = [...host.querySelectorAll('.lake-bar')].map(row => ({
    bar: row.querySelector('i'), label: row.querySelector('b'),
  }));
  const files = data.files || 2000;
  const perLane = files / (PASSES * LANES);
  const perGroup = perLane / GROUPS;
  const totalMs = data.stages.at(-1)[2];
  const scanMs = data.stages[0][2];
  const hits = new Set(data.hits);
  const filled = data.hits ? 'checked' : 'written';

  function scan(pass, step) {
    let n = pass * LANES * perLane;
    let found = data.hits?.filter(id => id <= n).length || 0;
    rows.forEach(({ name, cells, value }, lane) => {
      const first = (pass * LANES + lane) * perLane + 1;
      // Stagger the four read heads, rotating the fastest lane on each pass.
      const speed = [1, 1.17, 1.05, 1.3][(lane + pass) % LANES];
      const done = Math.min(GROUPS, Math.floor(step * speed));
      let kept = 0;
      if (step === 0 || step === GROUPS) name.textContent = `${pad(first)}–${pad(first + perLane - 1)}`;
      cells.forEach((cell, i) => {
        let state = '';
        if (i < done) {
          state = filled;
          for (let j = 0; j < perGroup; j++) {
            if (hits.has(first + i * perGroup + j)) {
              kept++;
              state = 'candidate';
            }
          }
        } else if (i === done && step > 0) state = 'checking';
        if (cell.className !== state) cell.className = state;
      });
      n += done * perGroup;
      found += kept;
      const label = kept === 1 && data.laneCount === 'hits' ? 'hit' : data.laneCount;
      value.textContent = step === 0 ? '—' : data.hits ? `${kept} ${label}` : `${done * perGroup}/${perLane}`;
      value.classList.toggle('t-ok', kept > 0);
    });
    batch.textContent = `${data.sources ? 'Pass' : 'Batch'} ${pass + 1} of ${PASSES}`;
    stats.textContent = data.stats(n, found);
    const ticks = Math.floor(n / files * 18);
    meter.textContent = '[' + '━'.repeat(ticks) + '·'.repeat(18 - ticks) + ']';
    counter.textContent = `${count(n)} / ${count(files)} ${data.item}`;
    return n / files;
  }

  function clock(ms, frame) {
    output.hidden = false;
    spinner.textContent = (ms === totalMs ? '✓' : '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame % 10]) + ' ' + data.action;
    const speed = ms === totalMs ? data.rate : data.rate + [0, -1, 0, 1, 0, -1, 1][Math.floor(frame / 6) % 7];
    rate.textContent = `${speed} Gbit/s`;
    peak.textContent = `${Math.round(data.peak * Math.min(1, .18 + ms / scanMs))} MiB`;
    time.textContent = elapsed.textContent = duration(ms);
    data.stages.forEach(([, start, end], i) => {
      const spent = Math.max(0, Math.min(ms, end) - start);
      bars[i].bar.style.transform = `scaleX(${spent / (end - start)})`;
      bars[i].label.textContent = spent ? duration(spent) : '—';
    });
  }

  return {
    command: $('.lake-command'), scan, clock, scanMs, totalMs, result, finish,
  };
}

export function lakeScene(host, data, select) {
  const html = layout(data);
  function open() {
    select();
    const focusSource = data.sources && document.activeElement?.hasAttribute('data-source-index');
    host.innerHTML = html;
    if (focusSource) host.querySelector('.lake-sources [aria-pressed="true"]').focus({ preventScroll: true });
    const view = player(host, data);
    view.command.innerHTML = prompt + caret;
    view.scan(0, 0);
    host.querySelector('.lake-batch').textContent = 'Waiting';
    host.querySelector('.lake-time').textContent = '—';
    return view;
  }
  return {
    ready: open,
    end() {
      const view = open();
      view.command.innerHTML = terminal(data.command);
      view.scan(PASSES - 1, GROUPS);
      view.clock(view.totalMs, 0);
      view.result.textContent = data.result;
      view.finish.hidden = false;
    },
    async run(wait) {
      const view = open();
      for (let i = 3; i < data.command.length; i += 3) {
        view.command.innerHTML = terminal(data.command.slice(0, i)) + caret;
        await wait(18);
      }
      view.command.innerHTML = terminal(data.command) + caret;
      await wait(125);
      // Enter. There is no output or activity on the right before this point.
      view.command.innerHTML = terminal(data.command);
      let frame = 0;
      for (let pass = 0; pass < PASSES; pass++) {
        for (let step = 0; step <= GROUPS; step++) {
          const fraction = view.scan(pass, step);
          view.clock(view.scanMs * fraction, frame++);
          await wait(data.sources ? (step === GROUPS ? 70 : 12) : (step === GROUPS ? 105 : 17));
        }
      }
      for (let i = 1; i <= 16; i++) {
        view.clock(view.scanMs + (view.totalMs - view.scanMs) * i / 16, frame++);
        await wait(20);
      }
      for (const line of data.result.split('\n')) {
        view.result.textContent += (view.result.textContent ? '\n' : '') + line;
        await wait(62);
      }
      view.finish.hidden = false;
      await wait(3600);
    },
  };
}
