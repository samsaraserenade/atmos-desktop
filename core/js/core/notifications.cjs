'use strict';
/**
 * Notifications extensions show through atmos.notifications (SDK 1.10).
 * The page's bridge checks the declaration first; this checks it again,
 * cleans what an extension wrote, keeps one extension from flooding the
 * screen, and shows one card at a time.
 *
 *   createExtensionNotifications({ present, dismiss, onClick, focusPanel, hasClickHandler, enabled, busy })
 *
 * present(notification)        puts the card up; the page calls click() on it
 * dismiss(notification)        takes that card away
 * onClick(kind, id, tag)       tells the extension's frames it was clicked
 * focusPanel(kind, id)         comes to the front instead, when none listens
 * hasClickHandler(kind, id)    whether any of its frames listens now
 * busy()                       whether a screenshot has the cards' window: they wait, till resume()
 * enabled()                    whether notifications are on (Settings); off shows nothing
 *
 * Showing resolves true when the card is put up now or waits in the queue,
 * and false while they are switched off.
 * Each card goes by itself after limits.durationMs; one extension may show
 * limits.perWindow cards per limits.windowMs, with limits.maxQueued waiting
 * (limits.maxQueuedTotal overall).
 */
const { withoutInvisibles } = require('./extension-frames.cjs');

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

function allowsNotifications(permissions) {
  const browser = Array.isArray(permissions) ? permissions : permissions?.browser;
  return Array.isArray(browser) && browser.includes('notifications');
}

function cleanText(value, max) {
  const text = withoutInvisibles(String(value ?? '').replace(CONTROL, ' ')).replace(/\s+/g, ' ').trim();
  return [...text].slice(0, max).join(''); // by character: never half an emoji's code
}

function createExtensionNotifications({
  present = () => {}, dismiss = () => {}, onClick = () => {}, focusPanel = () => {},
  hasClickHandler = () => false, enabled = () => true, busy = () => false, now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = timer => clearTimeout(timer),
  limits: overrides = {},
} = {}) {
  const limits = { ...LIMITS, ...overrides };
  const queue = [];
  const shown = new Map(); // "kind:id" -> [when]
  let active = null, timer = null, nextId = 1;

  function flush() {
    if (active || !queue.length || busy()) return;
    active = queue.shift();
    present({ ...active });
    startTimer();
  }

  function startTimer() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => finish(active.id), limits.durationMs);
  }

  /** The pointer on the card keeps it; off it, its time starts again. */
  function hover(id, on) {
    if (!active || active.id !== id) return;
    if (!on) { startTimer(); return; }
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  /** A screenshot's overlay is coming: the card goes, and comes back first once it's over (resume). Whether there was one. */
  function pause() {
    if (!active) return false;
    if (timer !== null) clearTimer(timer);
    timer = null;
    const item = active;
    active = null;
    queue.unshift({ ...item, silent: true }); // it has made its sound
    dismiss({ ...item });
    return true;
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

  function show(kind, id, options, permissions, from = '') {
    if (typeof kind !== 'string' || typeof id !== 'string' || !kind || !id) throw new TypeError('notifications need an extension');
    if (!allowsNotifications(permissions)) {
      const error = new Error(`${kind} '${id}' may not show notifications; declare "notifications" in extension.json "permissions.browser"`);
      error.name = 'AtmosPermissionError';
      throw error;
    }
    if (!enabled()) return false;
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
    queue.push({ id: nextId++, kind, extensionId: id, from, title, body, tag, silent: options?.silent === true });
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

  return { show, click, hover, pause, resume: flush, stop };
}

/**
 * Who listens for a notification's click, by page (webContents id):
 * set(contents, ref, listening) counts one more listener of `ref` in that
 * page, or one fewer. A page that reloads or goes drops every listener it
 * had without telling anyone, so its counts go with its page.
 */
function createClickListenerCounts() {
  const pages = new Map(); // webContents id -> Map<ref, count>
  const watched = new Set();
  function pageOf(contents) {
    if (!contents || typeof contents.id !== 'number') return null;
    let counts = pages.get(contents.id);
    if (!counts) { counts = new Map(); pages.set(contents.id, counts); }
    if (!watched.has(contents.id)) {
      watched.add(contents.id);
      contents.on?.('did-start-navigation', details => { if (details?.isMainFrame && !details.isSameDocument) pages.delete(contents.id); });
      contents.once?.('destroyed', () => { pages.delete(contents.id); watched.delete(contents.id); });
    }
    return counts;
  }
  return {
    set(contents, ref, listening) {
      const counts = pageOf(contents);
      if (!counts) return;
      const count = Math.max(0, (counts.get(ref) || 0) + (listening === true ? 1 : -1));
      if (count) counts.set(ref, count);
      else counts.delete(ref);
    },
    has(ref) { return [...pages.values()].some(counts => (counts.get(ref) || 0) > 0); },
  };
}

module.exports = { createExtensionNotifications, createClickListenerCounts, sanitizeText: cleanText, allowsNotifications, LIMITS };
