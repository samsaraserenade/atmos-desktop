/**
 * Atmos's toasts: a card at the bottom of the screen for a moment, saying
 * what just happened, with a picture and buttons if it has them. Away from
 * the right. It goes by itself, or with ×;
 * hovering keeps it. Esc stays the page's.
 *
 *   showToast({ title, detail, image, actions: [{ label, run }], error, ms, stays })
 *
 * `stays`: until it's closed, standing on the taskbar in the corner, its whole text shown.
 */
import { escapeHtml } from './escape-html.js';

const SHOW_MS = 7000;
let current = null; // { element, timer }

function dismiss(toast = current) {
  if (!toast) return;
  clearTimeout(toast.timer);
  toast.element.classList.remove('is-showing');
  setTimeout(() => toast.element.remove(), 250);
  if (current === toast) current = null;
}

export function showToast({ title, detail = '', image = null, actions = [], error = false, ms = SHOW_MS, stays = false } = {}) {
  dismiss();
  const element = document.createElement('div');
  element.className = `atmos-toast${error ? ' is-error' : ''}${stays ? ' is-staying is-expanded' : ''}`;
  element.setAttribute('role', error ? 'alert' : 'status');
  element.dataset.side = 'right';
  element.innerHTML = `
    ${image ? '<img class="atmos-toast-image" alt="">' : ''}
    <div class="atmos-toast-body">
      <div class="atmos-toast-text">
        <div class="atmos-toast-title">${escapeHtml(title)}</div>
        ${detail ? `<div class="atmos-toast-detail" title="${escapeHtml(detail)}">${escapeHtml(detail)}</div>` : ''}
      </div>
      <div class="atmos-toast-actions">
        ${actions.map((action, index) => `<button type="button" data-action="${index}">${escapeHtml(action.label)}</button>`).join('')}
        <button type="button" class="atmos-toast-close" aria-label="Dismiss" title="Dismiss">×</button>
      </div>
    </div>`;
  if (image) element.querySelector('.atmos-toast-image').src = image; // a data: URL, set as a property, never markup
  const toast = { element, timer: null };
  const later = () => { clearTimeout(toast.timer); if (!stays) toast.timer = setTimeout(() => dismiss(toast), ms); };
  element.addEventListener('mouseenter', () => clearTimeout(toast.timer));
  element.addEventListener('mouseleave', later);
  element.addEventListener('click', event => {
    const button = event.target.closest('button');
    // The text clicked: all of it, unfolded (it's cut short to one line until then; hovering shows it too).
    if (!button) { if (!stays && event.target.closest('.atmos-toast-text')) element.classList.toggle('is-expanded'); return; }
    if (button.classList.contains('atmos-toast-close')) { dismiss(toast); return; }
    const action = actions[Number(button.dataset.action)];
    dismiss(toast);
    action?.run?.();
  });
  document.body.append(element);
  current = toast;
  requestAnimationFrame(() => element.classList.add('is-showing'));
  later();
  return () => dismiss(toast);
}
