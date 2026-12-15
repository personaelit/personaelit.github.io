/**
 * Resonance: a guitar-reactive visual.
 *
 *   strum / pluck (onset)  → ripple; harder = bigger, brighter, more rings
 *   chord                  → spiral, one arm per chord tone; major turns
 *                            clockwise, minor counter-clockwise; it stays lit
 *                            and spins with the volume while the chord rings
 *   single note            → bloom, sparks and an orbiting comet, placed on
 *                            the circle of fifths (low notes near the middle)
 *   loudness               → central glow, spiral speed and brightness,
 *                            the pitch-class wheel around the edge
 *
 * Colour comes from the circle of fifths, so related chords share related hues.
 */
import { createAnalyzer } from './analysis.js';
import { createDemo } from './demo.js';

const TAU = Math.PI * 2;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const NAMES_KEY = 'resonance-names';
const SENS_KEY = 'resonance-sensitivity';
const QUALITY_LABEL = {
  '': 'major', m: 'minor', 7: 'dominant seventh', maj7: 'major seventh', m7: 'minor seventh',
  sus2: 'suspended second', sus4: 'suspended fourth', dim: 'diminished', aug: 'augmented', 5: 'power chord',
};
/** Spiral shape per chord quality: direction and how many turns. */
const SPIRAL_SHAPE = {
  '': [1, 1.1], m: [-1, 1.5], 7: [1, 1.35], maj7: [1, 1.3], m7: [-1, 1.75],
  sus2: [1, 0.85], sus4: [-1, 0.85], dim: [-1, 2.1], aug: [1, 2.1], 5: [1, 0.7],
};

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
const g = canvas.getContext('2d');

const fifths = (pc) => (pc * 7) % 12;
/** @param {number} pc pitch class 0–11 @returns {number} hue in degrees */
const hueOf = (pc) => (fifths(pc) * 30 + 350) % 360;
const angleOf = (pc) => (fifths(pc) / 12) * TAU - Math.PI / 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rand = (a, b) => a + Math.random() * (b - a);

let W = 0, H = 0, CX = 0, CY = 0, R = 0;

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  W = innerWidth; H = innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  CX = W / 2;
  CY = H / 2 - Math.min(30, H * 0.04);
  R = Math.min(W, H) * 0.42;
  g.fillStyle = '#05060c';
  g.fillRect(0, 0, W, H);
}

/* ---------- scene ---------- */

const ripples = [], spirals = [], sparks = [], orbiters = [], blooms = [];
const chromaVis = new Float32Array(12);
const S = { level: 0, smooth: 0, flash: 0, hue: 190, chord: null, lastEvent: -10, lastCheck: 0, nextAmbient: 0, labels: true };

function addRipple(x, y, hues, strength, sym, t, scale = 1) {
  const r = {
    x, y, hues, strength, sym, born: t, rot: rand(0, TAU),
    life: 2 + 1.6 * strength,
    maxR: R * (0.35 + 0.95 * strength) * scale,
    rings: REDUCED ? 1 : 1 + Math.round(2 * strength),
  };
  ripples.push(r);
  if (ripples.length > 40) ripples.shift();
  return r;
}

function addSparks(x, y, hues, count, speed, t) {
  const n = REDUCED ? Math.ceil(count / 4) : count;
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = speed * rand(0.35, 1);
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, hue: hues[i % hues.length], born: t, life: rand(0.7, 1.5), size: rand(0.8, 2.2) });
  }
  if (sparks.length > 900) sparks.splice(0, sparks.length - 900);
}

function notePos(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const a = angleOf(pc);
  const r = R * (0.22 + 0.72 * clamp((midi - 40) / 44));
  return { x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r, a, r };
}

/** An onset was heard: answer right away, then colour it once we know what it was. */
function strike(strength, t) {
  S.flash = Math.max(S.flash, strength);
  const ripple = addRipple(CX, CY, [S.hue], strength, 0, t);
  pending.push({ due: t + 0.12, strength, ripple });
}

