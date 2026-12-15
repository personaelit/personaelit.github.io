/**
 * Resonance: audio analysis for guitar.
 * Pure functions over Float32Array sample buffers, so the same code runs on
 * live mic input, the built-in demo guitar, or offline in tests.
 *
 * - process(): per-frame loudness, spectral-flux onset (strum/pluck) detection
 *   and a 12-bin chroma (how much of each pitch class is sounding).
 * - classify(): after an onset, decides chord / single note / plain sound.
 */

export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** Chord qualities, as semitone intervals above the root. `cost` biases toward simpler chords. */
export const QUALITIES = [
  { q: '', iv: [0, 4, 7], cost: 0 },
  { q: 'm', iv: [0, 3, 7], cost: 0 },
  { q: '7', iv: [0, 4, 7, 10], cost: 0.05 },
  { q: 'maj7', iv: [0, 4, 7, 11], cost: 0.06 },
  { q: 'm7', iv: [0, 3, 7, 10], cost: 0.05 },
  { q: 'sus2', iv: [0, 2, 7], cost: 0.05 },
  { q: 'sus4', iv: [0, 5, 7], cost: 0.03 },
  { q: 'dim', iv: [0, 3, 6], cost: 0.04 },
  { q: 'aug', iv: [0, 4, 8], cost: 0.05 },
  { q: '5', iv: [0, 7], cost: 0.06 },
];

const FFT_SIZE = 8192;   // chroma / peaks: ~5.9 Hz bins at 48 kHz
const ONSET_SIZE = 1024; // onset flux: short window for sharp timing
const PITCH_SIZE = 2048; // pitch: ~43 ms

/**
 * In-place radix-2 FFT factory.
 * @param {number} n power of two
 * @returns {(re: Float32Array, im: Float32Array) => void}
 */
export function makeFFT(n) {
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = re[l] * cos[k] + im[l] * sin[k];
          const tim = im[l] * cos[k] - re[l] * sin[k];
          re[l] = re[j] - tre; im[l] = im[j] - tim;
          re[j] += tre; im[j] += tim;
        }
      }
    }
  };
}

function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/** @param {number} f Hz @returns {number} fractional MIDI note */
export const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);

/**
 * Best-matching chord for a chroma vector.
 * @param {Float32Array|number[]} chroma 12 values, max-normalised
 * @returns {{root:number, quality:string, tones:number[], score:number, name:string}}
 */
export function matchChord(chroma) {
  let norm = 0;
  for (let i = 0; i < 12; i++) norm += chroma[i] * chroma[i];
  norm = Math.sqrt(norm) || 1;
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const { q, iv, cost } of QUALITIES) {
      let dot = 0, tn = 0;
      iv.forEach((i, k) => {
        const w = k === 0 ? 1 : 0.85;
        dot += chroma[(root + i) % 12] * w;
        tn += w * w;
      });
      const score = dot / (norm * Math.sqrt(tn)) - cost;
      if (!best || score > best.score) best = { root, quality: q, iv, score };
    }
  }
  const tones = best.iv.map((i) => (best.root + i) % 12);
  return { root: best.root, quality: best.quality, tones, score: best.score, name: NOTE_NAMES[best.root] + best.quality };
}

/**
 * McLeod normalised square difference pitch estimate.
 * @param {Float32Array} x samples (uses the last PITCH_SIZE)
 * @param {number} sr sample rate
 * @returns {{freq:number, clarity:number}}
 */
export function detectPitch(x, sr) {
  const W = Math.min(PITCH_SIZE, x.length);
  const s = x.subarray(x.length - W);
  const tauMin = Math.floor(sr / 1100);
  const tauMax = Math.min(W >> 1, Math.ceil(sr / 65));
  const n = new Float32Array(tauMax + 2);
  let m = 0;
  for (let i = 0; i < W; i++) m += 2 * s[i] * s[i];
  for (let tau = 0; tau <= tauMax + 1; tau++) {
    if (tau >= tauMin) {
      let acf = 0;
      for (let i = 0, e = W - tau; i < e; i++) acf += s[i] * s[i + tau];
      n[tau] = m > 0 ? (2 * acf) / m : 0;
    }
    m -= s[W - 1 - tau] * s[W - 1 - tau] + s[tau] * s[tau];
  }
  let tau = tauMin;
  while (tau <= tauMax && n[tau] > 0) tau++; // skip the zero-lag lobe
  const maxima = [];
  while (tau <= tauMax) {
    if (n[tau] > 0) {
      let bt = tau;
      while (tau <= tauMax && n[tau] > 0) { if (n[tau] > n[bt]) bt = tau; tau++; }
      maxima.push(bt);
    } else tau++;
  }
  if (!maxima.length) return { freq: 0, clarity: 0 };
  let top = 0;
  for (const t of maxima) top = Math.max(top, n[t]);
  const t = maxima.find((k) => n[k] >= 0.9 * top);
  const a = n[t - 1], b = n[t], c = n[t + 1];
  const d = a - 2 * b + c;
  const p = d ? (0.5 * (a - c)) / d : 0;
  return { freq: sr / (t + p), clarity: b };
}

