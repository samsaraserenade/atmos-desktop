'use strict';
/**
 * Atmos Files' own settings (docs/ATMOS_FILES.md, Phase 0), in
 * userData/files-prefs.json, kept by the main process:
 *
 *   enabled      Settings' "Atmos Files" switch: off, Files isn't offered
 *                (rev/files, its window) and its channels answer nothing
 *   hidden       hidden files shown
 *   sort         { key: name | modified | size | type, descending }
 *   view         sections (each folder in the shape of what's in it) or
 *                details (one flat list with columns), for every folder;
 *                sections until you choose (30 Nov: the five views before,
 *                list | grid | compact | immersive | albums, read as sections)
 *   zoom         how large in sections, 0 (a row each) to 4; 2 until set
 *   last         the folder you were last in (an absolute path, or null):
 *                where Files opens next time
 *   handler      "Open folders from other apps" (files-handler.cjs): { on,
 *                previous }, `previous` the default app for folders before
 *                (a desktop file's name), given back when it's switched off
 *   index        Settings' "Index my files" (files-index.cjs; off by
 *                default): { on, includeRepos (files in git projects
 *                counted with the rest), fts (the name index), hidden
 *                (hidden files and folders indexed too) }
 *
 * Every value is checked as it's set and as it's read back.
 */
const { readJson, writeJson } = require('./json-files.cjs');

const VIEWS = Object.freeze(['sections', 'details']);
const ZOOMS = 5;
const cleanZoom = raw => (Number.isInteger(raw) && raw >= 0 && raw < ZOOMS ? raw : null);
const SORT_KEYS = Object.freeze(['name', 'modified', 'size', 'type']);
const MAX_KEY = 4096;
const DEFAULTS = Object.freeze({ enabled: true, hidden: false, sort: { key: 'name', descending: false } });
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}\.desktop$/;
const cleanHandler = raw => ({ on: raw?.on === true, previous: typeof raw?.previous === 'string' && DESKTOP_ID.test(raw.previous) ? raw.previous : null });
const cleanIndex = raw => ({ on: raw?.on === true, includeRepos: raw?.includeRepos === true, fts: raw?.fts === true, hidden: raw?.hidden === true });
// Atmos's player (player.cjs): its volume, shuffle and repeat, kept.
const cleanPlayer = raw => ({
  volume: Number.isFinite(raw?.volume) ? Math.min(1, Math.max(0, raw.volume)) : 0.8,
  shuffle: raw?.shuffle === true,
  repeat: ['off', 'all', 'one'].includes(raw?.repeat) ? raw.repeat : 'off',
});
const cleanLast = raw => (typeof raw === 'string' && raw.startsWith('/') && raw.length <= MAX_KEY && !/[\u0000-\u001f]/.test(raw) ? raw : null);

function clean(raw) {
  const out = { enabled: DEFAULTS.enabled, hidden: DEFAULTS.hidden, sort: { ...DEFAULTS.sort }, view: 'sections', zoom: 2, handler: cleanHandler(null), index: cleanIndex(null), player: cleanPlayer(null), last: null };
  if (!raw || typeof raw !== 'object') return out;
  out.last = cleanLast(raw.last);
  out.handler = cleanHandler(raw.handler);
  out.index = cleanIndex(raw.index);
  out.player = cleanPlayer(raw.player);
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (typeof raw.hidden === 'boolean') out.hidden = raw.hidden;
  if (raw.sort && SORT_KEYS.includes(raw.sort.key)) out.sort = { key: raw.sort.key, descending: raw.sort.descending === true };
  if (VIEWS.includes(raw.view)) out.view = raw.view;
  if (cleanZoom(raw.zoom) !== null) out.zoom = raw.zoom;
  return out;
}

function createFilesPrefs(file) {
  let prefs = clean(readJson(file, null));
  const save = () => { try { writeJson(file, { format: 1, ...prefs }); } catch { /* kept for this run */ } };
  return {
    get: () => structuredClone(prefs),
    enabled: () => prefs.enabled,
    /** Changes what `change` says ({ hidden?, sort?, view?, zoom?, last? } or { enabled }); returns the result. */
    set(change) {
      if (!change || typeof change !== 'object') return structuredClone(prefs);
      const next = clean({ ...prefs });
      if (typeof change.enabled === 'boolean') next.enabled = change.enabled;
      if (change.handler && typeof change.handler === 'object') next.handler = cleanHandler(change.handler);
      if (change.index && typeof change.index === 'object') next.index = cleanIndex(change.index);
      if (change.player && typeof change.player === 'object') next.player = cleanPlayer(change.player);
      if (typeof change.hidden === 'boolean') next.hidden = change.hidden;
      if (change.last === null || cleanLast(change.last)) next.last = cleanLast(change.last);
      if (change.sort && SORT_KEYS.includes(change.sort.key)) next.sort = { key: change.sort.key, descending: change.sort.descending === true };
      if (VIEWS.includes(change.view)) next.view = change.view;
      if (cleanZoom(change.zoom) !== null) next.zoom = change.zoom;
      prefs = next;
      save();
      return structuredClone(prefs);
    },
  };
}

module.exports = { VIEWS, createFilesPrefs, cleanPrefs: clean };
