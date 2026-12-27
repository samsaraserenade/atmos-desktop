/**
 * Notifications (extensions' and other apps') above your windows:
 * toast.js's card, as the screenshot popup uses, in a window of its own
 * (shell-host.cjs notification). Main sends one at a time; clicking the
 * card asks it to route the click to the extension.
 */
import { showToast } from '../core/toast.js';
import { playNotificationSound } from '../core/notification-sound.js';

const api = window.atmosCore?.notificationCard;
let currentId = null;
let dismiss = null;

function endNotification() {
  currentId = null;
  const done = dismiss;
  dismiss = null;
  done?.();
}

function hide(id) {
  if (id !== undefined && id !== currentId) return;
  endNotification();
}

function show(notification) {
  endNotification();
  for (const element of document.querySelectorAll('.atmos-toast')) element.remove(); // the last one, still fading
  currentId = notification.id;
  if (notification.sound) playNotificationSound();
  dismiss = showToast({
    from: notification.from,
    title: notification.title,
    detail: notification.body || '',
    press: () => {
      const id = currentId;
      endNotification();
      window.atmosCore?.clickExtensionNotification?.(id)?.catch?.(() => {});
    },
  });
  const card = document.querySelector('.atmos-toast');
  if (!card) return;
  for (const [event, what] of [['mouseenter', 'hover'], ['mouseleave', 'leave']]) card.addEventListener(event, () => void api?.tell(notification.id, what));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (currentId !== notification.id) return;
    void api?.tell(notification.id, 'card', card.offsetWidth, card.offsetHeight);
  }));
}

api?.onMessage(message => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'show' && message.notification) show(message.notification);
  else if (message.type === 'dismiss') hide(message.id);
});
void api?.ready();
