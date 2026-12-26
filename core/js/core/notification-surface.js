/**
 * Extension notifications (atmos.notifications.show): one card at the
 * bottom right of the desktop, in the theme's surface and ink. Clicking it
 * asks the main process to route the click; the card leaves after a click
 * or when Core takes it away.
 */
import { escapeHtml } from './escape-html.js';

let card = null;
let currentId = null;

function remove(id) {
  if (!card || (id !== undefined && id !== currentId)) return;
  const element = card;
  card = null;
  currentId = null;
  element.classList.remove('is-showing');
  setTimeout(() => element.remove(), 200);
}

function show(notification) {
  remove();
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'atmos-notification';
  element.setAttribute('role', 'status');
  element.innerHTML = `
    <span class="atmos-notification-title">${escapeHtml(notification.title)}</span>
    ${notification.body ? `<span class="atmos-notification-body">${escapeHtml(notification.body)}</span>` : ''}`;
  element.addEventListener('click', () => {
    const id = currentId;
    remove();
    const clicked = window.atmosCore?.clickExtensionNotification?.(id);
    clicked?.catch?.(() => {});
  });
  document.body.append(element);
  card = element;
  currentId = notification.id;
  requestAnimationFrame(() => element.classList.add('is-showing'));
}

window.atmosCore?.onExtensionNotification?.(message => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'show' && message.notification) show(message.notification);
  else if (message.type === 'dismiss') remove(message.id);
});
