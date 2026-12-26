// The same stream paths feed WebGL and the small 2D fallback. All dimensions
// here are CSS pixels. Brighter particles travel with each channel's current.
export const riverDefaults = {
  flow: 'lines', place: 'hero', motion: 'hover', speed: 1, intensity: 100,
};

const canvas = document.createElement('canvas');
canvas.className = 'hero-river';
canvas.setAttribute('aria-hidden', 'true');
const root = document.documentElement;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const hero = document.querySelector('.hero');
const heading = hero.querySelector('.hero__c');
let variant = 'off', motion, speed, background;
let pointer = null, pull = 0;
const palette = {
  dark: [255, 255, 255],
  light: [24, 24, 24],
};

function stream(draw, w, h, time) {
  const sparse = variant === 'sparse';
  const outlines = variant === 'contour' || variant === 'lines';
  const scale = Math.min(1, .52 + w / 2100);
  const color = palette[root.dataset.theme] || palette.light;
  for (let lane = 0; lane < 3; lane++) {
    // Separate and converge without making every strand crest at once.
    const phase = lane * 2.19;
    const y = (x, row) => {
      const t = x / scale;
      const bend = Math.sin(t * .0087 - time * .41 + phase);
      const ripple = Math.sin(t * .021 + .9 * bend - time * .62 + phase);
      const width = .072 + .027 * Math.sin(t * .017 - time * .48 + phase);
      const base = h * (.50 + .18 * bend + .069 * ripple + .055 * Math.cos(t * .0049 + time * .14)
        + row * width);
      if (!pointer || !pull) return base;
      const distance = (x - pointer.x) / 115;
      return base + (pointer.y - base) * pull * .63 / (1 + distance * distance);
    };
    const opacity = [.48, .72, 1][lane];
    const rows = sparse ? 1 : 2;
    for (let row = -rows; row <= rows; row++) {
      const edge = row === -2;
      if (variant === 'lines' || (outlines && edge)) {
        const alpha = opacity * (edge ? .74 : row === 2 ? .33 : .22);
        let last = y(0, row);
        for (let x = 4; x < w + 4; x += 4) {
          const next = y(x, row);
          draw(x - 4, last, x, next, edge ? 1.15 : .82, color, alpha);
          last = next;
        }
      } else {
        const spacing = sparse ? 8 : 4.5;
        const speed = 16 + lane * 9 + row * 1.5;
        const offset = (time * speed + (row + rows) * spacing / 2) % spacing;
        for (let x = offset - spacing; x < w + 1; x += spacing) {
          const a = .5 + .5 * Math.sin(x * .029 - time * 1.5 + phase + row * .54);
          const cy = y(x, row);
          draw(x, cy, x, cy, 1.35 + a * .48, color, opacity * (.16 + a * .52));
        }
      }
    }
    for (let i = 0; i < (sparse ? 3 : 4); i++) {
      const row = i - 1;
      const pitch = 283 + 39 * i + 13 * lane;
      const offset = (time * (69 + i * 17 + lane * 11) + 99 * i + 71 * lane) % pitch;
      for (let x = offset - pitch; x < w; x += pitch) {
        const end = outlines ? x + (i % 2 ? 2 : 6) : x;
        draw(x, y(x, row), end, y(end, row), outlines ? 2.25 : 2.8, color, .98);
      }
    }
  }
}

function webgl(gl) {
  // One instanced draw for all lines, dots and packets. Expand each segment
  // to a quad, then antialias the distance to the finite line in the fragment.
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  shader(gl.VERTEX_SHADER, `#version 300 es
    layout(location=0) in vec4 ends;
    layout(location=1) in float thickness;
    layout(location=2) in vec4 ink;
    uniform vec2 size;
    out vec4 color;
    out vec2 local;
    flat out float len;
    flat out float radius;
    void main() {
      vec2 delta = ends.zw - ends.xy;
      len = length(delta);
      vec2 u = len > 0.0 ? delta / len : vec2(1.,0.);
      radius = thickness * .5;
      float pad = radius + 1.;
      local.x = (gl_VertexID & 1) == 0 ? -pad : len + pad;
      local.y = gl_VertexID < 2 ? -pad : pad;
      vec2 p = ends.xy + u * local.x + vec2(-u.y,u.x) * local.y;
      gl_Position = vec4(p / size * vec2(2.,-2.) + vec2(-1.,1.),0.,1.);
      color = ink;
    }`);
  shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    in vec4 color;
    in vec2 local;
    flat in float len;
    flat in float radius;
    out vec4 fragment;
    void main() {
      vec2 d = vec2(local.x - clamp(local.x,0.,len),local.y);
      float dist = length(d);
      float aa = max(.001, .54 * fwidth(dist));
      float a = color.a * (1. - smoothstep(radius-aa, radius+aa, dist));
      fragment = vec4(color.rgb * a, a);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [location, count, offset] of [[0,4,0],[1,1,16],[2,4,20]]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, count, gl.FLOAT, false, 36, offset);
    gl.vertexAttribDivisor(location, 1);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const size = gl.getUniformLocation(program, 'size');
  let buffer = new Float32Array(0), used = 0;
  function segment(x, y, x2, y2, width, rgb, a) {
    buffer[used++] = x; buffer[used++] = y; buffer[used++] = x2; buffer[used++] = y2;
    buffer[used++] = width;
    buffer[used++] = rgb[0] / 255; buffer[used++] = rgb[1] / 255; buffer[used++] = rgb[2] / 255;
    buffer[used++] = a;
  }
  return (w, h, t) => {
    const capacity = (4 * w + 128) * 9;
    if (buffer.length < capacity) buffer = new Float32Array(capacity);
    used = 0;
    stream(segment, w, h, t);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(size, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferData(gl.ARRAY_BUFFER, buffer, gl.STREAM_DRAW, 0, used);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, used / 9);
  };
}

