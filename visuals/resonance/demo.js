/**
 * Resonance: a little plucked-string guitar (Karplus–Strong) that plays a
 * looping song of strums, arpeggios and single-note lines, with loud and soft
 * passages, so the visual can be enjoyed without a microphone.
 */

const TUNING = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4 (MIDI)
const SHAPES = {
  G: [3, 2, 0, 0, 0, 3],
  Em: [0, 2, 2, 0, 0, 0],
  C: [-1, 3, 2, 0, 1, 0],
  D: [-1, -1, 0, 2, 3, 2],
  Am: [-1, 0, 2, 2, 1, 0],
  Fmaj7: [-1, -1, 3, 2, 1, 0],
  E: [0, 2, 2, 1, 0, 0],
  Dm: [-1, -1, 0, 2, 3, 1],
  A7: [-1, 0, 2, 0, 2, 0],
};
const BPM = 92;
const SPB = 60 / BPM;

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Strumming pattern for one bar: [beat, direction, accent]. */
const PATTERN = [[0, 'down', 1], [1, 'down', 0.7], [1.5, 'up', 0.5], [2.5, 'up', 0.55], [3, 'down', 0.8], [3.5, 'up', 0.5]];

function buildSong() {
  const ev = [];
  let bar = 0;
  const strumBars = (chords, gain) => {
    for (const c of chords) {
      for (const [b, dir, acc] of PATTERN) ev.push({ beat: bar * 4 + b, kind: 'strum', chord: c, dir, amp: acc * gain });
      bar++;
    }
  };
  const lone = (chords, gain) => { // one big strum per bar, left to ring
    for (const c of chords) { ev.push({ beat: bar * 4, kind: 'strum', chord: c, dir: 'down', amp: gain }); bar++; }
  };
  const line = (notes, step, gain) => { // single notes
    notes.forEach((m, i) => ev.push({ beat: bar * 4 + i * step, kind: 'note', midi: m, amp: gain * (i % 2 ? 0.75 : 1) }));
    bar += Math.ceil((notes.length * step) / 4);
  };
  const arp = (chord, gain) => { // pick the strings one at a time
    const strings = SHAPES[chord].map((f, s) => (f < 0 ? -1 : s)).filter((s) => s >= 0);
    const order = [...strings, ...strings.slice(1, -1).reverse()];
    order.slice(0, 8).forEach((s, i) => ev.push({ beat: bar * 4 + i * 0.5, kind: 'note', midi: TUNING[s] + SHAPES[chord][s], amp: gain, ring: true }));
    bar++;
  };

  strumBars(['G', 'Em', 'C', 'D'], 0.6);
  line([69, 72, 74, 76, 79, 76, 74, 72], 0.5, 0.7);
  arp('Am', 0.55); arp('Fmaj7', 0.55); arp('C', 0.55); arp('E', 0.6);
  lone(['Am', 'Dm', 'E', 'Am'], 0.95);
  line([64, 67, 69, 71, 74, 71, 69, 67, 64], 0.5, 0.75);
  strumBars(['C', 'G', 'Am', 'Fmaj7'], 0.4);
  strumBars(['C', 'G', 'D', 'A7'], 0.9);
  lone(['G'], 1);
  bar++; // a breath of silence before the loop
  return { events: ev.sort((a, b) => a.beat - b.beat), beats: bar * 4 };
}

/**
 * Render one plucked string into `out`.
 * @param {Float32Array} out
 * @param {number} sr sample rate
 * @param {number} start sample offset
 * @param {number} f frequency
 * @param {number} amp
 * @param {number} bright 0…1 (harder picks are brighter)
 */
function pluck(out, sr, start, f, amp, bright) {
  const P = Math.max(2, Math.round(sr / f));
  const line = new Float32Array(P);
  let prev = 0;
  for (let i = 0; i < P; i++) {
    const r = Math.random() * 2 - 1;
    line[i] = bright * r + (1 - bright) * prev;
    prev = line[i];
  }
  const decay = 0.9965 + Math.min(0.0025, 40 / f / 1000);
  let idx = 0;
  for (let n = start; n < out.length; n++) {
    const v = line[idx];
    const nx = line[idx + 1 === P ? 0 : idx + 1];
    line[idx] = decay * 0.5 * (v + nx);
    out[n] += v * amp;
    idx = idx + 1 === P ? 0 : idx + 1;
  }
}

/**
 * @param {AudioContext} ctx
 * @param {AudioNode[]} outputs nodes to feed (speakers, analyser)
 * @returns {{start: () => void, stop: () => void, running: () => boolean}}
 */
export function createDemo(ctx, outputs) {
  const { events, beats } = buildSong();
  const sr = ctx.sampleRate;
  let timer = null;
  let step = 0;
  let loopStart = 0;
  let voice = null; // the sounding chord/note: re-striking mutes it, as on a real guitar
  const voices = new Set();

  function play(ev, when) {
    const secs = ev.kind === 'strum' ? 3 : 2.2;
    const out = new Float32Array(Math.ceil(sr * secs));
    const bright = 0.35 + 0.5 * ev.amp;
    if (ev.kind === 'strum') {
      const shape = SHAPES[ev.chord];
      let strings = shape.map((f, s) => s).filter((s) => shape[s] >= 0);
      if (ev.dir === 'up') strings = strings.slice(-4).reverse();
      const gap = ev.dir === 'up' ? 0.009 : 0.013;
      strings.forEach((s, i) => pluck(out, sr, Math.floor(sr * gap * i), hz(TUNING[s] + shape[s]), 0.085 * ev.amp, bright));
    } else {
      pluck(out, sr, 0, hz(ev.midi), 0.16 * ev.amp, bright);
    }
    const buffer = ctx.createBuffer(1, out.length, sr);
    buffer.copyToChannel(out, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    src.connect(gain);
    outputs.forEach((o) => gain.connect(o));
    if (voice && !ev.ring) voice.gain.gain.setTargetAtTime(0, when, 0.025);
    src.start(when);
    const v = { src, gain };
    voices.add(v);
    src.onended = () => { gain.disconnect(); voices.delete(v); };
    voice = v;
  }

  function schedule() {
    if (document.hidden) return;
    const now = ctx.currentTime;
    for (;;) {
      const ev = events[step % events.length];
      const loop = Math.floor(step / events.length);
      const when = loopStart + (loop * beats + ev.beat) * SPB;
      if (when > now + 0.25) break;
      if (when >= now - 0.05) play(ev, Math.max(when, now));
      else if (when < now - 1) { loopStart = now + 0.1 - (loop * beats + ev.beat) * SPB; continue; } // came back from a hidden tab
      step++;
    }
  }

  return {
    start() {
      if (timer) return;
      step = 0;
      loopStart = ctx.currentTime + 0.2;
      schedule();
      timer = setInterval(schedule, 60);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      voices.forEach(({ src, gain }) => {
        gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        try { src.stop(ctx.currentTime + 0.3); } catch (e) { /* already stopped */ }
      });
      voice = null;
    },
    running: () => !!timer,
  };
}
