// The blog pages' script: the phone menu (the landing's, as the kit's system.js opens it), the copy
// buttons, scroll handles on wide tables, and the contents rail marking the section in view. The
// landing's theme.js runs the theme switch.

const status = document.querySelector('[data-copy-status]');
const say = text => { if (status) status.textContent = text; };

// ---------------------------------------------------------------- the menu sheet below 1024px
(() => {
  const nav = document.querySelector('.nav');
  const toggle = nav?.querySelector('.nav__toggle');
  if (!nav || !toggle) return;
  const bars = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5h14M2 13h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const cross = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4L4 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const setOpen = open => {
    nav.classList.toggle('is-open', open);
    document.body.classList.toggle('nav-locked', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.innerHTML = open ? cross : bars;
  };
  toggle.addEventListener('click', () => setOpen(!nav.classList.contains('is-open')));
  nav.querySelectorAll('.nav__item').forEach(item => {
    if (!item.querySelector('.nav__menu')) return;
    const btn = document.createElement('button');
    btn.className = 'nav__expand';
    btn.type = 'button';
    btn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    btn.setAttribute('aria-label', `Show ${item.querySelector('.nav__link').textContent.trim()} links`);
    btn.setAttribute('aria-expanded', 'false');
    item.querySelector('.nav__link').after(btn);
    btn.addEventListener('click', () => {
      const open = !item.classList.contains('is-expanded');
      item.classList.toggle('is-expanded', open);
      btn.setAttribute('aria-expanded', String(open));
    });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('is-open')) { setOpen(false); toggle.focus(); }
  });
  nav.addEventListener('click', e => { if (nav.classList.contains('is-open') && e.target.closest('a[href]')) setOpen(false); });
  matchMedia('(min-width: 1024px)').addEventListener('change', e => { if (e.matches) setOpen(false); });
})();

// ---------------------------------------------------------------- copy
// A terminal copies its commands only (no prompt, no output); a code sheet copies all of its text.
const ICONS = '<svg class="i-copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5"/></svg>'
  + '<svg class="i-done" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.25 3 3 6-6.5"/></svg>';

async function copy(btn, text, done) {
  try {
    await navigator.clipboard.writeText(text);
    btn.classList.add('is-done');
    say(done);
    setTimeout(() => { btn.classList.remove('is-done'); say(''); }, 1800);
  } catch {
    say('Copy failed. Select the text and copy it by hand.');
  }
}

document.querySelectorAll('figure.code').forEach(fig => {
  const code = fig.querySelector('code');
  const cmds = [...code.querySelectorAll('.t-cmd')];
  const btn = document.createElement('button');
  btn.className = 'code__copy';
  btn.type = 'button';
  btn.setAttribute('aria-label', cmds.length ? (cmds.length > 1 ? 'Copy the commands' : 'Copy the command') : 'Copy the code');
  btn.innerHTML = ICONS;
  fig.querySelector('.code__bar').append(btn);
  btn.addEventListener('click', () => {
    const text = cmds.length ? cmds.map(c => c.textContent).join('\n') : code.textContent;
    copy(btn, text, cmds.length ? 'Command copied' : 'Code copied');
  });
});

document.querySelectorAll('[data-copy]').forEach(btn => {
  btn.addEventListener('click', () => copy(btn, btn.closest('.cmd').querySelector('code').textContent, 'Command copied'));
});

// ---------------------------------------------------------------- wide tables scroll, and say so to the keyboard
const tables = document.querySelectorAll('.table-wrap');
const fit = () => tables.forEach(wrap => {
  const scrolls = wrap.scrollWidth > wrap.clientWidth + 1;
  if (scrolls) { wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Table, scrolls sideways'); }
  else { wrap.removeAttribute('tabindex'); wrap.removeAttribute('role'); wrap.removeAttribute('aria-label'); }
});
if (tables.length) { fit(); addEventListener('resize', fit, { passive: true }); }

// ---------------------------------------------------------------- the section in view
(() => {
  const links = [...document.querySelectorAll('.toc--rail a[href^="#"]')];
  if (!links.length) return;
  const heads = links.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
  let current = null;
  const mark = () => {
    // the last heading that has passed a line a third of the way down the screen
    const line = innerHeight / 3;
    let at = heads[0];
    for (const h of heads) { if (h.getBoundingClientRect().top <= line) at = h; else break; }
    // at the foot of the page, the last section is the one being read
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) at = heads[heads.length - 1];
    if (at === current) return;
    current = at;
    links.forEach(a => a.toggleAttribute('aria-current', false));
    links.find(a => a.hash.slice(1) === at.id)?.setAttribute('aria-current', 'true');
  };
  let queued = false;
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; mark(); }); } }, { passive: true });
  addEventListener('resize', mark, { passive: true });
  mark();
})();