function respond(c, p, t) {
  S.lastEvent = t;
  const str = p.strength;
  if (c.kind === 'chord') {
    const hues = c.tones.map(hueOf);
    if (p.ripple) { p.ripple.hues = hues; p.ripple.sym = c.tones.length; } else addRipple(CX, CY, hues, str, c.tones.length, t);
    for (const s of spirals) s.current = false;
    const [dir, turns] = SPIRAL_SHAPE[c.quality] ?? [1, 1.2];
    spirals.push({ tones: c.tones, hues, dir, turns, born: t, str, alpha: 0, current: true, rot: rand(0, TAU) });
    if (spirals.length > 6) spirals.shift();
    addSparks(CX, CY, hues, Math.round(12 + 40 * str), 120 + 380 * str, t);
    S.chord = c;
    S.hue = hueOf(c.root);
    showName(c.name, (QUALITY_LABEL[c.quality] ?? '') + ' chord', S.hue);
  } else if (c.kind === 'note') {
    const hue = hueOf(c.root);
    const pos = notePos(c.midi);
    if (p.ripple) { p.ripple.hues = [hue]; p.ripple.maxR *= 0.55; }
    addRipple(pos.x, pos.y, [hue], str, 0, t, 0.55);
    blooms.push({ x: pos.x, y: pos.y, hue, born: t, str });
    addSparks(pos.x, pos.y, [hue, (hue + 30) % 360], Math.round(10 + 26 * str), 80 + 260 * str, t);
    orbiters.push({ ang: pos.a, rad: pos.r, hue, born: t, str, life: 5 + 3 * str, speed: rand(0.3, 0.6) * (c.midi % 2 ? 1 : -1) });
    if (orbiters.length > 24) orbiters.shift();
    S.hue = hue;
    showName(c.name.replace(/(-?\d+)$/, '<sub>$1</sub>'), 'note', hue);
  } else if (p.ripple) {
    p.ripple.hues = [hueOf(c.root)];
  }
}

/* ---------- name readout ---------- */

let nameTimer = 0;
function showName(html, kind, hue) {
  const el = $('name');
  el.innerHTML = html;
  el.style.color = `hsl(${hue} 85% 72%)`;
  $('kind').textContent = kind;
  const box = el.parentElement;
  box.classList.remove('fade');
  clearTimeout(nameTimer);
  nameTimer = setTimeout(() => box.classList.add('fade'), 2200);
}

/* ---------- audio ---------- */

let actx = null, analyser = null, buf = null, analyzer = null, mic = null, demo = null;
let pending = [];

/** Must be called inside a tap, before any await: iOS keeps the context suspended otherwise. */
function ensureAudio() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = actx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0;
    const sink = actx.createGain(); // keeps the analyser pulled in every browser, silently
    sink.gain.value = 0;
    analyser.connect(sink).connect(actx.destination);
    buf = new Float32Array(analyser.fftSize);
    analyzer = createAnalyzer(actx.sampleRate);
    analyzer.setSensitivity(+$('sens').value);
    demo = createDemo(actx, [actx.destination, analyser]);
  }
  return actx.resume();
}

async function startMic() {
  const resumed = ensureAudio();
  stopDemo();
  let stream;
  try {
    // Raw signal: voice-call processing squashes guitar sustain and dynamics.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    $('introMsg').textContent = 'The microphone is blocked here. Allow it for this site, or try the demo guitar.';
    $('intro').hidden = false;
    return;
  }
  try { await resumed; } catch (e) { /* resumes on the next tap */ }
  const src = actx.createMediaStreamSource(stream);
  src.connect(analyser);
  mic = { stream, src };
  started();
}

function stopMic() {
  if (!mic) return;
  mic.src.disconnect();
  mic.stream.getTracks().forEach((tr) => tr.stop());
  mic = null;
  syncButtons();
}

function startDemo() {
  ensureAudio();
  stopMic();
  demo.start();
  started();
}

function stopDemo() {
  if (demo && demo.running()) demo.stop();
  syncButtons();
}

function started() {
  $('intro').hidden = true;
  $('introMsg').textContent = '';
  syncButtons();
  poke();
}

const active = () => !!mic || !!(demo && demo.running());

