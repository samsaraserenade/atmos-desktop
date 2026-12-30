'use strict';
/**
 * The files of an extension's folder, as main.js tells the renderer of them
 * (plugins:list, services:list) and reads its surfaces from
 * (describeContributions). Walked once per catalog entry: installed and
 * bundled folders don't change while Atmos runs, a catalog refresh makes
 * new entries, and a developer folder's watcher calls `forget` when it
 * changes. Skipped: installed dependencies, dot-folders (.git, caches) and
 * the folders never served to a frame (extension-frames.cjs: data, tests,
 * backups), so hundreds of irrelevant paths aren't walked or sent. A
 * subfolder that can't be read (EACCES, removed meanwhile) is passed over
 * and said, not the whole list lost; only the folder itself unreadable
 * throws.
 */
const fs = require('fs');
const path = require('path');

const UNLISTED_DIRS = Object.freeze(new Set(['node_modules', 'data', 'tests', 'backups', '_to_delete']));

/** Every file under `root`, relative and forward-slashed. */
function walkRelativeFiles(root, { warn = console.warn, readdir = fs.readdirSync } = {}) {
  const files = [];
  const walk = dir => {
    let entries;
    try {
      entries = readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (dir === root) throw error;
      warn(`[main] can't list ${dir}: ${error.code || error.message}`);
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !UNLISTED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile()) files.push(path.relative(root, full).replace(/\\/g, '/'));
    }
  };
  walk(root);
  return files;
}

/** { filesOf(entry), listedFiles(entry), forget(entry) }, each entry walked once. */
function createExtensionFiles(options = {}) {
  const walked = new WeakMap();
  function filesOf(entry) {
    if (!walked.has(entry)) walked.set(entry, Object.freeze(walkRelativeFiles(entry.path, options)));
    return walked.get(entry);
  }
  /** What the renderer is told of: a plugin's top-level files, a service's every one. */
  function listedFiles(entry) {
    const files = filesOf(entry);
    return entry.kind === 'plugin' ? files.filter(name => !name.includes('/')) : [...files];
  }
  return { filesOf, listedFiles, forget: entry => walked.delete(entry) };
}

module.exports = { UNLISTED_DIRS, walkRelativeFiles, createExtensionFiles };