// Keep both examples in the static page and feed. Moving each sheet with
// its own copy button preserves highlighting and copies only that dialect.
document.querySelectorAll('.prose > figure.code[data-lang="ppl"] + figure.code[data-lang="sql"]').forEach((sql, index) => {
  const panels = [sql.previousElementSibling, sql];
  const example = document.createElement('div');
  example.className = 'dialects';
  const list = document.createElement('div');
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', 'Query language');
  panels[0].before(example);
  example.append(list, ...panels);

  function select(active) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === active));
      tab.tabIndex = i === active ? 0 : -1;
      panels[i].hidden = i !== active;
    });
  }

  const tabs = panels.map((panel, i) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = panel.dataset.lang.toUpperCase();
    panel.id = 'query-' + index + '-' + panel.dataset.lang;
    tab.id = panel.id + '-tab';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => select(i));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - i;
      select(next);
      tabs[next].focus();
    });
    list.append(tab);
    return tab;
  });
  select(0);
});

// Leave the measured values in the DOM. Only the marks move, so stopping
// playback at any point immediately restores the complete printed chart.
function playDiagram(panel) {
  const runs = [];
  let at = 0;
  function animate(element, frames, delay, duration, fill = 'none') {
    runs.push(element.animate(frames, { delay, duration, easing: 'ease-in-out', fill }));
  }
  for (const item of panel.querySelectorAll('.fig-blocks, .fig-box, .fig-arrow, .fig-bars')) {
    if (item.matches('.fig-blocks')) {
      const blocks = [...item.children];
      blocks.forEach((block, i) => {
        const match = block.classList.contains('is-read');
        animate(block, [
          { opacity: .18, transform: 'translateY(0)' },
          { opacity: 1, transform: match ? 'translateY(-4px)' : 'translateY(-1px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], at + i * 850 / blocks.length, match ? 520 : 240, 'backwards');
      });
      at += 1320;
    } else if (item.matches('.fig-bars')) {
      for (const bar of item.querySelectorAll('.fig-track i')) {
        animate(bar, [
          { transformOrigin: 'left', transform: 'scaleX(.01)', opacity: .25 },
          { transformOrigin: 'left', transform: 'scaleX(1)', opacity: 1 },
        ], at, 650, 'backwards');
        at += 270;
      }
      at += 440;
    } else {
      // In a two-column ladder both cells in a row advance together.
      const paired = item.parentElement.querySelector(':scope > .fig-ladder__head');
      const sameRow = paired && item.matches(':nth-child(even)');
      const arrow = item.matches('.fig-arrow');
      const duration = arrow ? 250 : 490;
      const start = sameRow ? at - duration : at;
      if (arrow) {
        animate(item, [{ opacity: .25, transform: 'translateY(-4px)' },
          { opacity: 1, transform: 'translateY(0)' }], start, duration, 'backwards');
      } else {
        const outline = item.querySelector('.fig-step');
        animate(outline, [{ opacity: 0 }, { opacity: 1, offset: .24 },
          { opacity: 1, offset: .72 }, { opacity: 0 }], start, duration);
      }
      at = start + duration;
    }
  }
  return runs;
}

const stillFigures = matchMedia('(prefers-reduced-motion: reduce)');
const diagrams = document.querySelectorAll('.fig[data-animate] .fig-panel');
diagrams.forEach((panel, index) => {
  const label = panel.querySelector('.fig-head > span');
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'fig-play';
  control.textContent = 'Play';
  label.classList.add('fig-player');
  label.append(control);
  for (const box of panel.querySelectorAll('.fig-box')) {
    const outline = document.createElement('span');
    outline.className = 'fig-step';
    outline.setAttribute('aria-hidden', 'true');
    box.append(outline);
  }
  let runs = [];
  let visible = false;
  let auto = index === 0;
  function stop() {
    if (!runs.length) return;
    for (const run of runs) run.cancel();
    runs = [];
    control.textContent = 'Replay';
    control.classList.remove('is-playing');
  }
  function play() {
    auto = false;
    control.classList.add('is-playing');
    control.textContent = 'Stop';
    const current = runs = playDiagram(panel);
    Promise.all(current.map(run => run.finished)).then(() => {
      if (runs === current) stop();
    }, () => {}); // Cancelling a timeline rejects its finished promises.
  }
  function update() {
    control.hidden = stillFigures.matches || document.documentElement.dataset.motion === 'off';
    if (!visible || document.hidden || control.hidden) stop();
    else if (auto) play();
  }
  control.addEventListener('click', () => runs.length ? stop() : play());
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 1 / 3;
    update();
  }, { threshold: 1 / 3 }).observe(panel);
  document.addEventListener('visibilitychange', update);
  stillFigures.addEventListener('change', update);
  update();
});
