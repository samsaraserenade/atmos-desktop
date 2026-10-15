'use strict';
/**
 * Atmos Files' drag and drop (docs/ATMOS_FILES.md, 0d), the main process's
 * side: what was dropped, checked here before anything is done with it.
 * The window never names the paths a drop acts on afterwards; it gets an id.
 *
 *   sources(owner, what, destination)
 *     `what`: { items: [{ path, id }] } for things dragged inside Files (each
 *     must still be the entry the window showed: its device and inode), or
 *     { uris: [...] } for a drop from another app (file:// URIs only: no
 *     other scheme, no host but localhost, no text). Each one: an absolute
 *     path, there now (not followed if it's a link), one Files may read and
 *     give away (never inside Atmos's own data or caches). One bad, none
 *     taken. `destination`: a folder Files may write in (or null for the
 *     Trash). Resolves { id, count, sameDevice }: `sameDevice` whether every
 *     one is on the destination's drive (a move then, by default).
 *   take(owner, id)  the checked sources and destination, once
 *     ({ sources, destination }), or EINVAL
 *
 * What's held goes after TTL_MS, or when another drop of that window's is
 * checked (MAX_HELD each).
 */
const path = require('path');
const { pathOfUri } = require('./files-places.cjs');

const posix = path.posix;
const MAX_DROPPED = 1000;   // things in one drop
const MAX_URI = 8192;       // characters in one URI
const TTL_MS = 2 * 60 * 1000;
const MAX_HELD = 4;         // drops checked and not yet acted on, per window
const fail = (code, message) => Object.assign(new Error(message), { code });

/** A dropped URI's path (bytes) if it is a file:// URI of an absolute local path; else null. */
function droppedPath(uri) {
  if (typeof uri !== 'string' || !uri || uri.length > MAX_URI || /[\s\u0000-\u001f\u007f]/.test(uri)) return null;
  const bytes = pathOfUri(uri);
  return bytes && bytes.startsWith('/') ? bytes : null;
}

/** The lines of a text/uri-list (comments and blank lines left out). */
function uriList(text) {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

function createDrops({ fsp, policy, paths, now = Date.now }) {
  const held = new Map(); // id -> { owner, sources, destination, made }
  let nextId = 1;

  // An entry named by its path: its parent resolved, the entry itself not followed; there now, and Files may give it.
  async function entryAt(bytes) {
    const asked = paths.pathFromIpc(paths.toIpc(bytes));
    if (asked === '/') throw fail('EACCES', 'Not that');
    const parent = await paths.realOf(fsp, posix.dirname(asked));
    const target = posix.join(parent, posix.basename(asked));
    const stat = await fsp.lstat(paths.fsPath(target));
    if (!policy.mayRead(target)) throw fail('EACCES', 'Atmos Files doesn’t open that');
    if (!policy.mayGive(target)) throw fail('ENOGIVE', 'What Atmos keeps stays where it is');
    return { target, stat };
  }

  async function sources(owner, what, destination) {
    const list = [];
    if (Array.isArray(what?.items)) {
      if (!what.items.length || what.items.length > MAX_DROPPED) throw fail('EINVAL', 'Nothing dropped');
      for (const item of what.items) {
        if (typeof item?.id !== 'string') throw fail('EINVAL', 'Not an item');
        const { target, stat } = await entryAt(paths.pathFromIpc(item.path));
        // The one the window showed, not something put in its place since.
        if (paths.identity(stat) !== item.id) throw fail('ECHANGED', 'It changed since');
        list.push({ target, stat });
      }
    } else if (Array.isArray(what?.uris)) {
      if (!what.uris.length || what.uris.length > MAX_DROPPED) throw fail('EINVAL', 'Nothing dropped');
      const found = what.uris.map(droppedPath);
      // A web address, text, any other scheme: the drop isn't taken.
      if (found.some(bytes => bytes === null)) throw fail('ENOTLOCAL', 'Only files on this computer can be dropped here');
      for (const bytes of found) list.push(await entryAt(bytes));
    } else {
      throw fail('EINVAL', 'Nothing dropped');
    }
    const seen = new Set();
    const unique = list.filter(({ target }) => !seen.has(target) && seen.add(target));
    let into = null, sameDevice = null;
    if (destination !== null) {
      into = await paths.resolveInto(fsp, policy, destination);
      const device = (await fsp.stat(paths.fsPath(into))).dev;
      sameDevice = unique.every(({ stat }) => stat.dev === device);
    }
    // Only a window's newest few are held.
    const mine = [...held].filter(([, record]) => record.owner === owner.key);
    for (const [key] of mine.slice(0, Math.max(0, mine.length - MAX_HELD + 1))) held.delete(key);
    for (const [key, record] of held) if (now() - record.made > TTL_MS) held.delete(key);
    const id = `d${nextId++}`;
    held.set(id, { owner: owner.key, sources: unique.map(({ target }) => target), destination: into, made: now() });
    return { id, count: unique.length, sameDevice };
  }

  function take(owner, id) {
    const record = held.get(id);
    if (!record || record.owner !== owner.key || now() - record.made > TTL_MS) throw fail('EINVAL', 'That drop has gone');
    held.delete(id);
    return { sources: record.sources, destination: record.destination };
  }

  return { sources, take };
}

module.exports = { MAX_DROPPED, droppedPath, uriList, createDrops };
