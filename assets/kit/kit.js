/**
 * Personaelit kit: panel behavior and back link for games and visuals.
 * Load with <script type="module" src="/assets/kit/kit.js"></script>.
 * See kit.css for the markup. Page scripts can toggle the panel by
 * clicking the element with [data-pk-toggle].
 */

const BACK_URL = '/#/digital-craft';
/** Must match the two "starts closed" media queries in kit.css. */
const COMPACT = matchMedia('(max-width: 600px), (min-width: 601px) and (max-height: 500px)');

const ICON_BACK = icon('M15 5l-7 7 7 7');
const ICON_CHEVRON = icon('M5 15l7-7 7 7');

/**
 * Build a small line icon.
 * @param {string} path - SVG path data on a 24 by 24 grid
 * @returns {string} - SVG markup
 */
function icon(path) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

/**
 * Create the link back to the site.
 * @returns {HTMLAnchorElement}
 */
function createBackLink() {
  const link = document.createElement('a');
  link.className = 'pk-btn pk-back';
  link.href = BACK_URL;
  link.innerHTML = ICON_BACK;
  link.title = 'Back to Digital Craft';
  link.setAttribute('aria-label', link.title);
  return link;
}

/**
 * Whether a panel's body is showing, by user choice or by screen size.
 * @param {HTMLElement} panel
 * @returns {boolean}
 */
function isOpen(panel) {
  return panel.dataset.open ? panel.dataset.open === 'true' : !COMPACT.matches;
}

/**
 * Wire one panel: back link, show/hide button, Escape to close.
 * @param {HTMLElement} panel
 * @param {number} index
 */
function initPanel(panel, index) {
  const head = panel.querySelector('.pk-head');
  const body = panel.querySelector('.pk-body');
  if (!head) return;

  if (!document.querySelector('.pk-back')) head.prepend(createBackLink());
  if (!body) return;

  body.id ||= `pk-body-${index}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'pk-toggle';
  button.dataset.pkToggle = '';
  button.innerHTML = ICON_CHEVRON;
  button.setAttribute('aria-controls', body.id);
  head.append(button);

  const sync = () => {
    const open = isOpen(panel);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Hide controls' : 'Show controls');
    button.title = button.getAttribute('aria-label');
  };
  const setOpen = (open) => {
    panel.dataset.open = String(open);
    sync();
  };

  button.addEventListener('click', () => setOpen(!isOpen(panel)));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen(panel)) return;
    if (body.contains(document.activeElement)) button.focus();
    setOpen(false);
  });
  COMPACT.addEventListener('change', sync);
  sync();
}

document.querySelectorAll('.pk-panel').forEach(initPanel);

if (!document.querySelector('.pk-back')) {
  const link = createBackLink();
  link.classList.add('pk-back-floating');
  document.body.append(link);
}
