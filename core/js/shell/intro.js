/**
 * The shutdown animation: the desktop going back into the boot splash's mark,
 * before the real splash (linux/plymouth), which shows the mark in the same
 * place and size. Everything's a function of one clock, so it's run backwards
 * here; forwards it's the way back (rev/intro's preview). The taskbar's window
 * covers the whole screen while it runs (shell-host.cjs `fill`, main.js), so
 * the real taskbar and everything over it are in one page, and nothing has to be
 * kept in step across windows. Under it is the real desktop: this only ever puts
 * darkness over it, so it starts from exactly what's there.
 *
 * Each thing is caused by the one before, not steps in turn. Forwards: the splash's light is drawn into the
 * mark, the mark flies with that light falling on the painting, and its impact
 * in the corner sends a wave along the bottom of the screen that lifts the
 * taskbar, each thing on it appearing as the wave reaches it, while the painting
 * spreads from the same point.
 *
 * Several screens are one picture (`screens`): each one's taskbar window draws its own part, by where it is from the
 * main one, which has the mark. The dark comes in from the farthest screen towards it.
 *
 * Anything going wrong here ends it, and main.js ends it regardless after a
 * while: never a dark screen.
 */

// The clock's beats, in milliseconds from the mark gathering itself. They overlap: nothing waits for the one before to finish.
const GATHER = 340;   // the light drawn into the mark
const LANDS = 900;    // the mark hits the corner
const WAVE = 760;     // the wave's head crossing the screen
const SWELL = 680;    // how long the taskbar takes to settle where the wave has passed
const BLOOM = 2100;   // the painting spreading from the impact
export const END = LANDS + BLOOM + 500;
const OUT_FROM = 2150; // run backwards from here: anything later is the desktop at rest, nothing to see
const HOLD = 600;      // past the mark's start: the last of its light off the painting, the plain splash
const REST_MS = 900;   // the preview, on the splash before it comes back
const BAR = 54;
const GROWN = 200;    // the window's taller than this: it's covering the screen
const NEUTRAL_GLOW = [205, 210, 225]; // with no colour to go on: the wallpaper's and the tint both grey
const MARK_URL = new URL('../../assets/atmos-mark-large.png', import.meta.url).href;
const AURA_URL = new URL('../../assets/atmos-aura.png', import.meta.url).href;
const SMALLEST_PAINT = 1920; // the painting's edge is soft: it needn't be drawn at the screen's full size

import { colourOf, glowFrom } from '../core/wallpaper-tone.js';

let letGoTimer = 0;    // one that's over, waiting to let the taskbar go

const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const mix = (a, b, t) => a + (b - a) * t;

/** A spring's step response: x from 0 to 1, settled by 1. As the launcher's rail (rail-motion.js). */
export function spring(x, damping = 0.55) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const rate = Math.log(1000), frequency = (rate / damping) * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-rate * x) * (Math.cos(frequency * x) + (rate / frequency) * Math.sin(frequency * x));
}

const VERTEX = `#version 300 es
in vec2 a; out vec2 v;
void main() { v = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;
// The darkness over the desktop, premultiplied: where it's gone, the real desktop shows.
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform vec2 impact, lamp, size, from;
uniform vec3 glow;
uniform float front, lampPower, lampReach, rimPower;
const vec3 GROUND = vec3(.0196, .0196, .0235);
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float sum = 0., amount = .5;
  for (int k = 0; k < 5; k++) { sum += amount * noise(p); p = p * 2.03 + vec2(17.3, 9.1); amount *= .5; }
  return sum;
}
void main() {
  vec2 p = v * size; // in the main screen's heights
  // The mark's light, in the dark: what you can just make out before it all comes up.
  float lampDistance = length(p - lamp * size);
  float lit = lampPower * exp(-(lampDistance * lampDistance) / (lampReach * lampReach));
  float covered = 0., developed = 0., rim = 0.;
  if (front > -.55) {
    // How far the paint has come: a distance from the impact made uneven, so its edge creeps and fingers.
    vec2 q = p + from; // one unevenness across every screen
    float coarse = fbm(q * 2.6 + 3.1), fine = fbm(q * 11. + 8.7);
    float past = front - (length(p - impact * size) + (coarse - .5) * .7 + (fine - .5) * .13);
    covered = smoothstep(-.012, .13, past);
    developed = smoothstep(.02, .75, past);
    rim = exp(-pow((past - .025) / .036, 2.)) * rimPower * (.4 + .9 * fine);
  }
  float dark = 1. - max(covered, lit);
  // It arrives dark and cool, its real colours a moment later.
  float shade = covered * (1. - developed) * .72;
  float alpha = dark + (1. - dark) * shade;
  vec3 colour = GROUND * dark + glow * .075 * (1. - dark) * shade;
  colour += glow * (rim * .3 + lit * .035) + vec3(rim * rim * .16);
  o = vec4(colour, alpha);
}`;

