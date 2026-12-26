'use strict';
/**
 * Notifications extensions show through atmos.notifications (SDK 1.10).
 * The page's bridge checks the declaration first; this checks it again,
 * cleans what an extension wrote, keeps one extension from flooding the
 * screen, and shows one card at a time.
 *
 *   createExtensionNotifications({ present, dismiss, onClick, focusPanel, hasClickHandler })
 *
 * present(notification)        puts the card up; the page calls click() on it
 * dismiss(notification)        takes that card away
 * onClick(kind, id, tag)       tells the extension's frames it was clicked
 * focusPanel(kind, id)         comes to the front instead, when none listens
 * hasClickHandler(kind, id)    whether any of its frames listens now
 *
 * Showing resolves true when the card is put up now or waits in the queue.
 * Each card goes by itself after limits.durationMs; one extension may show
 * limits.perWindow cards per limits.windowMs, with limits.maxQueued waiting
 * (limits.maxQueuedTotal overall).
 */
const LIMITS = Object.freeze({
  maxTitleLength: 120,
  maxBodyLength: 500,
  maxTagLength: 200,
  durationMs: 6000,
  windowMs: 10000,
  perWindow: 5,
  maxQueued: 5,
  maxQueuedTotal: 20,
});

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

function allowsNotifications(permissions) {
  const browser = Array.isArray(permissions) ? permissions : permissions?.browser;
  return Array.isArray(browser) && browser.includes('notifications');
}

function cleanText(value, max) {
  return String(value ?? '')
    .replace(CONTROL, ' ')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function createExtensionNotifications({
  present = () => {}, dismiss = () => {}, onClick = () => {}, focusPanel = () => {},
  hasClickHandler = () => false, now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = timer => clearTimeout(timer),
  limits: overrides = {},
} = {}) {
  const limits = { ...LIMITS, ...overrides };
  const queue = [];
  const shown = new Map(); // "kind:id" -> [when]
  let active = null, timer = null, nextId = 1;

  function flush() {
    if (active || !queue.length) return;
    active = queue.shift();
    present({ ...active });
    timer = setTimer(() => finish(active.id), limits.durationMs);
  }

  function finish(id) {
    if (!active || active.id !== id) return;
    if (timer !== null) clearTimer(timer);
    timer = null;
    const item = active;
    active = null;
    dismiss({ ...item });
    flush();
  }

  function show(kind, id, options, permissions) {
    if (typeof kind !== 'string' || typeof id !== 'string' || !kind || !id) throw new TypeError('notifications need an extension');
    if (!allowsNotifications(permissions)) {
      const error = new Error(`${kind} '${id}' may not show notifications; declare "notifications" in extension.json "permissions.browser"`);
      error.name = 'AtmosPermissionError';
      throw error;
    }
    const title = cleanText(options?.title, limits.maxTitleLength);
    if (!title) throw new TypeError('notifications.show({ title, body? }) needs a title');
    const body = cleanText(options?.body, limits.maxBodyLength);
    const tag = cleanText(options?.tag, limits.maxTagLength);
    const ref = `${kind}:${id}`;
    const at = now();
    const recent = (shown.get(ref) || []).filter(when => at - when < limits.windowMs);
    if (recent.length >= limits.perWindow) {
      shown.set(ref, recent);
      const error = new Error(`${kind} '${id}' is showing notifications too quickly`);
      error.name = 'AtmosRateLimitError';
      throw error;
    }
    if (queue.filter(item => `${item.kind}:${item.extensionId}` === ref).length >= limits.maxQueued) {
      const error = new Error(`${kind} '${id}' is showing notifications too quickly`);
      error.name = 'AtmosRateLimitError';
      throw error;
    }
    if (queue.length >= limits.maxQueuedTotal) throw new Error('too many notifications are waiting');
    recent.push(at);
    shown.set(ref, recent);
    queue.push({ id: nextId++, kind, extensionId: id, title, body, tag, silent: options?.silent === true });
    flush();
    return true;
  }

  function click(notificationId) {
    if (!active || active.id !== Number(notificationId)) return false;
    if (timer !== null) clearTimer(timer);
    timer = null;
    const item = active;
    active = null;
    if (hasClickHandler(item.kind, item.extensionId)) onClick(item.kind, item.extensionId, item.tag);
    else focusPanel(item.kind, item.extensionId);
    dismiss({ ...item });
    flush();
    return true;
  }

  function stop() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    queue.length = 0;
    active = null;
    shown.clear();
  }

  return { show, click, stop };
}

module.exports = { createExtensionNotifications, sanitizeText: cleanText, allowsNotifications, LIMITS };
