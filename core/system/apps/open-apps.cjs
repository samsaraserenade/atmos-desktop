'use strict';
/**
 * The apps open now, kept in the session's runtime folder (memory, gone at
 * log-out): when the compositor crashes everything open closes with it (when
 * Atmos does, its own windows), and the Atmos that starts after reads what
 * was open (main.js _openApps).
 *
 *   note(apps)   what's open: [{ app: its .desktop id } or { panel: its window's id }, each with its name]
 *   before       what a crash closed, when this start came after one (`after`: 'desktop' or 'atmos'); else []
 *   cameBack()   { desktop, closed: [their names] }, the first time it's asked after a crash; else null
 */
const path = require('path');

const MAX_APPS = 30;
const plain = value => typeof value === 'string' && value.length > 0 && value.length <= 200;

function readApps(text) {
  let list;
  try { list = JSON.parse(text); } catch { return []; }
  return Array.isArray(list) ? list.filter(item => plain(item?.name) && (plain(item.app) || plain(item.panel))).slice(0, MAX_APPS) : [];
}

function createOpenApps({ dir, after = '', fs = require('fs') }) {
  const file = dir ? path.join(dir, 'open-apps.json') : null;
  let before = [];
  if (file && after) try { before = readApps(fs.readFileSync(file, 'utf8')).filter(item => after === 'desktop' || item.panel); } catch { /* nothing was open */ }
  let written = null;
  let tell = !!after;
  return {
    before,
    cameBack() {
      if (!tell) return null;
      tell = false;
      return { desktop: after === 'desktop', closed: before.map(item => item.name) };
    },
    note(apps) {
      if (!file) return;
      // Each once, however many windows; in order of name, so changing the focus writes nothing.
      const text = JSON.stringify([...new Map(apps.map(item => [item.app || item.panel, item])).values()]
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_APPS));
      if (text === written) return;
      try { fs.writeFileSync(file, text, { mode: 0o600 }); written = text; } catch { /* no folder yet: the next change */ }
    },
  };
}

module.exports = { createOpenApps };
