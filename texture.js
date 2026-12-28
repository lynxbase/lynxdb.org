const art = document.querySelector('.print__art');
const hero = art.parentElement;
const canvas = art.querySelector('canvas');
const controls = document.querySelector('.swatches');
const select = controls.querySelector('select');
const playback = controls.querySelector('.playback');
const reading = matchMedia(document.getElementById('reading-layout').media);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const textures = ['Clean', 'Grain', 'Dither', 'Halftone', 'Smoke', 'Ribbed Glass', 'Silk', 'Pixel', 'Liquid Metal', 'Thread'];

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
uniform int textureID;
out vec4 color;

const vec3 paper = vec3(255,240,220)/255.;
const vec3 ink = vec3(7,8,15)/255.;
const vec3 blue = vec3(31,75,255)/255.;
const vec3 red = vec3(232,56,44)/255.;
const vec3 orange = vec3(255,143,43)/255.;
vec3 ground;

float hash(vec2 p) {
  vec3 v = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  v += dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float noise(vec2 p) {
  vec2 f = fract(p);
  f = f*f*(3.-2.*f);
  vec2 i = floor(p);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float vapor(vec2 p) {
  float sum = 0.;
  float amp = .5;
  for (int i=0;i<5;i++) {
    sum += amp*noise(p);
    p = mat2(1.63,1.18,-1.18,1.63)*p+5.2;
    amp *= .52;
  }
  return sum;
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
vec3 silk(float d, float f) {
  vec3 c = mix(blue,paper,smoothstep(-.32,-.14,d));
  c = mix(c,orange,smoothstep(-.06,.17,d));
  c = mix(c,red,smoothstep(.24,.57,d));
  return mix(ground,c,maskAt(d))*(1.-.33*f*f*maskAt(d));
}

void main() {
  vec2 px = vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/scale;
  // Extra pixels below the hero continue the field at the same scale.
  vec2 res = vec2(size.x/scale,heroHeight);
  vec2 p = px/res;
  ground = ink;
  float edge = small ? smoothstep(0.,.24,p.y) : smoothstep(.25,.55,p.x-.33*pow(max(0.,1.-p.y),1.25));
  if (edge < .001) { color = vec4(ground,1.); return; }
  float d = field(p);
  float amount = maskAt(d);
  vec3 c = mix(ground,ramp(d),amount);
  if (textureID==9) {
    // The tight blue and red threads fan out into unprinted paper.
    float strand = d*max(12.,res.y*.065) + (small ? .22 : 1.)*(.85*sin(20.*p.x+time+d*3.) + .3*sin(36.*p.x-time+d));
    float aa = max(fwidth(strand)*.55,.006);
    float dist = abs(fract(strand)-.5);
    float weight = .37*exp(-1.36*d*d)+.046;
    weight *= 1.-smoothstep(1.35,2.1,abs(d));
    float line = 1.-smoothstep(weight-aa,weight+aa,dist);
    line = mix(line,weight*2.,smoothstep(.36,.6,aa));
    c = mix(ground,ramp(d),line*(1.-smoothstep(1.17,2.02,abs(d))));
  } else if (textureID==1) {
    float grain = hash(floor(px));
    float v = d+(grain-.5)*.49;
    c = mix(ground,ramp(v)+(grain-.5)*.28,maskAt(v));
  } else if (textureID==2) {
    vec2 cell = floor(px/4.);
    vec2 b = mod(cell,2.);
    float threshold = (2.*abs(b.x-b.y)+b.y)*.25 + .24*hash(floor(cell/2.));
    float v = field((cell+.5)*4./res);
    c = maskAt(v)>threshold ? ramp(floor(v*3.+threshold)/3.) : ground;
  } else if (textureID==3) {
    mat2 rotation=mat2(.866,.5,-.5,.866);
    vec2 cell=rotation*px/8.;
    float v=field((transpose(rotation)*(floor(cell)+.5)*8.)/res);
    float r=length(fract(cell)-.5);
    float radius=.7*maskAt(v);
    c=mix(ground,ramp(v),1.-smoothstep(radius-.055,radius+.055,r));
  } else if (textureID==4) {
    vec2 uv=p*vec2(8.,4.)-vec2(time*.31,0.);
    float f=vapor(uv+vapor(uv*1.25+time*.21)*2.8);
    c=silk(d+1.55*(f-.5),f);
  } else if (textureID==5) {
    float lens=fract(px.x/32.);
    float v=field(p+vec2((lens-.5)*.016,0.))+.38*(lens-.5);
    c=mix(ground,ramp(v),maskAt(v));
    c*=1.-.16*pow(lens,5.);
    c=mix(c,paper,.2*pow(1.-lens,18.));
  } else if (textureID==6) {
    float fold=sin(d*5.+sin(12.*p.x+time)*2.+time*.5);
    float v=d+.19*fold;
    c=silk(v,fold);
    c=mix(c,vec3(1.),.14*pow(abs(fold),12.)*maskAt(d));
  } else if (textureID==7) {
    float v=field((floor(px/15.)+.5)*15./res);
    c=mix(ground,ramp(v),maskAt(v));
  } else if (textureID==8) {
    float v=d+.55*sin(d*3.+sin(12.*p.x+time)*3.+time*.42)+.22*cos(22.*p.x-d*4.-time);
    c=silk(v*1.25,sin(v*6.));
    c=mix(c,ink,.64*smoothstep(.28,.65,abs(v))*maskAt(d));
  } else {
    c=silk(d,0.);
  }
  color=vec4(mix(ground,c,edge),1.);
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
  const locations = Object.fromEntries(['size','scale','time','cursor','influence','textureID','small','heroHeight'].map(key => [key, uniform(key)]));
  return (time, pointer, mode) => {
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
    gl.uniform1i(locations.textureID, mode);
    gl.uniform1i(locations.small, reading.matches);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function mount(gl) {
  let render = makeRenderer(gl);
  const pointer = { x: .8, y: .5, strength: 0 };
  const target = { ...pointer };
  let elapsed = 0, frame = 0, previous = 0, visible = false, paused = false;
  textures.forEach(name => select.add(new Option(name, name)));
  const update = () => {
    const params = new URLSearchParams(location.search);
    select.value = textures.find(name => name.toLowerCase() === params.get('texture')) || 'Dither';
    refresh();
  };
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
    render(reading.matches || reduced.matches ? 0 : elapsed, pointer, select.selectedIndex);
  }
  function refresh() {
    controls.hidden = reading.matches;
    playback.hidden = reduced.matches;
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
  select.onchange = () => {
    const url = new URL(location.href);
    url.searchParams.set('texture',select.value.toLowerCase());
    history.replaceState(null,'',url);
    refresh();
  };
  for (const button of controls.querySelectorAll('[data-step]')) {
    button.onclick = () => {
      select.selectedIndex = (select.selectedIndex + Number(button.dataset.step) + textures.length) % textures.length;
      select.onchange();
    };
  }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); }).observe(art);
  new ResizeObserver(refresh).observe(art);
  for (const media of [reading, reduced]) media.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(frame); frame = 0; });
  canvas.addEventListener('webglcontextrestored', () => { render = makeRenderer(gl); refresh(); });
  update();
}

if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'wave-toggle';
  toggle.textContent = 'Extend wave';
  function extend(enabled) {
    hero.classList.toggle('wave-extended', enabled);
    toggle.setAttribute('aria-pressed', String(enabled));
  }
  extend(new URLSearchParams(location.search).get('wave') !== 'clip');
  toggle.onclick = () => {
    const enabled = !hero.classList.contains('wave-extended');
    extend(enabled);
    const url = new URL(location.href);
    url.searchParams.set('wave', enabled ? 'extend' : 'clip');
    history.replaceState(null, '', url);
  };
  controls.append(toggle);
}

const gl = canvas.getContext('webgl2', { alpha:false, antialias:false });
if (gl) mount(gl);
else art.classList.add('static');