function syncButtons() {
  const m = !!mic, d = !!(demo && demo.running());
  $('listen').textContent = m ? 'Stop' : 'Listen';
  $('listen').setAttribute('aria-pressed', String(m));
  $('demo').textContent = d ? 'Stop demo' : 'Demo';
  $('demo').setAttribute('aria-pressed', String(d));
}

function listen(t) {
  if (!active()) {
    S.level *= 0.9;
    S.smooth *= 0.97;
    for (let i = 0; i < 12; i++) chromaVis[i] *= 0.95;
    $('meter').style.height = '0%';
    return;
  }
  analyser.getFloatTimeDomainData(buf);
  const r = analyzer.process(buf, t);
  S.level = r.level;
  S.smooth += (r.level - S.smooth) * (r.level > S.smooth ? 0.3 : 0.05);
  $('meter').style.height = (r.level * 100).toFixed(1) + '%';
  for (let i = 0; i < 12; i++) {
    const target = r.audible ? analyzer.chroma[i] * (0.3 + 0.7 * r.level) : 0;
    chromaVis[i] += (target - chromaVis[i]) * 0.12;
  }

  if (r.onset) strike(r.onset.strength, t);
  while (pending.length && pending[0].due <= t) respond(analyzer.classify(buf), pending.shift(), t);

  // A chord that changes without a clear strum (hammer-ons, slow arpeggios): drift into it.
  if (r.audible && !pending.length && t - S.lastEvent > 0.6 && t - S.lastCheck > 0.4) {
    S.lastCheck = t;
    const c = analyzer.classify(buf);
    if (c.kind === 'chord' && c.score > 0.86 && (!S.chord || c.name !== S.chord.name)) respond(c, { strength: 0.3 }, t);
  }
}

/* ---------- drawing ---------- */

