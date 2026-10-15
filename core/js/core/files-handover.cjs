'use strict';
/**
 * Files opened in Atmos Files handed to the Atmos app that opens their type
 * (docs/ATMOS_FILES.md; SDK 1.9 "opens", atmos.files.onOpen). Generic: an
 * official extension declares the types in its manifest's permissions
 * ("opens": ["audio/*"]); Audio Player is the first. main.js wires it; the
 * Files window alone reaches it (files:play-audio, behind _filesHandle).
 *
 *   1. the files checked (files-host.cjs checkAudio: each one's first bytes,
 *      at most 1,000, the others skipped; the opened one must pass), and
 *      each one's real name: one of the extensions the app serves
 *      (audio-types.mjs), else skipped (EUNSERVED)
 *   2. the extension that declares the type, installed, official, on and
 *      running; else why not ('none' | 'disabled' | 'not-running')
 *   3. exactly those of a type it declares granted to its main.cjs
 *      (extension-host.cjs grantOpened: real paths and inodes, in memory);
 *      with audio, each folder's album cover (files-host.cjs folderCover:
 *      fixed names, an image by its content, not a link, pinned by device
 *      and inode) granted with its songs, and gone when they are
 *      (grantOpened's `of`): that one file, never the folder
 *   4. handed to it (the relay's main-only "open"); not taken: let go again
 *
 * createHandover({ entries, isEnabled, isActive, setEnabled, host, deliver,
 * checkAudio, folderCover }) — `entries()` the installed extensions ({ kind,
 * id, tier, manifest }); `host` the extension host (grantOpened,
 * releaseOpened), or a function giving it (it's made later than this);
 * `deliver(ref, payload)` the relay's; `folderCover(dir)` the cover in a
 * songs' folder ({ path, dev, ino, type } or null).
 */
const path = require('path');
const { normalizePermissions, opensType } = require('./extension-permissions.cjs');
const { AUDIO_TYPES } = require('../files/audio-types.mjs');
const { mayOpenFiles } = require('../sdk/extension-tiers.mjs');

const MAX_COVER_FOLDERS = 64; // folders looked in for covers in one hand-over

/**
 * Whether the app that opens audio serves a file: its real name (what it's
 * handed; a link's own name may say otherwise) ends in one of the one
 * list's extensions (audio-types.mjs), as Audio Player's media provider
 * checks. One it wouldn't serve is never queued only to fail there.
 */
const servedAudio = file => Object.hasOwn(AUDIO_TYPES, path.posix.extname(String(file.name || '')).slice(1).toLowerCase());

const refOf = entry => `${entry.kind}:${entry.id}`;
const nameOf = entry => {
  const declared = entry.manifest?.displayName;
  return typeof declared === 'string' && declared.trim() ? declared.trim().slice(0, 80) : String(entry.id);
};
// What an extension opens: only an official one's (system or first-party: extension-tiers.mjs, the rule every "opens" gate uses).
const opensOf = entry => {
  if (!mayOpenFiles(entry.tier)) return [];
  try { return normalizePermissions(entry.manifest?.permissions).opens; } catch { return []; }
};