/**
 * @param {number} sampleRate
 * @returns analyzer with process(), classify(), setSensitivity(), sizes
 */
export function createAnalyzer(sampleRate) {
  const sr = sampleRate;
  const fftN = makeFFT(FFT_SIZE), fftM = makeFFT(ONSET_SIZE);
  const winN = hann(FFT_SIZE), winM = hann(ONSET_SIZE);
  const reN = new Float32Array(FFT_SIZE), imN = new Float32Array(FFT_SIZE), magN = new Float32Array(FFT_SIZE / 2);
  const before = new Float32Array(FFT_SIZE / 2); // spectrum just before the last onset
  let haveBefore = false;
  const reM = new Float32Array(ONSET_SIZE), imM = new Float32Array(ONSET_SIZE);
  const fluxBins = Math.min(ONSET_SIZE / 2, Math.floor((8000 * ONSET_SIZE) / sr));
  const prevLog = new Float32Array(ONSET_SIZE / 2);
  const chroma = new Float32Array(12);
  const fluxHist = [];
  let gateDb = -52;
  let k = 1.8;
  let lastOnset = -1;
  let lastFlux = 0;
  let frame = 0;

  function spectrum(buf) {
    const off = buf.length - FFT_SIZE;
    for (let i = 0; i < FFT_SIZE; i++) { reN[i] = buf[off + i] * winN[i]; imN[i] = 0; }
    fftN(reN, imN);
    for (let i = 0; i < FFT_SIZE / 2; i++) magN[i] = Math.hypot(reN[i], imN[i]);
  }

  /** Spectral peaks between fmin and fmax, frequency refined by parabolic interpolation. */
  function peaks(fmin, fmax) {
    const k0 = Math.max(2, Math.floor((fmin * FFT_SIZE) / sr));
    const k1 = Math.min(FFT_SIZE / 2 - 2, Math.ceil((fmax * FFT_SIZE) / sr));
    let top = 0;
    for (let i = k0; i <= k1; i++) top = Math.max(top, magN[i]);
    const floor = top * 0.04;
    const out = [];
    if (top <= 0) return out;
    for (let i = k0; i <= k1; i++) {
      const v = magN[i];
      if (v > floor && v > magN[i - 1] && v >= magN[i + 1]) {
        const a = Math.log(magN[i - 1] + 1e-12), b = Math.log(v), c = Math.log(magN[i + 1] + 1e-12);
        const d = a - 2 * b + c;
        const p = d ? (0.5 * (a - c)) / d : 0;
        out.push({ f: ((i + p) * sr) / FFT_SIZE, m: Math.exp(b - 0.25 * (a - c) * p) });
      }
    }
    return out;
  }

  function chromaFrom(pk, into) {
    into.fill(0);
    for (const { f, m } of pk) {
      const midi = freqToMidi(f);
      const r = Math.round(midi);
      const dev = Math.abs(midi - r);
      if (dev > 0.4) continue;
      const tilt = f < 500 ? 1 : 500 / f; // upper partials are mostly harmonics
      into[((r % 12) + 12) % 12] += Math.sqrt(m) * (1 - dev * 1.5) * tilt;
    }
    let mx = 0;
    for (let i = 0; i < 12; i++) mx = Math.max(mx, into[i]);
    if (mx > 0) for (let i = 0; i < 12; i++) into[i] /= mx;
    return into;
  }

  return {
    size: FFT_SIZE,
    chroma,

    /** @param {number} s 0 (deaf) … 1 (very sensitive) */
    setSensitivity(s) {
      gateDb = -38 - 26 * s;   // −38 … −64 dBFS
      k = 2.6 - 1.3 * s;       // flux threshold multiplier
    },

    /**
     * Analyse the newest audio. Call once per animation frame.
     * @param {Float32Array} buf latest samples, length >= FFT_SIZE
     * @param {number} t time in seconds
     */
    process(buf, t) {
      const off = buf.length - ONSET_SIZE;
      let sum = 0;
      for (let i = 0; i < ONSET_SIZE; i++) {
        const v = buf[off + i];
        sum += v * v;
        reM[i] = v * winM[i]; imM[i] = 0;
      }
      const db = 10 * Math.log10(sum / ONSET_SIZE + 1e-12);
      fftM(reM, imM);
      let flux = 0;
      for (let i = 2; i < fluxBins; i++) {
        const L = Math.log1p(40 * Math.hypot(reM[i], imM[i]));
        const d = L - prevLog[i];
        if (d > 0) flux += d;
        prevLog[i] = L;
      }
      fluxHist.push(flux);
      if (fluxHist.length > 45) fluxHist.shift();
      let mean = 0;
      for (const f of fluxHist) mean += f;
      mean /= fluxHist.length;
      const thr = mean * k + 4;

      let onset = null;
      if (flux > thr && flux > lastFlux && db > gateDb && t - lastOnset > 0.11) {
        lastOnset = t;
        spectrum(buf); // still mostly pre-attack: whatever was already ringing
        before.set(magN);
        haveBefore = true;
        // How hard it was played: mostly loudness, partly how sudden the attack was.
        const loud = Math.min(1, Math.max(0, (db - gateDb) / 34));
        const sudden = Math.min(1, Math.max(0, Math.log2(flux / thr) / 4));
        onset = { strength: 0.12 + 0.88 * (0.65 * loud + 0.35 * sudden) };
      }
      lastFlux = flux;

      if ((frame++ & 1) === 0) { // chroma at half rate is plenty
        spectrum(buf);
        chromaFrom(peaks(70, 1300), chroma);
      }
      return { db, flux, thr, onset, level: Math.min(1, Math.max(0, (db - gateDb) / 32)), audible: db > gateDb };
    },

    /**
     * Decide what was just played.
     * @param {Float32Array} buf latest samples
     * @returns {{kind:'chord'|'note'|'sound', root:number, tones:number[], name:string, quality?:string, midi?:number, score?:number, clarity:number}}
     */
    classify(buf) {
      spectrum(buf);
      if (haveBefore) {
        // Keep only what the new strum added, so a note still ringing from before doesn't colour the chord.
        // Re-strumming the same chord cancels itself out, though: then keep the whole spectrum.
        const k0 = Math.floor((60 * FFT_SIZE) / sr), k1 = Math.ceil((1600 * FFT_SIZE) / sr);
        let full = 0, rest = 0;
        for (let i = k0; i <= k1; i++) {
          const d = Math.max(0, magN[i] - 0.95 * before[i]);
          full += magN[i] * magN[i];
          rest += d * d;
        }
        if (rest > 0.3 * full) for (let i = 0; i < magN.length; i++) magN[i] = Math.max(0, magN[i] - 0.95 * before[i]);
        haveBefore = false;
      }
      const pk = peaks(60, 1600);
      const ch = chromaFrom(pk.filter((p) => p.f <= 1300), new Float32Array(12));
      const pitch = detectPitch(buf, sr);

      let explained = 0;
      if (pitch.freq > 0 && pk.length) {
        // Octave check: NSDF can lock onto a subharmonic; climb until the fundamental has a real peak.
        const topM = Math.max(...pk.map((p) => p.m));
        const near = (f) => pk.some((p) => Math.abs(p.f / f - 1) < 0.03 && p.m > 0.08 * topM);
        while (!near(pitch.freq) && near(pitch.freq * 2) && pitch.freq < 700) pitch.freq *= 2;
        let all = 0, harm = 0;
        for (const { f, m } of pk) {
          const e = m * m;
          all += e;
          const r = f / pitch.freq;
          const h = Math.round(r);
          if (h >= 1 && h <= 16 && Math.abs(r - h) < 0.03 * h) harm += e;
        }
        explained = all ? harm / all : 0;
      }
      const strong = [];
      for (let i = 0; i < 12; i++) if (ch[i] >= 0.35) strong.push(i);
      const chord = matchChord(ch);

      const asNote = () => {
        const midi = Math.round(freqToMidi(pitch.freq));
        const pc = ((midi % 12) + 12) % 12;
        return { kind: 'note', root: pc, tones: [pc], midi, name: NOTE_NAMES[pc] + (Math.floor(midi / 12) - 1), clarity: pitch.clarity, explained };
      };

      if (pitch.clarity > 0.88 || (pitch.clarity > 0.84 && explained > 0.75)) return asNote();
      if (chord.score >= 0.74 && strong.length >= 3) return { kind: 'chord', ...chord, clarity: pitch.clarity, explained };
      if (pitch.clarity > 0.72 && pitch.freq > 0) return asNote();
      let top = 0;
      for (let i = 1; i < 12; i++) if (ch[i] > ch[top]) top = i;
      return { kind: 'sound', root: top, tones: strong.length ? strong : [top], name: '', clarity: pitch.clarity, explained };
    },
  };
}