function drawRipple(rp, t) {
  const age = t - rp.born;
  const n = rp.hues.length;
  for (let i = 0; i < rp.rings; i++) {
    const a = age - i * 0.14;
    if (a < 0) continue;
    const p = a / rp.life;
    if (p >= 1) continue;
    const r = rp.maxR * (1 - (1 - p) ** 2.4);
    const alpha = (1 - p) ** 1.6 * (0.3 + 0.7 * rp.strength) * (1 - i * 0.28);
    g.lineWidth = 0.6 + (1 + 4 * rp.strength) * (1 - p);
    const wob = rp.sym ? 0.06 * (1 - p) : 0;
    const steps = Math.max(48, Math.min(160, r * 0.5));
    for (let k = 0; k < n; k++) {
      g.strokeStyle = `hsla(${rp.hues[k]} 90% 66% / ${alpha})`;
      g.beginPath();
      const from = (k / n) * TAU, to = ((k + 1) / n) * TAU;
      const seg = Math.ceil((steps * (to - from)) / TAU);
      for (let j = 0; j <= seg; j++) {
        const th = from + ((to - from) * j) / seg + rp.rot;
        const rr = r * (1 + wob * Math.sin(rp.sym * th + age * 1.5));
        const x = rp.x + Math.cos(th) * rr, y = rp.y + Math.sin(th) * rr;
        j ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
  }
  return age < rp.life + rp.rings * 0.14;
}

function drawSpiral(sp, t, dt) {
  const age = t - sp.born;
  let target = 0;
  if (sp.current) {
    target = 0.25 * clamp(S.smooth * 8) + 0.75 * S.smooth;      // stays lit while the chord rings, fades as it dies
    target = Math.max(target, sp.str * (1 - age / 0.9));         // the strike itself
  }
  sp.alpha += (target - sp.alpha) * clamp(dt * (sp.current ? 5 : 1.3));
  sp.rot += sp.dir * dt * (0.12 + (sp.current ? 1.1 * S.smooth : 0.05)) * (REDUCED ? 0.3 : 1);
  if (!sp.current && sp.alpha < 0.01) return false;
  if (sp.alpha < 0.004) return true;

  const grow = 1 - (1 - clamp(age / 0.9)) ** 3;
  const rMax = R * (0.5 + 0.45 * sp.str) * grow * (1 + 0.12 * S.smooth * sp.current);
  const arms = sp.tones.length;
  const dots = REDUCED ? 22 : 44;
  const flow = REDUCED ? 0 : age * (0.08 + 0.1 * sp.str);
  for (let a = 0; a < arms; a++) {
    const base = sp.rot + (a / arms) * TAU;
    const hue = sp.hues[a];
    // the arm itself
    g.strokeStyle = `hsla(${hue} 80% 60% / ${sp.alpha * 0.28})`;
    g.lineWidth = 1;
    g.beginPath();
    for (let k = 0; k <= 60; k++) {
      const s = k / 60;
      const th = base + sp.dir * s * sp.turns * TAU;
      const r = rMax * s ** 0.85;
      const x = CX + Math.cos(th) * r, y = CY + Math.sin(th) * r;
      k ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    // beads streaming outward along it
    for (let j = 0; j < dots; j++) {
      const s = (j / dots + flow) % 1;
      const th = base + sp.dir * s * sp.turns * TAU;
      const r = rMax * s ** 0.85;
      const size = (0.6 + 2.8 * s) * (0.5 + 0.9 * sp.alpha) * (0.7 + 0.6 * sp.str);
      g.fillStyle = `hsla(${hue} 90% ${62 + 20 * s}% / ${sp.alpha * Math.sin(Math.PI * s)})`;
      g.beginPath();
      g.arc(CX + Math.cos(th) * r, CY + Math.sin(th) * r, size, 0, TAU);
      g.fill();
    }
  }
  return true;
}

function drawSparks(t, dt) {
  const drag = 0.94 ** (dt * 60);
  g.lineCap = 'round';
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    const p = (t - s.born) / s.life;
    if (p >= 1) { sparks.splice(i, 1); continue; }
    const px = s.x, py = s.y;
    s.x += s.vx * dt; s.y += s.vy * dt;
    s.vx *= drag; s.vy *= drag;
    g.strokeStyle = `hsla(${s.hue} 95% 70% / ${(1 - p) ** 1.5})`;
    g.lineWidth = s.size;
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(s.x, s.y);
    g.stroke();
  }
}

function glowDot(x, y, r, hue, alpha) {
  const grd = g.createRadialGradient(x, y, 0, x, y, r);
  grd.addColorStop(0, `hsla(${hue} 95% 75% / ${alpha})`);
  grd.addColorStop(0.35, `hsla(${hue} 90% 60% / ${alpha * 0.35})`);
  grd.addColorStop(1, `hsla(${hue} 90% 50% / 0)`);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
}

function drawNotes(t, dt) {
  for (let i = blooms.length - 1; i >= 0; i--) {
    const b = blooms[i];
    const p = (t - b.born) / 1.4;
    if (p >= 1) { blooms.splice(i, 1); continue; }
    glowDot(b.x, b.y, (24 + 90 * b.str) * (0.4 + 0.6 * Math.sqrt(p)), b.hue, (1 - p) ** 2 * (0.4 + 0.6 * b.str));
  }
  for (let i = orbiters.length - 1; i >= 0; i--) {
    const o = orbiters[i];
    const p = (t - o.born) / o.life;
    if (p >= 1) { orbiters.splice(i, 1); continue; }
    o.ang += o.speed * dt * (1 + 1.5 * S.smooth) * (REDUCED ? 0.4 : 1);
    o.rad += (R * 0.9 - o.rad) * dt * 0.05;
    const x = CX + Math.cos(o.ang) * o.rad, y = CY + Math.sin(o.ang) * o.rad;
    const fade = Math.sin(Math.PI * Math.min(1, p * 6)) * (p > 1 / 6 ? 1 - p : 1);
    const a = Math.max(0, fade) * (0.5 + 0.5 * o.str) * (0.6 + 0.4 * S.smooth);
    glowDot(x, y, 10 + 14 * o.str, o.hue, a * 0.6);
    g.fillStyle = `hsla(${o.hue} 100% 85% / ${a})`;
    g.beginPath();
    g.arc(x, y, 1.6 + 1.8 * o.str, 0, TAU);
    g.fill();
  }
}

function drawWheel(t) {
  const wr = R * 1.02;
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  g.font = '11px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let pc = 0; pc < 12; pc++) {
    const a = angleOf(pc);
    const v = chromaVis[pc];
    const x = CX + Math.cos(a) * wr, y = CY + Math.sin(a) * wr;
    const hue = hueOf(pc);
    const breathe = 0.5 + 0.5 * Math.sin(t * 0.6 + pc);
    if (v > 0.02) glowDot(x, y, 8 + 46 * v, hue, 0.15 + 0.6 * v);
    g.fillStyle = `hsla(${hue} 80% 70% / ${0.18 + 0.1 * breathe + 0.7 * v})`;
    g.beginPath();
    g.arc(x, y, 1.6 + 3 * v, 0, TAU);
    g.fill();
    if (S.labels) {
      g.fillStyle = `hsla(${hue} 60% 80% / ${0.22 + 0.6 * v})`;
      g.fillText(NAMES[pc], CX + Math.cos(a) * (wr + 18), CY + Math.sin(a) * (wr + 18));
    }
  }
}

function ambient(t) {
  // Before any sound source is on, let the field breathe so the page isn't empty.
  if (active() || t < S.nextAmbient) return;
  S.nextAmbient = t + (REDUCED ? 5 : 2.4);
  const pc = Math.floor(rand(0, 12));
  addRipple(CX, CY, [hueOf(pc), hueOf((pc + 4) % 12), hueOf((pc + 7) % 12)], rand(0.15, 0.35), 3, t);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const t = now / 1000;

  listen(t);
  ambient(t);

  // fade the previous frame: this leaves trails behind everything that moves
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = `rgba(5, 6, 12, ${1 - (1 - (REDUCED ? 0.3 : 0.17)) ** (dt * 60)})`;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';

  S.flash *= 0.9 ** (dt * 60);
  const glow = Math.min(1, S.smooth * 0.8 + S.flash * 0.5);
  if (glow > 0.01) glowDot(CX, CY, R * (0.25 + 0.9 * glow), S.hue, 0.22 * glow);

  drawWheel(t);
  for (let i = spirals.length - 1; i >= 0; i--) if (!drawSpiral(spirals[i], t, dt)) spirals.splice(i, 1);
  for (let i = ripples.length - 1; i >= 0; i--) if (!drawRipple(ripples[i], t)) ripples.splice(i, 1);
  drawNotes(t, dt);
  drawSparks(t, dt);

  requestAnimationFrame(frame);
}

/* ---------- controls ---------- */

let idleTimer = 0;
function poke() {
  $('controls').classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (active() && !$('controls').matches(':focus-within, :hover')) $('controls').classList.add('idle');
  }, 3500);
}

