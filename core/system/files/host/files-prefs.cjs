'use strict';
/**
 * Atmos Files' own settings (docs/ATMOS_FILES.md, Phase 0), in
 * userData/files-prefs.json, kept by the main process:
 *
 *   enabled      Settings' "Atmos Files" switch: off, Files isn't offered
 *                (rev/files, its window) and its channels answer nothing
 *   hidden       hidden files shown
 *   sort         { key: name | modified | size | type, descending }
 *   (view and zoom, from before one list with columns was Files' only
 *   view, 3 Dec 2026: left out as read, dropped at the next write)
 *   last         the folder you were last in (an absolute path, or null):
 *                where Files opens next time
 *   handler      "Open folders from other apps" (files-handler.cjs): { on,
 *                previous }, `previous` the default app for folders before
 *                (a desktop file's name), given back when it's switched off
 *   preview      the preview panel (preview.js): { on, width } (240 px or more; the list keeps its 320, files.css)
 *   list         the list's look (view.js, 18 Dec): { row } its rows' height (Ctrl+wheel,
 *                24–96 px), { columns } widths the columns were dragged to ({ folder,
 *                modified, size, type }: 60–600 px each, or left out)
 *   index        Settings' "Index my files" (files-index.cjs; off by
 *                default): { on, includeRepos (files in git projects
 *                counted with the rest), fts (the name index), hidden
 *                (hidden files and folders indexed too) }
 *
 * Every value is checked as it's set and as it's read back.
 */
const { readJson, writeJson } = require('../../../js/core/json-files.cjs');

const SORT_KEYS = Object.freeze(['name', 'modified', 'size', 'type']);
const MAX_KEY = 4096;
const DEFAULTS = Object.freeze({ enabled: true, hidden: false, sort: { key: 'name', descending: false } });
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}\.desktop$/;
const cleanHandler = raw => ({ on: raw?.on === true, previous: typeof raw?.previous === 'string' && DESKTOP_ID.test(raw.previous) ? raw.previous : null });
const cleanIndex = raw => ({ on: raw?.on === true, includeRepos: raw?.includeRepos === true, fts: raw?.fts === true, hidden: raw?.hidden === true });
const cleanPreview = raw => ({ on: raw?.on === true, width: Number.isInteger(raw?.width) && raw.width >= 240 && raw.width <= 20000 ? raw.width : 380 });
const COLUMN_KEYS = Object.freeze(['folder', 'modified', 'size', 'type']);
const cleanList = raw => {
  const row = Number.isInteger(raw?.row) && raw.row >= 24 && raw.row <= 96 ? raw.row : 30;
  const columns = {};
  for (const key of COLUMN_KEYS) { const width = raw?.columns?.[key]; if (Number.isInteger(width) && width >= 60 && width <= 600) columns[key] = width; }
  return { row, columns };
};
const cleanLast = raw => (typeof raw === 'string' && raw.startsWith('/') && raw.length <= MAX_KEY && !/[\u0000-\u001f]/.test(raw) ? raw : null);

function clean(raw) {
  const out = { enabled: DEFAULTS.enabled, hidden: DEFAULTS.hidden, sort: { ...DEFAULTS.sort }, handler: cleanHandler(null), index: cleanIndex(null), preview: cleanPreview(null), list: cleanList(null), last: null };
  if (!raw || typeof raw !== 'object') return out;
  out.preview = cleanPreview(raw.preview);
  out.list = cleanList(raw.list);
  out.last = cleanLast(raw.last);
  out.handler = cleanHandler(raw.handler);
  out.index = cleanIndex(raw.index);
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (typeof raw.hidden === 'boolean') out.hidden = raw.hidden;
  if (raw.sort && SORT_KEYS.includes(raw.sort.key)) out.sort = { key: raw.sort.key, descending: raw.sort.descending === true };
  return out;
}

function createFilesPrefs(file) {
  let prefs = clean(readJson(file, null));
  const save = () => { try { writeJson(file, { format: 1, ...prefs }); } catch { /* kept for this run */ } };
  return {
    get: () => structuredClone(prefs),
    enabled: () => prefs.enabled,
    /** Changes what `change` says ({ hidden?, sort?, last? } or { enabled }); returns the result. */
    set(change) {
      if (!change || typeof change !== 'object') return structuredClone(prefs);
      const next = clean({ ...prefs });
      if (typeof change.enabled === 'boolean') next.enabled = change.enabled;
      if (change.handler && typeof change.handler === 'object') next.handler = cleanHandler(change.handler);
      if (change.index && typeof change.index === 'object') next.index = cleanIndex(change.index);
      if (typeof change.hidden === 'boolean') next.hidden = change.hidden;
      if (change.preview && typeof change.preview === 'object') next.preview = cleanPreview({ ...next.preview, ...change.preview });
      if (change.list && typeof change.list === 'object') next.list = cleanList({ ...next.list, ...change.list });
      if (change.last === null || cleanLast(change.last)) next.last = cleanLast(change.last);
      if (change.sort && SORT_KEYS.includes(change.sort.key)) next.sort = { key: change.sort.key, descending: change.sort.descending === true };
      prefs = next;
      save();
      return structuredClone(prefs);
    },
  };
}

module.exports = { createFilesPrefs, cleanPrefs: clean };
