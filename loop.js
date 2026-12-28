// Play scenes while at least a third of the demo is visible. User input in the
// Web UI takes priority until the visitor scrolls away from the demo.
const reducedQ = matchMedia('(prefers-reduced-motion: reduce)'), phoneQ = matchMedia('(max-width: 639px)');
const STOP = Symbol('stop');

export function figureLoop({ root, scenes, first, rest = 600, onHold = () => {} }) {
  const pending = new Set();
  let idx = 0, cur = null, running = false, onScreen = false, takenOver = false;
  let seeking = false;
  const wait = ms => new Promise((res, rej) => {
    const p = { rej, t: setTimeout(() => { pending.delete(p); res(); }, ms) };
    pending.add(p);
  });
  const abort = () => { for (const p of pending) { clearTimeout(p.t); p.rej(STOP); } pending.clear(); };
  const can = () => onScreen && !document.hidden && !takenOver && !phoneQ.matches && !reducedQ.matches;

  async function play() {
    running = true;
    try {
      if (!seeking) await wait(rest);
      seeking = false;
      for (;;) {
        cur = scenes[idx];
        if (!cur.skip?.()) await cur.run(wait);
        cur = null;
        idx = (idx + 1) % scenes.length;
      }
    } catch (e) {
      if (e !== STOP) throw e;
    } finally {
      running = false;
      // A seek interrupts the previous wait. Restart only after its scene has unwound.
      if (seeking) update();
    }
  }
  function stop() {
    if (!running) return;
    abort();
    cur = null;
    idx = 0;
    first();
  }
  function update() {
    if (can()) { if (!running) play(); }
    else if (running) stop();
  }

  // A typing scene starts at an empty prompt. Static viewers get its result.
  if (!phoneQ.matches && !reducedQ.matches && scenes[0].ready) scenes[0].ready();
  else first();
  new IntersectionObserver(entries => {
    onScreen = entries.at(-1).intersectionRatio >= 1 / 3;
    if (!onScreen && takenOver) {
      takenOver = false;
      idx = 0;
      first();
    }
    update();
  }, { threshold: [0, 1 / 3, 1] }).observe(root);
  document.addEventListener('visibilitychange', update);
  for (const q of [phoneQ, reducedQ]) q.addEventListener('change', update);

  return {
    seek(index) {
      abort();
      idx = index;
      cur = null;
      seeking = true;
      if (can() && scenes[idx].ready) scenes[idx].ready();
      else scenes[idx].end();
      update();
    },
    takeOver() {
      if (!running || takenOver) return;
      takenOver = true;
      abort();
      cur?.end();
      cur = null;
      onHold();
    },
  };
}
