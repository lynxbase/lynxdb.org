import { figureLoop } from './loop.js';
import { chapters } from './hero-screens.js';
import { lakeScene } from './hero-lake.js';

const win = document.querySelector('.hero__window[data-ui-pause-host]');
const bx = win?.querySelector('.bx');
if (bx) {
  // Replace the static, no-script example with the interactive console.
  const controls = document.createElement('div');
  controls.className = 'bx__chapters';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Demo chapters');
  bx.querySelector('.bx__dots + span').replaceWith(controls);
  const facts = bx.querySelector('.bx__facts');
  const host = document.createElement('div');
  host.className = 'lake-demo';
  bx.querySelector('.bx__body').replaceWith(host);
  bx.setAttribute('role', 'group');
  bx.setAttribute('aria-label', 'LynxDB query and storage demos');

  const buttons = chapters.map(({ label }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => loop.seek(i));
    controls.append(button);
    return button;
  });
  const scenes = chapters.map((chapter, i) => {
    const makeScene = data => lakeScene(host, data, () => {
      buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)));
      facts.textContent = data.context;
    });
    if (!chapter.sources) return makeScene(chapter);
    const variants = chapter.sources.map((data, index) => makeScene({
      ...data, sources: chapter.sources, sourceIndex: index,
    }));
    let selected = 0;
    host.addEventListener('click', event => {
      const button = event.target.closest('[data-source-index]');
      if (!button) return;
      selected = Number(button.dataset.sourceIndex);
      loop.seek(i);
    });
    return {
      ready: () => variants[selected].ready(),
      run: wait => variants[selected].run(wait),
      end: () => variants[selected].end(),
    };
  });
  const loop = figureLoop({ root: win, box: win, scenes, first: scenes[0].end, rest: 0 });
}
