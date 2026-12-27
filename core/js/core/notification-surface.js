/**
 * Extension notifications (atmos.notifications.show) where there are no shell
 * windows: the desktop page. toast.js's card, as the screenshot popup uses;
 * clicking it asks the main process to route the click. In the shell's
 * session the card stands above windows instead (js/shell/notification.js).
 */
import { showToast } from './toast.js';
import { playNotificationSound } from './notification-sound.js';

let currentId = null;
let dismiss = null;

function hide(id) {
  if (id !== undefined && id !== currentId) return;
  currentId = null;
  const done = dismiss;
  dismiss = null;
  done?.();
}

function show(notification) {
  hide();
  currentId = notification.id;
  if (notification.sound) playNotificationSound();
  dismiss = showToast({
    from: notification.from,
    title: notification.title,
    detail: notification.body || '',
    press: () => {
      const id = currentId;
      hide();
      window.atmosCore?.clickExtensionNotification?.(id)?.catch?.(() => {});
    },
  });
}

window.atmosCore?.onExtensionNotification?.(message => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'show' && message.notification) show(message.notification);
  else if (message.type === 'dismiss') hide(message.id);
});