function fallback(ctx) {
  if (!ctx) return null;
  function segment(x, y, x2, y2, width, rgb, a) {
    ctx.strokeStyle = 'rgba(' + rgb.join(',') + ',' + a + ')';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2 === x ? x + .01 : x2, y2);
    ctx.stroke();
  }
  return (w, h, t) => {
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.lineCap = 'round';
    ctx.clearRect(0, 0, w, h);
    stream(segment, w, h, t);
  };
}

let paint, visible = false, frame = 0, elapsed = 0, last = 0;
function tick(now) {
  const follow = motion === 'hover' && pointer?.inside && !reduce.matches;
  if (!last || now - last >= 32) {
    const dt = last ? Math.min(80, now - last) / 1000 : 0;
    last = now;
    elapsed += dt * speed;
    pull += ((follow ? 1 : 0) - pull) * .28;
    if (pull < .005) pull = 0;
    paint(canvas.clientWidth, canvas.clientHeight, elapsed);
  }
  frame = !reduce.matches && (motion === 'auto' || follow || pull) ? requestAnimationFrame(tick) : 0;
}

function update() {
  cancelAnimationFrame(frame);
  frame = last = 0;
  if (variant === 'off' || !visible || document.hidden || !canvas.clientWidth) return;
  if (!paint) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false });
    paint = gl ? webgl(gl) : fallback(canvas.getContext('2d'));
    if (!paint) { canvas.hidden = true; return; }
  }
  const ratio = Math.min(2, devicePixelRatio);
  const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  frame = requestAnimationFrame(tick);
}

function track(event) {
  if (motion !== 'hover' || variant === 'off' || reduce.matches || event.pointerType === 'touch') return;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left, y = event.clientY - rect.top;
  if (event.type === 'pointerleave' || event.type === 'pointercancel' || y < 0 || y > rect.height || x < 0 || x > rect.width) {
    if (pointer) pointer.inside = false;
    return;
  }
  pointer = { x, y, inside: true };
  if (!frame) update();
}
for (const el of [canvas, hero]) {
  el.addEventListener('pointermove', track);
  el.addEventListener('pointerenter', track);
  el.addEventListener('pointerleave', track);
  el.addEventListener('pointercancel', track);
}

function sizeBackdrop() {
  if (background) canvas.style.height = heading.offsetHeight + 2 * parseFloat(getComputedStyle(hero).paddingTop) + 'px';
}
new ResizeObserver(sizeBackdrop).observe(heading);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); }).observe(canvas);
new ResizeObserver(update).observe(canvas);
new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
function releasePointer() {
  if (pointer) pointer.inside = false;
}
window.addEventListener('blur', releasePointer);
window.addEventListener('scroll', releasePointer, { passive: true });
document.addEventListener('visibilitychange', update);
reduce.addEventListener('change', () => { pull = 0; update(); });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(frame); });
canvas.addEventListener('webglcontextrestored', () => { paint = null; update(); });

export function configure(options) {
  variant = options.flow;
  motion = options.motion;
  speed = Number(options.speed);
  background = options.place === 'hero';
  pointer = null;
  pull = 0;
  if (variant === 'off') canvas.remove();
  else if (background) {
    if (canvas.parentNode !== hero) hero.prepend(canvas);
    sizeBackdrop();
  } else {
    canvas.style.height = '';
    if (canvas.parentNode !== document.body) document.querySelector('.series-strip').after(canvas);
  }
  canvas.style.opacity = options.intensity / 100 * (background ? .25 : 1);
  update();
}

configure(riverDefaults);
