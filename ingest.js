const section = document.querySelector('#ingest');
const heading = section.querySelector('h2');
const intro = section.querySelector('.section-head p');
const lakeTitle = heading.textContent;
const lakeIntro = intro.innerHTML;
const view = section.querySelector('.ingest-study');

export const repeat = (count, fn) => Array.from({length: count}, (_, i) => fn(i)).join('');
const logo = name => {
  const internal = name.startsWith('aws-') || name === 'parquet';
  const src = name === 'lynx' ? 'img/lynxdb-mark-faceted-on-dark.svg'
    : `${internal ? 'assets/icons/lake' : 'assets/icons'}/${name}.svg`;
  return `<img class="${name === 'filebeat' ? 'ic-mono' : ''}" src="${src}" alt="" width="24" height="24">`;
};
// A cutaway of the object store. Each diamond is an object in a partition.
function stack(byVolume) {
  let total = 0;
  const limits = byVolume && datasets.map(([, , tb]) => total += tb);
  const grid = repeat(12, r => repeat(12, c => {
    const n = r * 12 + c;
    const mark = (n * 17 + r * 3) % 29;
    const band = byVolume ? limits.findIndex(end => n/144 < end/total) : Math.floor(r/2);
    return `<rect data-band="${band}" x="${c*10}" y="${r*10}" width="8" height="8" rx="1" class="${mark < 2 ? 'igx-hot' : ''}" style="--delay:-${n % 11 * .46}s" opacity="${.28 + mark / 46}"/>`;
  }));
  return `<svg class="igx-stack" viewBox="0 0 260 172" aria-hidden="true">
    ${repeat(4, i => `<g transform="translate(0 ${42-i*14})">
      <path d="M10 62 130 117 250 62v9l-120 55L10 71Z" fill="var(--lx-200)" stroke="var(--lx-500)" stroke-width=".7"/>
      <path d="M10 62 130 7 250 62 130 117Z" fill="var(--lx-100)" stroke="var(--lx-500)" stroke-width=".9"/>
      ${repeat(23, j => `<path d="M${15+j*10} ${65+Math.min(j,22-j)*4.58}v4" stroke="${(j+i*5)%11===0?'var(--action)':'var(--lx-500)'}" stroke-width="3"/>`)}
    </g>`)}
    <g transform="matrix(.95 .435 -.95 .435 130 10)" fill="var(--lx-500)">${grid}</g>
  </svg>`;
}

export function node(id, title, caption, image='', extra='') {
  return `<button type="button" class="igx-node" data-key="${id}" aria-pressed="false">
    ${image ? logo(image) : ''}<span><b>${title}</b><small>${caption}</small></span>${extra}</button>`;
}
export function lakeNode(title, size, byVolume = false) {
  return `<button type="button" class="igx-node igx-store" data-key="store" aria-pressed="false">
    ${stack(byVolume)}<span><b>${logo('aws-s3')}${title}</b><small>${size}</small></span></button>`;
}
const datasets = [
  ['opentelemetry','OTel traces',280,'traces'],
  ['aws-vpc','VPC Flow Logs',210,'network'],
  ['kubernetes','Kubernetes',180,'pods'],
  ['aws-cloudfront','CloudFront',160,'edge'],
  ['aws-elb','Load balancers',110,'access'],
  ['aws-cloudtrail','CloudTrail',60,'audit'],
];
function lake() {
  const group = start=>datasets.slice(start,start+3).map(([id,title,tb]) =>
    node(id,title,`${tb} TB`,id,`<i class="igx-volume" style="--size:${tb/280*100}%"></i>`)).join('');
  return {
    title: lakeTitle,
    intro: lakeIntro,
    metrics: ['1 PB of Parquet','6 datasets','1 bucket'],
    hint: 'Select a dataset to trace its S3 prefix and index path.',
    html: `<div class="igx-col igx-left">${group(0)}</div>
      ${lakeNode('S3 data lake','s3://acme/logs/', true)}
      <div class="igx-col igx-right">${group(3)}</div>
      <div class="igx-chain">${node('queue','Amazon SQS','ObjectCreated','aws-sqs')}
      ${node('indexer','Lake indexer','Read Parquet','lynx')}${node('index','S3 indexes','.lxidx sidecars','aws-s3')}</div>`,
    routes: datasets.map(([id,title,tb,prefix])=>({
      nodes:[id,'store','queue','indexer','index'],
      text:`${tb} TB · s3://acme/logs/${prefix}/ → SQS → Lake indexer → .lxidx`,
    })),
  };
}
let cleanup, current;
export function renderIngest(mode, study) {
  if (mode === current) return;
  current = mode;
  cleanup?.();
  cleanup = null;
  if (mode === 'lake') study = lake();
  heading.textContent = study.title;
  intro.innerHTML = study.intro;
  view.dataset.study = mode;
  view.hidden = mode === 'original';
  if (view.hidden) {
    view.replaceChildren();
    return;
  }
  view.innerHTML = `
    <div class="igx-summary"><span>Example workload</span>${study.metrics.map(m=>`<strong>${m.includes("Parquet") ? logo("parquet") : ""}${m}</strong>`).join('')}
      <button type="button" class="igx-pause"></button></div>
    <div class="igx-map"><svg class="igx-routes" aria-hidden="true"></svg>${study.html}</div>
    <div class="igx-detail"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 3v9h13m-4-4 4 4-4 4"/></svg><span aria-live="polite">${study.hint}</span></div>`;
  cleanup = connect(view, study);
}

