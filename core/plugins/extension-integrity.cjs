'use strict';
/**
 * File fingerprints for extensions.
 *
 * - Bundled extensions: the build writes resources/extensions/integrity.json
 *   (scripts/build/after-pack.cjs) and Core checks every bundled extension against
 *   it at startup. A mismatch means the installed files were changed after
 *   the build, and the extension is not loaded. Without a signed installer
 *   this is tamper-evident, not tamper-proof: someone who can rewrite the
 *   files can also rewrite integrity.json.
 * - Third-party extensions: approving one records a fingerprint of all of
 *   its files; any later change (code or permissions) needs approval again.
 *
 * Source files are hashed on every check. Dependency folders (node_modules)
 * can be large, so their hashes are cached by path, size and modification
 * time between launches.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const INTEGRITY_FILE = 'integrity.json';

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Files the OS or version control adds on its own; they are never served.
const IGNORED_NAMES = new Set(['.git', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
// What can be reached through symbolic links, at most: a folder of links to
// folders of links names more paths than any extension has files.
const MAX_LINKED = 20000;

/**
 * Relative paths (forward slashes) of every file under root, sorted. A
 * symbolic link that stays inside root is served as what it points to
 * (protocol-files.cjs), so it's listed as that, under its own name, and
 * its target's bytes are hashed for it. One pointing out of root, or
 * nowhere, is never served, and isn't listed; nor a folder link back to a
 * folder it's in (what it would serve is listed already, under its own name).
 */
function listFiles(root) {
  const out = [];
  const realRoot = fs.realpathSync(root);
  const above = new Set([realRoot]); // the real folders the walk is in, for links back to one
  let linked = 0;
  const walk = (dir, real, throughLink) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      let target = path.join(real, entry.name);
      let isDirectory = entry.isDirectory();
      let isFile = entry.isFile();
      let link = throughLink;
      if (entry.isSymbolicLink()) {
        try { target = fs.realpathSync(full); } catch { continue; }
        const inside = path.relative(realRoot, target);
        if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) continue;
        const stat = fs.statSync(target);
        isDirectory = stat.isDirectory();
        isFile = stat.isFile();
        link = true;
      }
      if (link && (isDirectory || isFile) && ++linked > MAX_LINKED) throw new Error(`more than ${MAX_LINKED} files and folders through symbolic links`);
      if (isDirectory && !above.has(target)) {
        above.add(target);
        walk(full, target, link);
        above.delete(target);
      } else if (isFile) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root, realRoot, false);
  return out.sort();
}

/**
 * A hasher with an optional persistent cache (`cacheFile` may be null: no
 * caching, e.g. at build time). A file's hash is taken from the cache only
 * while its size, modification and change times, inode and device are all
 * as they were when it was hashed: writing a file always moves its change
 * time, which no program can set back, so a same-size edit with its
 * modification time restored is hashed again.
 */
function createHasher(cacheFile = null, { known = null } = {}) {
  // `known`: full path → SHA-256 of files whose hashes were taken as they
  // were written (a package unpacked on a worker thread), not read again.
  let cache = {};
  let dirty = false;
  // Files hashed (or found in the cache) by this hasher: a pruning save
  // keeps only these.
  const seen = new Set();
  if (cacheFile) {
    try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) || {}; } catch { cache = {}; }
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = {};
  }

  function hashFile(full) {
    if (known?.has(full)) return known.get(full);
    if (!cacheFile) return sha256(fs.readFileSync(full));
    const stat = fs.statSync(full);
    const key = [stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino, stat.dev];
    const hit = cache[full];
    seen.add(full);
    if (Array.isArray(hit) && hit.length === key.length + 1 && key.every((value, i) => hit[i] === value)) return hit[key.length];
    const hash = sha256(fs.readFileSync(full));
    cache[full] = [...key, hash];
    dirty = true;
    return hash;
  }

  /**
   * { files: { rel: sha256 }, digest } for everything under root. `files`
   * has no prototype, so a file called "__proto__" is a key like any other
   * (a plain object would drop it, unhashed); the order is a plain
   * object's, so the digest of every other tree is as it was.
   */
  function hashTree(root) {
    const files = Object.create(null);
    for (const rel of listFiles(root)) files[rel] = hashFile(path.join(root, rel));
    const digest = sha256(Buffer.from(Object.entries(files).map(([rel, hash]) => `${rel}\0${hash}`).join('\n')));
    return { files, digest };
  }

  /**
   * Write the cache if it changed. `prune`: after a pass over every
   * extension, files this hasher never saw (removed, updated away) are
   * dropped from it.
   */
  function save({ prune = false } = {}) {
    if (!cacheFile) return;
    if (prune) {
      for (const full of Object.keys(cache)) {
        if (!seen.has(full)) { delete cache[full]; dirty = true; }
      }
    }
    if (!dirty) return;
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(`${cacheFile}.tmp`, JSON.stringify(cache));
      fs.renameSync(`${cacheFile}.tmp`, cacheFile);
      dirty = false;
    } catch (error) {
      console.warn('[extensions] could not save the fingerprint cache:', error.message);
    }
  }

  return { hashTree, save };
}

/** Write integrity.json for a bundled extensions folder (plugins/ and services/ inside). */
function writeIntegrityList(extensionsRoot) {
  const hasher = createHasher(null);
  const extensions = {};
  for (const kind of ['plugins', 'services']) {
    const kindRoot = path.join(extensionsRoot, kind);
    if (!fs.existsSync(kindRoot)) continue;
    for (const entry of fs.readdirSync(kindRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      extensions[`${kind}/${entry.name}`] = hasher.hashTree(path.join(kindRoot, entry.name)).files;
    }
  }
  const list = { version: 1, algorithm: 'sha256', createdAt: new Date().toISOString(), extensions };
  fs.writeFileSync(path.join(extensionsRoot, INTEGRITY_FILE), JSON.stringify(list, null, 1));
  return list;
}

function readIntegrityList(extensionsRoot) {
  const file = path.join(extensionsRoot, INTEGRITY_FILE);
  if (!fs.existsSync(file)) return null;
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (list?.version !== 1 || list.algorithm !== 'sha256' || typeof list.extensions !== 'object') {
    throw new Error('integrity.json has an unsupported format');
  }
  return list;
}

/** Compare a tree's hashes with the expected ones. Returns a short reason, or null when they match. */
function compareFiles(actual, expected) {
  if (!expected) return 'not listed in integrity.json';
  // Their own keys only: "constructor" is in every plain object.
  const has = (files, rel) => Object.prototype.hasOwnProperty.call(files, rel);
  const added = Object.keys(actual).filter(rel => !has(expected, rel));
  const removed = Object.keys(expected).filter(rel => !has(actual, rel));
  const changed = Object.keys(actual).filter(rel => has(expected, rel) && actual[rel] !== expected[rel]);
  const describe = (label, items) => (items.length ? `${label} ${items.slice(0, 3).join(', ')}${items.length > 3 ? ` and ${items.length - 3} more` : ''}` : null);
  return [describe('changed', changed), describe('added', added), describe('missing', removed)].filter(Boolean).join('; ') || null;
}

module.exports = { sha256, createHasher, writeIntegrityList, readIntegrityList, compareFiles, listFiles, IGNORED_NAMES };