function startPaint(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const shader = (type, source) => {
    const made = gl.createShader(type);
    gl.shaderSource(made, source);
    gl.compileShader(made);
    if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made) || 'a shader');
    return made;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'the program');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.clearColor(0, 0, 0, 0);
  const at = Object.fromEntries(['impact', 'lamp', 'glow', 'size', 'from', 'front', 'lampPower', 'lampReach', 'rimPower'].map(name => [name, gl.getUniformLocation(program, name)]));
  return { gl, at };
}

/**
 * The animation over `bar` (the taskbar, js/shell/taskbar.js), from play().
 * `atSplash(stats)` when a shutdown's has reached the splash; `done(stats)` when
 * a preview's over or it failed. stats: { frames, slowest, slow }. `tone`: the
 * wallpaper's average colour (wallpaper-tone.js), whose hue its light is; with
 * none, or grey, the tint set in Settings'; with that grey too, a soft white.
 * `screen`: this one's name (null: the main one); `screens`: all of them, { name, x, y, width, height } from the main one's corner.
 */
export function createIntro({ bar, tone = null, screen = null, screens = [], done = () => {}, atSplash = () => {} }) {
  clearInterval(letGoTimer); // another straight after one: this one's holding the taskbar now
  const root = document.documentElement;
  const tint = name => colourOf(getComputedStyle(root).getPropertyValue(name));
  const glow = glowFrom(tone) || glowFrom(tint('--taskbar-rgb')) || NEUTRAL_GLOW;
  const GLOW = glow.join(',');
  const paintCanvas = document.createElement('canvas');
  paintCanvas.className = 'intro-layer intro-paint';
  const lightCanvas = document.createElement('canvas');
  lightCanvas.className = 'intro-layer intro-light';
  document.body.append(paintCanvas, lightCanvas);
  const pen = lightCanvas.getContext('2d');
  const mark = new Image(), aura = new Image();
  mark.src = MARK_URL;
  // The splash's light, in this one's colour: its shape is the picture's alpha.
  let auraLit = null;
  aura.onload = () => {
    const made = document.createElement('canvas');
    made.width = aura.naturalWidth;
    made.height = aura.naturalHeight;
    const brush = made.getContext('2d');
    brush.drawImage(aura, 0, 0);
    brush.globalCompositeOperation = 'source-in';
    brush.fillStyle = `rgb(${GLOW})`;
    brush.fillRect(0, 0, made.width, made.height);
    auraLit = made;
  };
  aura.src = AURA_URL;

  let paint = null;
  try { paint = startPaint(paintCanvas); }
  catch (error) { console.warn('[intro] the painting falls back to a fade:', error.message); }
  if (!paint) paintCanvas.style.background = '#050506';

  let W = 1, H = 1, ratio = 1;
  let main = { x: 0, y: 0, width: 1, height: 1 }; // the main screen, from this one's corner
  let farX = 1;        // how far the wave goes
  let far = 1;         // and the painting, in the main screen's heights
  let toLeft = false;  // a screen on the left of the main one: a wave that way too
  let landing = { x: 25.5, y: 0 };
  let direction = 0;   // which way the clock's running; 0: resting on the splash
  function fit() {
    W = Math.max(1, innerWidth);
    H = Math.max(1, innerHeight);
    ratio = Math.min(devicePixelRatio || 1, 2);
    lightCanvas.width = Math.round(W * ratio);
    lightCanvas.height = Math.round(H * ratio);
    const paintRatio = Math.min(ratio, SMALLEST_PAINT / W);
    paintCanvas.width = Math.round(W * paintRatio);
    paintCanvas.height = Math.round(H * paintRatio);
    const own = screen === null ? null : screens.find(item => item.name === screen);
    const from = own || { x: 0, y: 0 };
    const all = (screens.length > 1 && (screen === null || own) ? screens : [{ name: null, x: 0, y: 0, width: W, height: H }])
      .map(item => ({ ...item, x: item.x - from.x, y: item.y - from.y }));
    main = all.find(item => item.name === null) || { x: 0, y: 0, width: W, height: H };
    // It lands exactly on the taskbar's own mark.
    const box = screen === null && bar.querySelector('.sidebar-footer-name')?.getBoundingClientRect();
    landing = box && box.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height } : { x: main.x + 25.5, y: main.y + main.height - 27, height: 20 };
    farX = Math.max(...all.flatMap(item => [landing.x - item.x, item.x + item.width - landing.x])) + 60;
    toLeft = all.some(item => item.x < main.x);
    const across = Math.hypot(main.width / main.height, 1);
    const corners = all.flatMap(item => [item.x, item.x + item.width].flatMap(x => [item.y, item.y + item.height].map(y => Math.hypot(x - landing.x, y - landing.y) / main.height)));
    far = Math.max(across, ...corners);
    far += (far - across) * 0.15 + 1.35;
  }

  const centre = () => ({ x: main.x + main.width / 2, y: main.y + main.height / 2 });

  // The wave: its head fast from the corner, easing out past the farthest edge.
  const arrival = x => LANDS + WAVE * (1 - Math.cbrt(1 - clamp(Math.abs(x - landing.x) / farX)));
  const gone = t => farX * (1 - (1 - clamp((t - LANDS) / WAVE)) ** 3);
  /** The taskbar's top edge at `x`: rising from the screen's bottom as the wave passes, overshooting, settling. */
  const edgeAt = (x, t) => H - BAR * spring((t - arrival(x)) / SWELL, 0.5);

  /** The mark's flight: it draws back, then swoops, accelerating until it hits. */
  function flight(t) {
    const a = centre(), b = landing;
    const back = { x: a.x - b.x, y: a.y - b.y };
    const size = Math.hypot(back.x, back.y) || 1;
    const drawBack = 16 * Math.sin(clamp(t / GATHER) * Math.PI / 2);
    const start = { x: a.x + (back.x / size) * drawBack, y: a.y + (back.y / size) * drawBack };
    const u = clamp((t - GATHER * 0.75) / (LANDS - GATHER * 0.75));
    const s = u ** 2.3;
    const c1 = { x: start.x + main.width * 0.03, y: start.y - main.height * 0.16 };
    const c2 = { x: b.x + main.width * 0.2, y: b.y - main.height * 0.62 };
    const i = 1 - s;
    return {
      s,
      x: i ** 3 * start.x + 3 * i * i * s * c1.x + 3 * i * s * s * c2.x + s ** 3 * b.x,
      y: i ** 3 * start.y + 3 * i * i * s * c1.y + 3 * i * s * s * c2.y + s ** 3 * b.y,
    };
  }

  function drawPainting(t, lamp, power, reach) {
    const u = clamp((t - LANDS) / BLOOM);
    if (!paint) {
      // No WebGL here: a plain fade, so it still ends on the desktop.
      paintCanvas.style.opacity = String(1 - clamp((t - LANDS) / 1200));
      return;
    }
    const front = t < LANDS ? -0.6 : mix(-0.25, far, 1 - (1 - u) ** 2.6);
    const rim = clamp((t - LANDS) / 120) * (1 - clamp((t - LANDS - BLOOM * 0.45) / (BLOOM * 0.5)));
    const { gl, at } = paint;
    gl.viewport(0, 0, paintCanvas.width, paintCanvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(at.impact, landing.x / W, 1 - landing.y / H);
    gl.uniform2f(at.lamp, lamp.x / W, 1 - lamp.y / H);
    gl.uniform3f(at.glow, glow[0] / 255, glow[1] / 255, glow[2] / 255);
    gl.uniform2f(at.size, W / main.height, H / main.height);
    gl.uniform2f(at.from, -main.x / main.height, (main.y + main.height - H) / main.height);
    gl.uniform1f(at.front, front);
    gl.uniform1f(at.lampPower, power);
    gl.uniform1f(at.lampReach, reach);
    gl.uniform1f(at.rimPower, rim);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** The real taskbar, under the wave's shape; what's on it as the wave reaches it. */
  function drawTaskbar(t) {
    const top = H - BAR;
    const step = Math.max(12, W / 90);
    const points = [];
    for (let x = 0; x <= W + step; x += step) points.push(`${x.toFixed(1)}px ${Math.max(0, edgeAt(x, t) - top).toFixed(2)}px`);
    bar.style.clipPath = `polygon(0 ${BAR}px, ${points.join(', ')}, ${(W + step).toFixed(1)}px ${BAR}px)`;
    for (const item of bar.querySelectorAll('.taskbar-entry, .taskbar-tray')) {
      const box = item.getBoundingClientRect();
      const age = t - arrival(box.left + box.width / 2) - 40;
      const up = spring(age / 520, 0.55);
      item.style.opacity = String(clamp(age / 110));
      item.style.transform = `translateY(${((1 - up) * 22).toFixed(2)}px) scale(${(0.55 + 0.45 * up).toFixed(3)})`;
    }
    const brand = bar.querySelector('.sidebar-footer-brand');
    if (brand) brand.style.opacity = String(clamp((t - LANDS - 350) / 250));
  }

  function drawWave(t) {
    if (t < LANDS) return;
    const top = H - BAR;
    const step = 4;
    // Where it swells past the taskbar's own height: the same glass.
    pen.fillStyle = getComputedStyle(bar).getPropertyValue('--tb-glass') || 'rgba(22,22,24,.88)';
    pen.beginPath();
    pen.moveTo(0, top);
    for (let x = 0; x <= W + step; x += step) pen.lineTo(x, Math.min(edgeAt(x, t), top));
    pen.lineTo(W + step, top);
    pen.closePath();
    pen.fill();
    // The line: bright where the wave just passed, dying back into the taskbar's own.
    pen.lineCap = 'butt';
    for (let x = 0; x < W; x += step) {
      const age = t - arrival(x);
      if (age < 0) continue;
      const fresh = Math.exp(-age / 380);
      if (fresh < 0.012) continue;
      const y0 = edgeAt(x, t), y1 = edgeAt(x + step, t);
      pen.strokeStyle = `rgba(255,255,255,${(0.85 * fresh).toFixed(3)})`;
      pen.lineWidth = 1;
      pen.beginPath(); pen.moveTo(x, y0); pen.lineTo(x + step, y1); pen.stroke();
      if (fresh > 0.03) {
        pen.strokeStyle = `rgba(${GLOW},${(0.5 * fresh).toFixed(3)})`;
        pen.lineWidth = 5;
        pen.beginPath(); pen.moveTo(x, y0); pen.lineTo(x + step, y1); pen.stroke();
      }
    }
    // The head, a spark running along the bottom of the screen.
    for (const head of toLeft ? [landing.x + gone(t), landing.x - gone(t)] : [landing.x + gone(t)]) {
      if (head < -46 || head > W + 40) continue;
      const glow = pen.createRadialGradient(head, H - 3, 0, head, H - 3, 46);
      glow.addColorStop(0, 'rgba(255,255,255,.95)');
      glow.addColorStop(0.18, `rgba(${GLOW},.6)`);
      glow.addColorStop(1, `rgba(${GLOW},0)`);
      pen.fillStyle = glow;
      pen.beginPath(); pen.arc(head, H - 3, 46, 0, Math.PI * 2); pen.fill();
    }
  }

  function drawImpact(t) {
    const age = t - LANDS;
    if (age < 0 || age > 900) return;
    const out = 1 - (1 - clamp(age / 900)) ** 3;
    pen.strokeStyle = `rgba(${GLOW},${(0.55 * (1 - out)).toFixed(3)})`;
    pen.lineWidth = mix(3, 0.5, out);
    pen.beginPath(); pen.arc(landing.x, landing.y, mix(6, 300, out), 0, Math.PI * 2); pen.stroke();
    const flash = pen.createRadialGradient(landing.x, landing.y, 0, landing.x, landing.y, 150);
    flash.addColorStop(0, `rgba(255,255,255,${(0.75 * Math.exp(-age / 90)).toFixed(3)})`);
    flash.addColorStop(0.3, `rgba(${GLOW},${(0.5 * Math.exp(-age / 200)).toFixed(3)})`);
    flash.addColorStop(1, `rgba(${GLOW},0)`);
    pen.fillStyle = flash;
    pen.beginPath(); pen.arc(landing.x, landing.y, 150, 0, Math.PI * 2); pen.fill();
  }

  /** The mark, its light, and the streak behind it as it flies. */
  function drawMark(t, breath) {
    const { x, y, s } = flight(t);
    const big = main.height / 9;
    const gather = clamp(t / GATHER);
    const flying = clamp((t - GATHER * 0.75) / (LANDS - GATHER * 0.75));
    const height = mix(mix(big, big * 0.9, Math.sin(gather * Math.PI / 2)), landing.height || 20, s);
    const width = height * ((mark.naturalWidth / (mark.naturalHeight || 1)) || 1.06);

    // A comet's tail: where it was, moments ago, whichever way the clock is running.
    if (t > GATHER && t < LANDS + 90) {
      const length = 26;
      pen.globalCompositeOperation = 'lighter';
      pen.lineCap = 'butt';
      for (let i = 0; i < length; i++) {
        const ago = n => (direction < 0 ? Math.min(t + n * 7, LANDS) : Math.min(t, LANDS) - n * 7);
        const a = flight(ago(i)), b = flight(ago(i + 1));
        const fade = (1 - i / length) * clamp((LANDS + 90 - t) / 90);
        pen.strokeStyle = `rgba(${GLOW},${(0.42 * fade * fade).toFixed(3)})`;
        pen.lineWidth = mix(height * 0.34, 1, i / length);
        pen.beginPath(); pen.moveTo(a.x, a.y); pen.lineTo(b.x, b.y); pen.stroke();
      }
      pen.globalCompositeOperation = 'source-over';
    }

    // Its light: breathing on the splash, drawn in as it gathers, carried with it, spent on impact.
    const auraSize = big * 2.75 * mix(mix(1, 0.62, Math.sin(gather * Math.PI / 2)), 0.4, s);
    const auraAlpha = t <= 0 ? breath : mix(mix(breath, 1, gather), 0.9, flying) * (1 - clamp((t - LANDS) / 90));
    if (auraAlpha > 0.001 && auraLit) {
      const auraHeight = auraSize * (aura.naturalHeight / aura.naturalWidth);
      pen.globalAlpha = auraAlpha;
      pen.drawImage(auraLit, x - auraSize / 2, y - auraHeight / 2, auraSize, auraHeight);
    }

    // On impact it squashes against the corner, rings out, and hands over to the taskbar's own.
    const age = t - LANDS;
    const ring = age > 0 ? Math.exp(-age / 150) * Math.cos(age / 34) : 0;
    const wide = width * (1 + 0.34 * ring), tall = height * (1 - 0.26 * ring);
    const alpha = 1 - clamp((age - 450) / 250);
    if (mark.naturalWidth && alpha > 0) {
      pen.globalAlpha = alpha;
      pen.drawImage(mark, x - wide / 2, y - tall / 2, wide, tall);
    }
    pen.globalAlpha = 1;
  }

  /** Everything at moment `t`. */
  function draw(t) {
    const breath = 0.515 + 0.335 * Math.sin((performance.now() / 3200) * Math.PI * 2 - Math.PI / 2); // the splash's: .18 to .85, every 3.2 s
    const { x, y } = flight(t);
    const flying = clamp(t / LANDS);
    // Past the mark's start its light leaves the painting: the plain splash, as the real one is.
    const wake = clamp((t + HOLD * 0.75) / (HOLD * 0.75));
    const lampPower = (t <= 0 ? breath * 0.22 : mix(0.22, 0.6, flying)) * wake * (1 - clamp((t - LANDS) / 500));
    drawPainting(t, { x, y }, lampPower, mix(0.42, 0.3, flying));
    drawTaskbar(t);
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, W, H);
    drawWave(t);
    drawImpact(t);
    drawMark(t, breath);
  }

  // ── The clock ──
  const stats = { frames: 0, slowest: 0, slow: 0 };
  const report = () => ({ frames: stats.frames, slowest: Math.round(stats.slowest), slow: stats.slow });
  let t = OUT_FROM;
  let mode = null;     // 'out': to the splash, and stays; 'preview': back again after
  let playedAt = 0;
  let restedAt = 0;
  let grown = false;
  let last = 0;
  let asked = 0;
  let over = false;

  function clearUp() {
    cancelAnimationFrame(asked);
    removeEventListener('resize', fit);
    paintCanvas.remove();
    lightCanvas.remove();
    bar.style.clipPath = '';
    // The taskbar stays at the bottom until its window's back to its own size (main.js is told after this): let go
    // now, it would fill the window, and for a moment its glass the whole screen.
    const letGo = () => {
      if (innerHeight > GROWN && performance.now() < givenUpAt) return;
      clearInterval(waiting);
      delete root.dataset.intro;
    };
    const givenUpAt = performance.now() + 1500;
    const waiting = letGoTimer = setInterval(letGo, 30);
    letGo();
    for (const item of bar.querySelectorAll('.taskbar-entry, .taskbar-tray, .sidebar-footer-brand')) {
      item.style.opacity = '';
      item.style.transform = '';
    }
  }
  function finish() {
    if (over) return;
    over = true;
    clearUp();
    done(report());
  }
  /** On the splash: it stays there for a shutdown, whose session ends under it; a preview rests, then comes back. */
  function reachedSplash(time) {
    t = -HOLD;
    direction = 0;
    restedAt = time;
    if (mode === 'out') atSplash(report());
  }
  function frame(time) {
    if (over) return;
    if (!mode) { asked = requestAnimationFrame(frame); return; }
    try {
      const gap = last ? time - last : 0;
      last = time;
      // Its window may still be growing to the screen's size: nothing's moved until it has.
      if (!grown) {
        grown = innerHeight > GROWN || time - playedAt > 700;
        if (!grown) { asked = requestAnimationFrame(frame); return; }
      }
      stats.frames += 1;
      stats.slowest = Math.max(stats.slowest, gap);
      if (gap > 34) stats.slow += 1;
      t += clamp(gap, 0, 60) * direction;
      if (direction < 0 && t <= -HOLD) reachedSplash(time);
      if (mode === 'preview' && direction === 0 && time - restedAt > REST_MS) direction = 1;
      draw(t);
      if (direction > 0 && t >= END) { finish(); return; }
      asked = requestAnimationFrame(frame);
    } catch (error) {
      console.warn('[intro] ended early:', error.message);
      // A shutdown goes on regardless (main.js doesn't wait long either).
      if (mode === 'out') atSplash(report());
      finish();
    }
  }

  root.dataset.intro = '';
  fit();
  addEventListener('resize', fit);
  asked = requestAnimationFrame(frame);

  return {
    /** Play it: `run` 'out' (to the splash, staying there; `atSplash` when it's there) or 'preview' (and back). */
    play({ run = 'preview' } = {}) {
      if (over || mode) return;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still && run !== 'out') { finish(); return; }
      mode = run;
      playedAt = performance.now();
      direction = -1;
      if (still) t = -HOLD + 1;
    },
    /** Told to stop (main.js, however it got here): gone, saying nothing. */
    stop() { if (!over) { over = true; clearUp(); } },
    /** The whole picture at a moment, for looking at (scripts/e2e). */
    draw,
    get over() { return over; },
  };
}
