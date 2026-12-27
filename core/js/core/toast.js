/**
 * Atmos's toasts: a card at the bottom of the screen for a moment, saying
 * what just happened, with a picture and buttons if it has them. Away from
 * the right. It goes by itself, or with ×;
 * hovering keeps it. Esc stays the page's.
 *
 *   showToast({ title, detail, from, image, open, press, actions: [{ label, run }], error, ms, stays, gone })
 *
 * `open`: what clicking its picture does. The picture is then the whole card, `title` a small label in its corner,
 * and no ×: swiped to the right, it goes.
 *
 * `from`: whose it is, small, across from the title (the extension's name).
 *
 * `press`: what clicking the card itself does, in place of unfolding its text (an extension's notification).
 *
 * `gone`: called once it's off the page, however it went.
 *
 * `stays`: until it's closed, standing on the taskbar in the corner, its whole text shown.
 */
import { escapeHtml } from './escape-html.js';

const SHOW_MS = 7000;
const SWIPE_PX = 70;   // let go past this, it goes; short of it, back it slides
let current = null; // { element, timer }

/** Pulled to the right with the mouse or a finger, `element` follows and goes; the click after a pull isn't one. */
function swipeAway(element, { held, letGo, gone }) {
  let from = null, moved = 0, pulled = false;
  const end = event => {
    if (from === null) return;
    from = null;
    element.classList.remove('is-pulled');
    if (event.type === 'pointerup' && moved > SWIPE_PX) { element.style.transform = 'translateX(calc(100% + 40px))'; gone(); return; }
    element.style.transform = '';
    letGo();
  };
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    from = event.clientX; moved = 0; pulled = false;
    held();
  });
  element.addEventListener('pointermove', event => {
    if (from === null) return;
    moved = event.clientX - from;
    if (!pulled && Math.abs(moved) < 5) return;
    if (!pulled) { pulled = true; element.setPointerCapture(event.pointerId); element.classList.add('is-pulled'); }
    element.style.transform = `translateX(${Math.max(0, moved)}px)`;
  });
  element.addEventListener('pointerup', end);
  element.addEventListener('pointercancel', end);
  element.addEventListener('dragstart', event => event.preventDefault());
  element.addEventListener('click', event => { if (pulled) { pulled = false; event.preventDefault(); event.stopImmediatePropagation(); } }, true);
}

function dismiss(toast = current) {
  if (!toast) return;
  clearTimeout(toast.timer);
  toast.element.classList.remove('is-showing');
  setTimeout(() => { toast.element.remove(); toast.gone?.(); }, 250);
  if (current === toast) current = null;
}

export function showToast({ title, detail = '', from = '', image = null, open = null, press = null, actions = [], error = false, ms = SHOW_MS, stays = false, gone = null } = {}) {
  dismiss();
  const element = document.createElement('div');
  element.className = `atmos-toast${error ? ' is-error' : ''}${stays ? ' is-staying is-expanded' : ''}${image && open ? ' is-picture' : ''}`;
  element.setAttribute('role', error ? 'alert' : 'status');
  element.dataset.side = 'right';
  element.innerHTML = `
    ${!image ? '' : open ? '<button type="button" class="atmos-toast-open" aria-label="Open the picture"><img class="atmos-toast-image" alt=""></button>' : '<img class="atmos-toast-image" alt="">'}
    <div class="atmos-toast-body">
      <div class="atmos-toast-text">
        ${from ? `<div class="atmos-toast-from">${escapeHtml(from)}</div>` : ''}
        <div class="atmos-toast-title">${escapeHtml(title)}</div>
        ${detail ? `<div class="atmos-toast-detail" title="${escapeHtml(detail)}">${escapeHtml(detail)}</div>` : ''}
      </div>
      <div class="atmos-toast-actions">
        ${actions.map((action, index) => `<button type="button" data-action="${index}">${escapeHtml(action.label)}</button>`).join('')}
        ${image && open ? '' : '<button type="button" class="atmos-toast-close" aria-label="Dismiss" title="Dismiss">×</button>'}
      </div>
    </div>`;
  if (image) element.querySelector('.atmos-toast-image').src = image; // a data: URL, set as a property, never markup
  const toast = { element, timer: null, gone };
  const later = () => { clearTimeout(toast.timer); if (!stays) toast.timer = setTimeout(() => dismiss(toast), ms); };
  element.addEventListener('mouseenter', () => clearTimeout(toast.timer));
  element.addEventListener('mouseleave', later);
  element.addEventListener('click', event => {
    const button = event.target.closest('button');
    // The text clicked: all of it, unfolded (it's cut short to one line until then; hovering shows it too).
    if (!button) {
      if (press) { dismiss(toast); press(); return; }
      if (!stays && event.target.closest('.atmos-toast-text')) element.classList.toggle('is-expanded');
      return;
    }
    if (button.classList.contains('atmos-toast-close')) { dismiss(toast); return; }
    if (button.classList.contains('atmos-toast-open')) { dismiss(toast); open(); return; }
    const action = actions[Number(button.dataset.action)];
    dismiss(toast);
    action?.run?.();
  });
  if (image && open) swipeAway(element, { held: () => clearTimeout(toast.timer), letGo: later, gone: () => dismiss(toast) });
  document.body.append(element);
  current = toast;
  requestAnimationFrame(() => element.classList.add('is-showing'));
  later();
  return () => dismiss(toast);
}
