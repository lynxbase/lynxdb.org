const art = document.querySelector('.print__art');
const hero = art.parentElement;
const canvas = art.querySelector('canvas');
const playback = hero.querySelector('.playback');
const reading = matchMedia(document.getElementById('reading-layout').media);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 size, cursor;
uniform float time, scale, influence, heroHeight;
uniform bool small;
out vec4 color;

const vec3 paper = vec3(255,240,220)/255.;
const vec3 ink = vec3(7,8,15)/255.;
const vec3 blue = vec3(31,75,255)/255.;
const vec3 red = vec3(232,56,44)/255.;
const vec3 orange = vec3(255,143,43)/255.;

float hash(vec2 p) {
  vec3 v = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  v += dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
// Signed distance across a current that narrows at its turning point.
float field(vec2 p) {
  float x = p.x;
  vec2 delta = (p-cursor)*vec2(1.6,1.);
  float bend = influence*exp(-dot(delta,delta)*12.);
  float loop = time*.52;
  float y = 1.3 - .91*smoothstep(.27,.795,x);
  y += .12*sin(14.*x+.45+.46*sin(loop))+.038*sin(24.*x+2.6+loop);
  y += .034*cos(10.*x-loop*1.35);
  float w = .33+.078*sin(x*14.+2.+.55*cos(loop));
  if (small) {
    y = .56+.2*cos(x*5.2)+.09*sin(11.*x);
    w = .39;
  }
  return (p.y-y-.11*bend)/w;
}

vec3 ramp(float d) {
  vec3 c = mix(blue, paper,smoothstep(-.32,-.04,d));
  c = mix(c,red,smoothstep(.02,.31,d));
  return mix(c,orange,smoothstep(.35,.76,d));
}
float maskAt(float d) {
  return smoothstep(-1.25,-.46,d)*(1.-smoothstep(.64,1.5,d));
}

void main() {
  vec2 px = vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/scale;
  // Extra pixels below the hero continue the field at the same scale.
  vec2 res = vec2(size.x/scale,heroHeight);
  vec2 p = px/res;
  float edge = small ? smoothstep(0.,.24,p.y) : smoothstep(.25,.55,p.x-.33*pow(max(0.,1.-p.y),1.25));
  if (edge < .001) { color = vec4(ink,1.); return; }
  vec2 cell = floor(px/4.);
  vec2 b = mod(cell,2.);
  float threshold = (2.*abs(b.x-b.y)+b.y)*.25 + .24*hash(floor(cell/2.));
  float v = field((cell+.5)*4./res);
  vec3 c = maskAt(v)>threshold ? ramp(floor(v*3.+threshold)/3.) : ink;
  color=vec4(mix(ink,c,edge),1.);
}`;

function makeRenderer(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const uniform = key => gl.getUniformLocation(program, key);
  const locations = Object.fromEntries(['size','scale','time','cursor','influence','small','heroHeight'].map(key => [key, uniform(key)]));
  return (time, pointer) => {
    const ratio = Math.min(devicePixelRatio, 2, 3200 / art.clientWidth);
    const w = Math.round(art.clientWidth * ratio);
    const h = Math.round(art.clientHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(locations.size, w, h);
    gl.uniform1f(locations.scale, ratio);
    gl.uniform1f(locations.heroHeight, reading.matches ? art.clientHeight : hero.clientHeight);
    gl.uniform1f(locations.time, time);
    gl.uniform2f(locations.cursor, pointer.x, pointer.y);
    gl.uniform1f(locations.influence, pointer.strength);
    gl.uniform1i(locations.small, reading.matches);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function mount(gl) {
  let render = makeRenderer(gl);
  const pointer = { x: .8, y: .5, strength: 0 };
  const target = { ...pointer };
  let elapsed = 0, frame = 0, previous = 0, visible = false, paused = false;
  function animate(now) {
    frame = 0;
    const running = visible && !document.hidden && !reading.matches && !reduced.matches && !paused;
    if (running) {
      const dt = Math.min((now-previous)/1000, .05);
      previous = now;
      elapsed += dt;
      for (const key of Object.keys(pointer)) pointer[key] += (target[key]-pointer[key])*(1-Math.exp(-dt*7));
      frame = requestAnimationFrame(animate);
    }
    render(reading.matches || reduced.matches ? 0 : elapsed, pointer);
  }
  function refresh() {
    playback.hidden = reading.matches || reduced.matches;
    playback.setAttribute('aria-label', paused ? 'Play gradient' : 'Pause gradient');
    if (!frame) frame = requestAnimationFrame(animate);
  }
  hero.addEventListener('pointermove', e => {
    const rect = hero.getBoundingClientRect();
    target.x = (e.clientX-rect.x)/rect.width;
    target.y = (e.clientY-rect.y)/rect.height;
    target.strength = 1;
  });
  hero.addEventListener('pointerleave', () => { target.strength = 0; });
  playback.onclick = () => { paused = !paused; refresh(); };
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(art);
  new ResizeObserver(refresh).observe(art);
  for (const media of [reading, reduced]) media.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(frame); frame = 0; });
  canvas.addEventListener('webglcontextrestored', () => { render = makeRenderer(gl); refresh(); });
  refresh();
}

const gl = canvas.getContext('webgl2', { alpha:false, antialias:false });
if (gl) mount(gl);
else art.classList.add('static');
