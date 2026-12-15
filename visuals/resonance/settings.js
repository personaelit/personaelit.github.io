/**
 * Resonance: visual settings, presets and the settings panel.
 *
 * A preset is just a bundle of the other settings. Palette, kaleidoscope and
 * trails can be changed by hand afterwards; painting mode stands apart from
 * the presets.
 */

const STORE_KEY = 'resonance-settings';

/** Palettes map a circle-of-fifths position (0–11) to a hue, plus a saturation scale. */
export const PALETTES = {
  fifths: { label: 'Circle of fifths', hue: (f) => (f * 30 + 350) % 360, sat: 1 },
  ember: { label: 'Ember', hue: (f) => (350 + f * 5.5) % 360, sat: 1 },
  nebula: { label: 'Nebula', hue: (f) => 190 + f * 11, sat: 0.9 },
  lagoon: { label: 'Lagoon', hue: (f) => 140 + f * 7, sat: 0.8 },
  moonlight: { label: 'Moonlight', hue: () => 215, sat: 0.12 },
};

/**
 * spin: how fast spirals and comets turn · glow: halo strength
 * drift: sparks rise (−) or fall (+) · swirl: sparks curl around the centre
 * linger: spark lifetime scale
 */
export const PRESETS = {
  classic: { label: 'Classic', palette: 'fifths', symmetry: 1, trail: 0.5, spin: 1, glow: 1, drift: 0, swirl: 0, linger: 1 },
  campfire: { label: 'Campfire', palette: 'ember', symmetry: 1, trail: 0.78, spin: 0.6, glow: 1.3, drift: -260, swirl: 0, linger: 2.2 },
  galaxy: { label: 'Galaxy', palette: 'nebula', symmetry: 1, trail: 0.86, spin: 1.8, glow: 0.8, drift: 0, swirl: 1.6, linger: 2.5 },
  kaleidoscope: { label: 'Kaleidoscope', palette: 'fifths', symmetry: 6, trail: 0.55, spin: 1, glow: 0.6, drift: 0, swirl: 0, linger: 1 },
  minimal: { label: 'Minimal', palette: 'moonlight', symmetry: 1, trail: 0.15, spin: 0.7, glow: 0, drift: 0, swirl: 0, linger: 0.7 },
};
const PRESET_FIELDS = ['palette', 'symmetry', 'trail', 'spin', 'glow', 'drift', 'swirl', 'linger'];

/** The live settings, read by the renderer every frame. */
export const P = { paint: false };
PRESET_FIELDS.forEach((f) => { P[f] = PRESETS.classic[f]; });

/**
 * Fraction of the old frame to fade away each 60th of a second.
 * @returns {number}
 */
export const fadeAmount = () => (P.paint ? 0 : 0.32 - 0.29 * P.trail);

/**
 * Wire the panel.
 * @param {{ onClear: () => void, onSave: () => void, onPaint: (on: boolean) => void }} hooks
 */
export function initSettings(hooks) {
  const $ = (id) => document.getElementById(id);
  const panel = $('panel');
  const toggle = $('settings');

  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    for (const f of [...PRESET_FIELDS, 'paint']) if (f in saved) P[f] = saved[f];
  } catch (e) { /* defaults */ }
  if (!PALETTES[P.palette]) P.palette = 'fifths';

  $('palette').innerHTML = Object.entries(PALETTES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  $('presets').innerHTML = Object.entries(PRESETS)
    .map(([k, v]) => `<button type="button" class="chip" data-preset="${k}" aria-pressed="false">${v.label}</button>`).join('');

  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(P)); } catch (e) { /* private mode */ } };

  function sync() {
    $('palette').value = P.palette;
    $('symmetry').value = String(P.symmetry);
    $('trail').value = String(P.trail);
    $('paint').checked = P.paint;
    $('trail').disabled = P.paint;
    for (const b of $('presets').children) {
      const pr = PRESETS[b.dataset.preset];
      b.setAttribute('aria-pressed', String(PRESET_FIELDS.every((f) => pr[f] === P[f])));
    }
    $('paintBadge').hidden = !P.paint;
  }

  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    const pr = PRESETS[b.dataset.preset];
    PRESET_FIELDS.forEach((f) => { P[f] = pr[f]; });
    save(); sync();
  });
  $('palette').addEventListener('change', (e) => { P.palette = e.target.value; save(); sync(); });
  $('symmetry').addEventListener('change', (e) => { P.symmetry = +e.target.value; save(); sync(); });
  $('trail').addEventListener('input', (e) => { P.trail = +e.target.value; save(); sync(); });
  $('paint').addEventListener('change', (e) => setPaint(e.target.checked));
  $('clear').addEventListener('click', hooks.onClear);
  $('save').addEventListener('click', hooks.onSave);

  function setPaint(on) {
    P.paint = on;
    save(); sync();
    hooks.onPaint(on);
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { setOpen(false); toggle.focus(); } });
  addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });

  sync();
  return {
    isOpen: () => !panel.hidden,
    togglePaint: () => setPaint(!P.paint),
  };
}