function setLabels(on) {
  S.labels = on;
  $('labels').setAttribute('aria-pressed', String(on));
  document.querySelector('.readout').classList.toggle('off', !on);
  try { localStorage.setItem(NAMES_KEY, on ? '1' : '0'); } catch (e) { /* private mode */ }
}

function toggleFullscreen() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else {
    const el = d.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) req.call(el);
  }
}

function init() {
  resize();
  addEventListener('resize', resize);

  try {
    const sens = localStorage.getItem(SENS_KEY);
    if (sens !== null) $('sens').value = sens;
    setLabels(localStorage.getItem(NAMES_KEY) !== '0');
  } catch (e) { setLabels(true); }

  $('introListen').addEventListener('click', startMic);
  $('introDemo').addEventListener('click', startDemo);
  $('listen').addEventListener('click', () => (mic ? stopMic() : startMic()));
  $('demo').addEventListener('click', () => (demo && demo.running() ? stopDemo() : startDemo()));
  $('labels').addEventListener('click', () => setLabels(!S.labels));
  $('full').addEventListener('click', toggleFullscreen);
  $('sens').addEventListener('input', (e) => {
    if (analyzer) analyzer.setSensitivity(+e.target.value);
    try { localStorage.setItem(SENS_KEY, e.target.value); } catch (err) { /* private mode */ }
  });
  if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) $('full').hidden = true;

  addEventListener('pointermove', poke);
  addEventListener('pointerdown', poke);
  addEventListener('keydown', (e) => {
    poke();
    if (e.target.closest('input') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'l' || e.key === 'L') setLabels(!S.labels);
    if (e.key === 'f' || e.key === 'F') toggleFullscreen();
  });

  requestAnimationFrame(frame);
}

init();
