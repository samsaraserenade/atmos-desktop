'use strict';
/**
 * Atmos Files' own settings (docs/ATMOS_FILES.md, Phase 0), in
 * userData/files-prefs.json, kept by the main process:
 *
 *   enabled      Settings' "Atmos Files" switch: off, Files isn't offered
 *                (rev/files, its window) and its channels answer nothing
 *   hidden       hidden files shown
 *   sort         { key: name | modified | size | type, descending }
 *   views        a view chosen for a folder: { [path]: list | grid | compact },
 *                the MAX_VIEWS most recent
 *   handler      "Open folders from other apps" (files-handler.cjs): { on,
 *                previous }, `previous` the default app for folders before
 *                (a desktop file's name), given back when it's switched off
 *   index        Settings' "Index my files" (files-index.cjs; off by
 *                default): { on, includeRepos (files in git projects
 *                counted with the rest), fts (the name index) }
 *
 * Every value is checked as it's set and as it's read back.
 */
const { readJson, writeJson } = require('./json-files.cjs');

const VIEWS = Object.freeze(['list', 'grid', 'compact']);
const SORT_KEYS = Object.freeze(['name', 'modified', 'size', 'type']);
const MAX_VIEWS = 1000;
const MAX_KEY = 4096;
const DEFAULTS = Object.freeze({ enabled: true, hidden: false, sort: { key: 'name', descending: false } });
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}\.desktop$/;
const cleanHandler = raw => ({ on: raw?.on === true, previous: typeof raw?.previous === 'string' && DESKTOP_ID.test(raw.previous) ? raw.previous : null });
const cleanIndex = raw => ({ on: raw?.on === true, includeRepos: raw?.includeRepos === true, fts: raw?.fts === true });

function clean(raw) {
  const out = { enabled: DEFAULTS.enabled, hidden: DEFAULTS.hidden, sort: { ...DEFAULTS.sort }, views: {}, handler: cleanHandler(null), index: cleanIndex(null) };
  if (!raw || typeof raw !== 'object') return out;
  out.handler = cleanHandler(raw.handler);
  out.index = cleanIndex(raw.index);
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (typeof raw.hidden === 'boolean') out.hidden = raw.hidden;
  if (raw.sort && SORT_KEYS.includes(raw.sort.key)) out.sort = { key: raw.sort.key, descending: raw.sort.descending === true };
  if (raw.views && typeof raw.views === 'object') {
    const entries = Object.entries(raw.views).filter(([key, view]) => typeof key === 'string' && key.startsWith('/') && key.length <= MAX_KEY && VIEWS.includes(view));
    out.views = Object.fromEntries(entries.slice(-MAX_VIEWS));
  }
  return out;
}

function createFilesPrefs(file) {
  let prefs = clean(readJson(file, null));
  const save = () => { try { writeJson(file, { format: 1, ...prefs }); } catch { /* kept for this run */ } };
  return {
    get: () => structuredClone(prefs),
    enabled: () => prefs.enabled,
    /** Changes what `change` says ({ hidden?, sort?, view?: { path, view } } or { enabled }); returns the result. */
    set(change) {
      if (!change || typeof change !== 'object') return structuredClone(prefs);
      const next = clean({ ...prefs, views: { ...prefs.views } });
      if (typeof change.enabled === 'boolean') next.enabled = change.enabled;
      if (change.handler && typeof change.handler === 'object') next.handler = cleanHandler(change.handler);
      if (change.index && typeof change.index === 'object') next.index = cleanIndex(change.index);
      if (typeof change.hidden === 'boolean') next.hidden = change.hidden;
      if (change.sort && SORT_KEYS.includes(change.sort.key)) next.sort = { key: change.sort.key, descending: change.sort.descending === true };
      const view = change.view;
      if (view && typeof view.path === 'string' && view.path.startsWith('/') && view.path.length <= MAX_KEY && VIEWS.includes(view.view)) {
        delete next.views[view.path];
        next.views[view.path] = view.view; // the newest last: the oldest go first
        const keys = Object.keys(next.views);
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX_VIEWS))) delete next.views[key];
      }
      prefs = next;
      save();
      return structuredClone(prefs);
    },
  };
}

module.exports = { VIEWS, SORT_KEYS, MAX_VIEWS, createFilesPrefs, cleanPrefs: clean };