function connect(view, {routes,hint}) {
  const map = view.querySelector('.igx-map');
  const svg = map.querySelector('.igx-routes');
  const detail = view.querySelector('.igx-detail span');
  const nodes = [...map.querySelectorAll('button')];
  const edges = new Map();
  for (const route of routes) {
    route.nodes.slice(1).forEach((to,i) => {
      const from = route.nodes[i];
      const id = from + '-' + to;
      if (!edges.has(id)) edges.set(id,{from,to,routes:[]});
      edges.get(id).routes.push(route);
    });
  }

  const tiles = [...map.querySelectorAll('[data-band]')];
  let pin = null, active = null;
  function highlight(id) {
    active = id;
    const match = routes.filter(r => r.nodes.includes(id));
    map.classList.toggle('is-tracing',!!id);
    for (const tile of tiles) tile.classList.toggle('igx-selected', match.length < routes.length && match.includes(routes[+tile.dataset.band]));
    for (const el of nodes) {
      el.classList.toggle('on-route', match.some(r => r.nodes.includes(el.dataset.key)));
      el.setAttribute('aria-pressed',String(pin === el.dataset.key));
    }
    for (const edge of edges.values()) {
      edge.group?.classList.toggle('on-route',edge.routes.some(r=>match.includes(r)));
    }
    detail.textContent = match.length ? (match.length===1 ? match[0].text :
      `${match.length} routes · ${nodes.find(n=>n.dataset.key===id).innerText.replaceAll('\n',' · ')}`) : hint;
  }
  for (const el of nodes) {
    const id = el.dataset.key;
    el.onpointerenter = e=>{ if (!pin && e.pointerType !== 'touch') highlight(id); };
    el.onpointerleave = ()=>highlight(pin);
    el.onfocus = ()=>{ if (!pin) highlight(id); };
    el.onblur = ()=>highlight(pin);
    el.onclick = ()=>{ pin = pin === id ? null : id; highlight(pin); };
  }
  map.onkeydown = e=>{ if(e.key==='Escape'){ pin = null; highlight(null); } };

  function draw() {
    const origin = map.getBoundingClientRect();
    if (!origin.width) return;
    const bounds = Object.fromEntries(nodes.map(el=>{
      const r=el.getBoundingClientRect();
      return [el.dataset.key,{x:r.left-origin.left+r.width/2,y:r.top-origin.top+r.height/2,w:r.width/2,h:r.height/2}];
    }));
    const compact = view.clientWidth <= 840;
    const store = map.querySelector('.igx-stack')?.getBoundingClientRect();
    const paths = [];
    let i = 0;
    for (const edge of edges.values()) {
      const a=bounds[edge.from], b=bounds[edge.to];
      const vertical = compact ? Math.abs(b.y-a.y) > a.h+b.h :
        Math.abs(b.x-a.x)<a.w+b.w+1 || (edge.from==='store' && edge.to==='queue');
      const sign = Math.sign(vertical?b.y-a.y:b.x-a.x);
      const x1 = a.x+(vertical?0:a.w*sign), x2=b.x-(vertical?0:b.w*sign);
      const y1 = a.y+(vertical?a.h*sign:0), y2=b.y-(vertical?b.h*sign:0);
      const mx=(x1+x2)/2, my=(y1+y2)/2;
      const toStack = edge.to==='store';
      const source = compact && routes.some(r=>r.nodes[0]===edge.from) && view.dataset.study!=='workers';
      const count = (compact || view.dataset.study === 'workers') ? 3 : 5;

      const path = j=>{
        const offset = (j-(count-1)/2)*3;
        const t = offset * (i%2 ? -1.6 : 1.6);
        // On narrow layouts the source buttons face a central wiring channel.
        if (source) {
          const left = a.x < origin.width/2;
          const rail = origin.width/2 + (left ? -4 : 4) + offset;
          const end = y2 + (toStack ? 12 : 0);
          return `M${a.x+(left?a.w:-a.w)} ${a.y+offset} Q${rail} ${a.y+offset} ${rail} ${a.y+12} V${y2-34} C${rail} ${y2-12},${x2+offset} ${y2-25},${x2+offset} ${end}`;
        }
        if (toStack && !vertical) {
          const x = store.left-origin.left + store.width*(sign>0 ? .045 : .955);
          const y = store.top-origin.top + store.height*.48;
          return `M${x1} ${y1+offset} C${mx} ${y1+t},${mx} ${y-t},${x} ${y+offset}`;
        }
        if (toStack) return `M${x1+offset} ${y1} C${x1+t} ${my},${x2-t} ${my},${x2+offset} ${y2+10}`;
        if(vertical) return `M${x1+offset} ${y1} C${x1+t} ${my},${x2-t} ${my},${x2+offset} ${y2}`;
        return `M${x1} ${y1+offset} C${mx} ${y1+t},${mx} ${y2-t},${x2} ${y2+offset}`;
      };
      paths.push(`<g>${repeat(count,j=>`<path d="${path(j)}"/>`)}
        ${repeat(2,j=>`<path class="igx-packet" pathLength="100" style="--speed:${1.25+(i*7+j*3)%8*.12}s;--start:-${i*.32+j*.67}s" d="${path(j?count-1:0)}"/>`)}</g>`);
      i++;
    }
    svg.innerHTML = paths.join('');
    i=0;
    for(const edge of edges.values()) edge.group=svg.children[i++];
    highlight(active);
  }
  const resize = new ResizeObserver(draw);
  resize.observe(map);
  for (const el of nodes) resize.observe(el);

  // The workers divide a fixed example archive into four disjoint file sequences.
  const lanes = [...map.querySelectorAll('.igx-lanes button')].map(el=>({
    file:el.querySelector('small'), blocks:[...el.querySelectorAll('.igx-progress i')],
  }));
  let frame=0;
  function advance() {
    lanes.forEach(({file,blocks},i)=>{
      const step=frame+i*7;
      const index=(Math.floor(step/26)*4+i)%192000;
      file.textContent=`part-${String(index).padStart(6,'0')}.parquet`;
      const progress=step%26;
      blocks.forEach((b,j)=>{b.className=j===progress?'reading':j<progress?'done':''});
    });
    frame++;
  }
  const pause = view.querySelector('.igx-pause');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let stopped=false, visible=false, timer;
  function sync() {
    const running = visible && !stopped && !reduce.matches && !document.hidden;
    map.classList.toggle('moving',running);
    pause.hidden=reduce.matches;
    pause.setAttribute('aria-label',stopped?'Play data flow':'Pause data flow');
    pause.innerHTML = stopped ? '▶' : 'Ⅱ';
    clearInterval(timer);
    if (running && lanes.length) timer=setInterval(advance,95);
  }
  pause.onclick=()=>{stopped=!stopped;sync();};
  const observer = new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();});
  observer.observe(view);
  document.addEventListener('visibilitychange',sync);
  reduce.addEventListener('change',sync);
  advance();
  sync();
  return ()=>{
    clearInterval(timer);
    observer.disconnect();
    resize.disconnect();
    document.removeEventListener('visibilitychange',sync);
    reduce.removeEventListener('change',sync);
    map.onkeydown=null;
  };
}

renderIngest('lake');
