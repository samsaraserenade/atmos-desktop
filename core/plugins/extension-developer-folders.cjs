'use strict';
/**
 * Developer folders chosen in Settings -> Extensions -> Sources -> Develop
 * from a folder: kept across restarts, so the folders are watched and loaded
 * again at the next start.
 *
 * Kept in userData/extension-developer-folders.json, by kind
 * ({ "plugins": ["/home/you/my-plugin"], "services": [] }). Writes go to a
 * file beside the target, then replace it in one rename: a file is never left
 * half written. `fsImpl` is for tests.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KINDS = ['plugins', 'services'];
const MAX_PER_KIND = 20;

/**
 * @param {object} options
 * @param {string} options.file        where the folders are kept (userData/extension-developer-folders.json)
 * @param {object} [options.fsImpl]
 */
function createDeveloperFolderStore({ file, fsImpl = fs } = {}) {
  if (typeof file !== 'string' || !file) throw new TypeError('createDeveloperFolderStore({ file })');

  const clean = value => {
    const list = Array.isArray(value) ? value : [];
    const out = [];
    for (const folder of list) {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) continue;
      const resolved = path.resolve(folder);
      if (!out.includes(resolved) && out.length < MAX_PER_KIND) out.push(resolved);
    }
    return out;
  };

  function read() {
    let parsed = {};
    try { parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8')); } catch (error) {
      if (error.code !== 'ENOENT') console.warn('[extensions] failed to read developer folders:', error.message);
      parsed = {};
    }
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  function write(state) {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const part = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
    fsImpl.writeFileSync(part, JSON.stringify(state, null, 2));
    fsImpl.renameSync(part, file);
  }

  /** The folders kept, by kind. */
  function folders() {
    const kept = read();
    return { plugins: clean(kept.plugins), services: clean(kept.services) };
  }

  /** Keep `folder` for `kind` ('plugins' or 'services'): true when it was added. */
  function add(kind, folder) {
    if (!KINDS.includes(kind)) throw new TypeError(`Unknown developer folder kind: ${kind}`);
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new TypeError('A developer folder is an absolute path');
    const resolved = path.resolve(folder);
    const kept = read();
    const list = clean(kept[kind]);
    if (list.includes(resolved)) return false;
    if (list.length >= MAX_PER_KIND) throw new Error(`At most ${MAX_PER_KIND} developer folders of a kind`);
    write({ ...kept, [kind]: [...list, resolved] });
    return true;
  }

  /** Forget `folder`, whichever kind it was kept as: true when it was kept. */
  function forget(folder) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return false;
    const resolved = path.resolve(folder);
    const kept = read();
    let forgotten = false;
    const next = { ...kept };
    for (const kind of KINDS) {
      const list = clean(kept[kind]);
      if (!list.includes(resolved)) continue;
      next[kind] = list.filter(item => item !== resolved);
      forgotten = true;
    }
    if (forgotten) write(next);
    return forgotten;
  }

  return { folders, add, forget };
}

module.exports = { createDeveloperFolderStore };
