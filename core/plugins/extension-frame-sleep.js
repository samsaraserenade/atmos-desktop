/**
 * When an extension frame may go to sleep, and when it must not.
 *
 * A frame is tracked by its extension and surface (boot, panel, settings,
 * popup). After `idleMs` with no activity it may sleep, unless it is visible
 * or focused, has declared itself busy (a command running, a menu open, a
 * download in flight, unsaved input), or another frame of the same extension
 * is showing or has a request in flight. The host keeps some busy for good:
 * boot frames that don't say "sleeps", and apps' (extension-frames.cjs).
 *
 * The module is pure: no DOM, no real timers unless the defaults are used.
 * The host (extension-frame-host.js) gives each frame a key, passes its
 * visibility, focus and busy state in, and disposes the frame in `onSleep`.
 * Touching the frame on any message from it, and on an explicit wake, resets
 * its idle clock.
 */

export const DEFAULT_IDLE_MS = 3 * 60 * 1000;

export function createFrameSleepPolicy({
  idleMs = DEFAULT_IDLE_MS,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = handle => clearTimeout(handle),
  onSleep = () => {},
  onError = error => console.error('[frame-sleep] onSleep failed:', error),
} = {}) {
  let threshold = Number.isFinite(idleMs) && idleMs >= 0 ? idleMs : DEFAULT_IDLE_MS;
  const frames = new Map();
  let disposed = false;

  function snapshot(frame) {
    return {
      key: frame.key,
      extension: frame.extension,
      surface: frame.surface,
      visible: frame.visible,
      focused: frame.focused,
      busy: [...frame.busy],
      requests: frame.requests,
      sleeping: frame.sleeping,
      activeAt: frame.activeAt,
    };
  }

  function extensionIdle(frame) {
    for (const other of frames.values()) {
      if (other.extension !== frame.extension) continue;
      if (other.requests > 0) return false;
      if (other !== frame && (other.visible || other.focused)) return false;
    }
    return true;
  }

  function eligible(frame, at = now()) {
    if (!frame || frame.sleeping) return false;
    if (frame.visible || frame.focused || frame.busy.size > 0) return false;
    if (!extensionIdle(frame)) return false;
    return at - frame.activeAt >= threshold;
  }

  function cancelTimer(frame) {
    if (frame.timer === null) return;
    clearTimer(frame.timer);
    frame.timer = null;
  }

  function schedule(frame) {
    cancelTimer(frame);
    if (disposed || frame.sleeping) return;
    if (frame.visible || frame.focused || frame.busy.size > 0) return;
    if (!extensionIdle(frame)) return;
    const waited = now() - frame.activeAt;
    if (waited >= threshold) {
      frame.timer = setTimer(() => check(frame.key), 0);
      return;
    }
    frame.timer = setTimer(() => check(frame.key), threshold - waited);
  }

  function scheduleExtension(extension) {
    for (const frame of frames.values()) if (frame.extension === extension) schedule(frame);
  }

  function check(key, at = now()) {
    const frame = frames.get(key);
    if (!frame) return false;
    cancelTimer(frame);
    if (!eligible(frame, at)) {
      schedule(frame);
      return false;
    }
    frame.sleeping = true;
    try {
      onSleep(key, snapshot(frame));
    } catch (error) {
      frame.sleeping = false;
      schedule(frame);
      onError(error);
    }
    return true;
  }

  function register({ key, extension, surface, visible = false, focused = false } = {}) {
    if (typeof key !== 'string' || !key) throw new TypeError('a frame needs a key');
    if (typeof extension !== 'string' || !extension) throw new TypeError('a frame needs an extension');
    if (frames.has(key)) throw new Error(`frame '${key}' is already registered`);
    const frame = {
      key,
      extension,
      surface: surface || null,
      visible: visible === true,
      focused: focused === true,
      busy: new Set(),
      requests: 0,
      sleeping: false,
      activeAt: now(),
      timer: null,
    };
    frames.set(key, frame);
    scheduleExtension(extension);
    return snapshot(frame);
  }

  function unregister(key) {
    const frame = frames.get(key);
    if (!frame) return false;
    cancelTimer(frame);
    frames.delete(key);
    scheduleExtension(frame.extension);
    return true;
  }

  function touch(key, at = now()) {
    const frame = frames.get(key);
    if (!frame || frame.sleeping) return false;
    frame.activeAt = at;
    schedule(frame);
    return true;
  }

  function setVisible(key, visible, at = now()) {
    const frame = frames.get(key);
    if (!frame) return false;
    const next = visible === true;
    if (frame.visible !== next) {
      frame.visible = next;
      frame.activeAt = at;
    }
    scheduleExtension(frame.extension);
    return true;
  }

  function setFocused(key, focused, at = now()) {
    const frame = frames.get(key);
    if (!frame) return false;
    const next = focused === true;
    if (frame.focused !== next) {
      frame.focused = next;
      frame.activeAt = at;
    }
    scheduleExtension(frame.extension);
    return true;
  }

  function setBusy(key, reason, busy = true, at = now()) {
    const frame = frames.get(key);
    if (!frame || typeof reason !== 'string' || !reason) return false;
    if (busy === true) {
      if (!frame.busy.has(reason)) {
        frame.busy.add(reason);
        frame.activeAt = at;
      }
    } else if (frame.busy.delete(reason)) {
      frame.activeAt = at;
    }
    scheduleExtension(frame.extension);
    return true;
  }

  function beginRequest(key, at = now()) {
    const frame = frames.get(key);
    if (!frame || frame.sleeping) return false;
    frame.requests += 1;
    for (const other of frames.values()) if (other.extension === frame.extension) other.activeAt = at;
    scheduleExtension(frame.extension);
    return true;
  }

  function endRequest(key, at = now()) {
    const frame = frames.get(key);
    if (!frame) return false;
    if (frame.requests > 0) frame.requests -= 1;
    for (const other of frames.values()) if (other.extension === frame.extension) other.activeAt = at;
    scheduleExtension(frame.extension);
    return true;
  }

  function wake(key, at = now()) {
    const frame = frames.get(key);
    if (!frame) return false;
    frame.sleeping = false;
    frame.activeAt = at;
    scheduleExtension(frame.extension);
    return true;
  }

  function setIdleMs(ms) {
    if (!Number.isFinite(ms) || ms < 0) return threshold;
    threshold = ms;
    for (const frame of frames.values()) schedule(frame);
    return threshold;
  }

  function get(key) {
    const frame = frames.get(key);
    return frame ? snapshot(frame) : null;
  }

  function list() {
    return [...frames.values()].map(snapshot);
  }

  function dispose() {
    disposed = true;
    for (const frame of frames.values()) cancelTimer(frame);
    frames.clear();
  }

  return {
    register, unregister, touch, setVisible, setFocused, setBusy,
    beginRequest, endRequest, wake, check, eligible, setIdleMs,
    get, list, dispose,
  };
}
