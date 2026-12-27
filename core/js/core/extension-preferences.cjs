'use strict';

const fs = require('fs');
const path = require('path');

const VALID_KINDS = new Set(['plugin', 'service']);
const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Core-owned enablement state. This intentionally lives outside renderer
 * localStorage so the main process can make the decision before requiring an
 * extension's privileged entry point.
 */
function createExtensionPreferences(filePath) {
  function read() {
    try {
      const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return value && typeof value === 'object' ? value : {};
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('[extensions] failed to read enablement state:', error.message);
      return {};
    }
  }

  function isEnabled(kind, id) {
    if (!VALID_KINDS.has(kind) || !VALID_ID.test(id)) return false;
    return read()?.[kind]?.[id] !== false;
  }

  function disabledIds(kind) {
    if (!VALID_KINDS.has(kind)) return new Set();
    const entries = read()?.[kind];
    if (!entries || typeof entries !== 'object') return new Set();
    return new Set(Object.entries(entries)
      .filter(([id, enabled]) => VALID_ID.test(id) && enabled === false)
      .map(([id]) => id));
  }

  function write(state) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2));
    fs.renameSync(temporaryPath, filePath);
  }

  function setEnabled(kind, id, enabled) {
    if (!VALID_KINDS.has(kind) || !VALID_ID.test(id) || typeof enabled !== 'boolean') {
      throw new Error('Invalid extension enablement request');
    }

    const state = read();
    state[kind] = state[kind] && typeof state[kind] === 'object' ? state[kind] : {};
    if (enabled) delete state[kind][id];
    else state[kind][id] = false;
    write(state);
    return enabled;
  }

  /**
   * Developer folders the user let stand in for a plugin
   * (21 October 2026): { pluginId: absolute folder }. Set only from
   * Settings, through main.js's own folder picker and confirmation
   * (extensions:choose-stand-in); no extension and no command-line flag
   * can. The catalog decides whether each may load (extension-catalog.cjs).
   */
  function standIns() {
    const stored = read()?.developerStandIns;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const out = {};
    for (const [id, folder] of Object.entries(stored)) {
      if (VALID_ID.test(id) && typeof folder === 'string' && path.isAbsolute(folder)) out[id] = path.resolve(folder);
    }
    return out;
  }

  function setStandIn(id, folder) {
    if (!VALID_ID.test(id) || typeof folder !== 'string' || !path.isAbsolute(folder)) {
      throw new Error('Invalid developer stand-in');
    }
    const state = read();
    const standInsNow = state.developerStandIns && typeof state.developerStandIns === 'object' && !Array.isArray(state.developerStandIns)
      ? state.developerStandIns : {};
    state.developerStandIns = { ...standInsNow, [id]: path.resolve(folder) };
    write(state);
    return state.developerStandIns[id];
  }

  function clearStandIn(id) {
    if (!VALID_ID.test(id)) throw new Error('Invalid developer stand-in');
    const state = read();
    if (!state.developerStandIns || typeof state.developerStandIns !== 'object' || !Object.hasOwn(state.developerStandIns, id)) return false;
    delete state.developerStandIns[id];
    if (!Object.keys(state.developerStandIns).length) delete state.developerStandIns;
    write(state);
    return true;
  }

  /**
   * Extension notifications (Settings → Desktop): on unless switched off.
   * Kept beside enablement in the same file, as a single `notifications: false`.
   */
  function notificationsEnabled() {
    return read().notifications !== false;
  }

  function setNotificationsEnabled(on) {
    const state = read();
    if (on === true) delete state.notifications;
    else state.notifications = false;
    write(state);
    return on === true;
  }

  /** Whether a notification makes a sound (Settings → Desktop): off unless switched on. */
  function notificationSound() {
    return read().notificationSound === true;
  }

  function setNotificationSound(on) {
    const state = read();
    if (on === true) state.notificationSound = true;
    else delete state.notificationSound;
    write(state);
    return on === true;
  }

  return { disabledIds, isEnabled, setEnabled, standIns, setStandIn, clearStandIn, notificationsEnabled, setNotificationsEnabled, notificationSound, setNotificationSound };
}

module.exports = { createExtensionPreferences };