function createHandover({ entries, isEnabled, isActive, setEnabled, host: hostOrGet, deliver, checkAudio, folderCover = async () => null }) {
  const hostNow = () => (typeof hostOrGet === 'function' ? hostOrGet() : hostOrGet);
  /** The official extensions installed that open `type`: [{ ref, kind, id, name, opens, enabled, active }], by name. */
  function openersOf(type) {
    const out = [];
    for (const entry of entries()) {
      const opens = opensOf(entry);
      if (!opensType(opens, type)) continue;
      out.push({ ref: refOf(entry), kind: entry.kind, id: entry.id, name: nameOf(entry), opens, enabled: isEnabled(entry.kind, entry.id), active: isActive(entry) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The audio files among `paths` (the opened one first) to the app that
   * opens audio: { ok: true, app, played, skipped } or { ok: false, why:
   * 'not-audio' | 'unserved' (with the real `name`) | 'none' | 'disabled' |
   * 'not-running' | 'refused', app?, skipped }.
   */
  async function playAudio(paths) {
    const { files: checked, skipped, firstOk } = await checkAudio(paths);
    if (!checked.length || !firstOk) return { ok: false, why: 'not-audio', skipped };
    const openers = openersOf(checked[0].type);
    // Audio by its content, but a name the app wouldn't serve: left out, said (EUNSERVED); the opened one, nothing plays.
    const files = checked.filter(servedAudio);
    if (files.length < checked.length) skipped.EUNSERVED = (skipped.EUNSERVED || 0) + checked.length - files.length;
    if (files[0] !== checked[0]) {
      const app = openers[0] ? { ref: openers[0].ref, name: openers[0].name } : null;
      return { ok: false, why: 'unserved', ...(app ? { app } : {}), name: checked[0].name, skipped };
    }
    const live = openers.find(item => item.active && item.enabled);
    if (!live) {
      const off = openers.find(item => !item.enabled);
      if (off) return { ok: false, why: 'disabled', app: { ref: off.ref, name: off.name }, skipped };
      if (openers.length) return { ok: false, why: 'not-running', app: { ref: openers[0].ref, name: openers[0].name }, skipped };
      return { ok: false, why: 'none', skipped };
    }
    // Only those of a type it declares.
    const handed = files.filter(file => opensType(live.opens, file.type));
    if (handed.length < files.length) skipped.ETYPE = (skipped.ETYPE || 0) + files.length - handed.length;
    const app = { ref: live.ref, name: live.name };
    const host = hostNow();
    // Each folder's cover, with the songs of that folder: granted with them, gone with them.
    const covers = new Map(); // folder -> cover | null
    for (const file of handed) {
      const dir = path.posix.dirname(file.path);
      if (covers.has(dir) || covers.size >= MAX_COVER_FOLDERS) continue;
      covers.set(dir, await folderCover(dir).catch(() => null));
    }
    const coverOf = file => covers.get(path.posix.dirname(file.path)) || null;
    const grants = handed.map(({ path: where, dev, ino }) => ({ path: where, dev, ino }));
    for (const [dir, cover] of covers) {
      if (cover) grants.push({ path: cover.path, dev: cover.dev, ino: cover.ino, of: handed.filter(file => path.posix.dirname(file.path) === dir).map(file => file.path) });
    }
    if (!host?.grantOpened(live.ref, grants)) return { ok: false, why: 'not-running', app, skipped };
    let answer;
    try {
      answer = await deliver(live.ref, { files: handed.map(file => ({ path: file.path, name: file.name, type: file.type, cover: coverOf(file) ? { path: coverOf(file).path, type: coverOf(file).type } : null })) });
    } catch {
      host.releaseOpened(live.ref, handed.map(file => file.path));
      return { ok: false, why: 'not-running', app, skipped };
    }
    if (answer?.handled !== true) {
      host.releaseOpened(live.ref, handed.map(file => file.path));
      return { ok: false, why: 'refused', app, skipped };
    }
    return { ok: true, app, played: handed.length, skipped };
  }

  /**
   * Files' "Switch it on": only an installed official extension that
   * declares "opens", switched off; it starts at the next restart (never
   * started here). { on, restart }.
   */
  function switchOn(ref) {
    const entry = entries().find(item => refOf(item) === ref);
    if (!entry || !opensOf(entry).length) throw Object.assign(new Error('Not an app that opens files'), { code: 'EINVAL' });
    if (isEnabled(entry.kind, entry.id)) return { on: true, restart: !isActive(entry) };
    setEnabled(entry.kind, entry.id, true);
    return { on: true, restart: true };
  }

  return { openersOf, playAudio, switchOn };
}

module.exports = { createHandover };
