'use strict';
/**
 * Atmos Files' copy and move (docs/ATMOS_FILES.md), one transfer
 * at a time, each in two steps: plan (what goes where, and what's in the
 * way) and run (with the answers for what's in the way).
 *
 *   move on one drive    a rename: the same files, instantly
 *   copy                 `cp -a --reflink=auto --update=none-fail -T`
 *                        (execFile, never a shell): modes, times, links and
 *                        extended attributes kept, a symlink copied as a link,
 *                        a reflink where the file system has them; never
 *                        over something
 *   move to another drive copied as above, then the originals to the Trash
 *                        (never deleted), only if the copy had no error
 *
 * Onto FAT, exFAT or NTFS (the destination's file system from the mount
 * table): `cp -R --no-dereference --preserve=timestamps` instead of -a, as
 * those keep no Unix modes, owners or extended attributes, and cp -a would
 * report each one it couldn't keep as an error.
 *
 * A copy is made under a hidden name (.atmos-copy-….part) and gets its own
 * once it's whole, so a cut-off file never passes for the real one (a full
 * disk, a drive pulled out, cancel). Of a file nothing is left then; a folder
 * that couldn't be copied whole stays, as "name (incomplete)", and goes to
 * the Trash when cancelled.
 *
 * Onto a drive you can pull out, it's done once the drive has written it (cp
 * ends when it's in memory): `flush` waits for that, and only then do a move's
 * originals go to the Trash.
 *
 * In the way: skip, keep both ("name (2).txt"), or replace (what's there
 * goes to the Trash, once its copy is whole). Progress is the bytes cp has
 * written (/proc/<pid>/io wchar) against what the plan counted; cancel stops
 * cp. A folder into itself is refused.
 *
 * cp is given paths as text: an item whose own path isn't UTF-8 can be
 * renamed, moved on its drive and trashed, not copied (ENOUTF8). Names
 * inside a folder being copied may be anything (cp reads those itself).
 */
const path = require('path');
const { randomBytes } = require('crypto');
const { fsPath, fromBuffer, textOf, isInside, identity, renameNoReplace } = require('./files-paths.cjs');

const posix = path.posix;
const MAX_ITEMS = 10000;          // in one paste
const MAX_COUNTED = 1000000;      // entries walked to count a plan's bytes
const PROGRESS_MS = 250;
const PLAN_TTL_MS = 10 * 60 * 1000;
// File systems without Unix permissions, owners or (user) extended attributes.
const GENTLE_TYPES = new Set(['vfat', 'msdos', 'exfat', 'ntfs', 'ntfs3', 'fuseblk']);
const FULL_FLAGS = Object.freeze(['-a', '--reflink=auto', '--update=none-fail', '-T', '--']);
const GENTLE_FLAGS = Object.freeze(['-R', '--no-dereference', '--preserve=timestamps', '--reflink=auto', '--update=none-fail', '-T', '--']);
/** cp's flags for a destination of file system `fsType`. */
const copyFlags = fsType => (GENTLE_TYPES.has(fsType) ? GENTLE_FLAGS : FULL_FLAGS);
const fail = (code, message) => Object.assign(new Error(message), { code });

/** "name (2).ext", "name (3).ext", … for a file; "name (2)" for a folder (or a dotfile, a name without an extension). */
function numbered(name, n, folder) {
  const dot = folder ? -1 : name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const suffix = ` (${n})`;
  let end = Math.max(0, Math.min(stem.length, 255 - suffix.length - ext.length));
  // Cut between characters, never inside one (a name's bytes: 10xxxxxx goes on from the one before).
  if (textOf(name) !== null) while (end && end < stem.length && (stem.charCodeAt(end) & 0xc0) === 0x80) end--;
  return stem.slice(0, end) + suffix + ext;
}

/** The wchar line of /proc/<pid>/io, or null. */
function wcharOf(text) {
  const match = /^wchar:\s*(\d+)$/m.exec(String(text || ''));
  return match ? Number(match[1]) : null;
}

/**
 * createTransfers({ fsp, spawn, policy, paths, trash, procIo, fsTypeOf,
 * setTimer, clearTimer, now }): `paths` is files-paths.cjs (resolveRead,
 * resolveInto, resolveChange); `trash` files-trash.cjs's; `spawn` as
 * child_process.spawn; `procIo(pid)` /proc/<pid>/io's text; `fsTypeOf(real)`
 * the file system a real path is on (the mount table's), or null;
 * `flush(into, begun)` waits until all of it is written, for a drive that can
 * be pulled out (begun() called first), or throws EUNWRITTEN.
 */
function createTransfers({ fsp, spawn, policy, paths, trash, procIo, fsTypeOf = () => null, flush = async () => {}, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  const plans = new Map(); // id -> plan
  let nextId = 1;
  let running = null;      // { plan, child, cancelled }
  const queue = [];

  const lstatOrNull = async where => {
    try { return await fsp.lstat(fsPath(where)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };

  // Files and bytes under an entry, symlinks not followed, capped, until `stopped()`.
  async function count(root, stopped = () => false) {
    let files = 0, bytes = 0, walked = 0;
    const stack = [root];
    while (stack.length && walked < MAX_COUNTED && !stopped()) {
      const where = stack.pop();
      walked++;
      const stat = await lstatOrNull(where);
      if (!stat) continue;
      if (stat.isDirectory()) {
        let names = [];
        try { names = await fsp.readdir(fsPath(where), { encoding: 'buffer' }); } catch { /* unreadable: cp says */ }
        for (const name of names) stack.push(posix.join(where, fromBuffer(name)));
      } else {
        files++;
        if (stat.isFile()) bytes += stat.size;
      }
    }
    return { files, bytes };
  }

  /**
   * What a paste of `sources` into `destination` would do: { id, mode,
   * items: [{ from, to, name, folder, conflict }] }. mode 'copy' or 'move'.
   */
  async function plan(owner, sources, destination, mode) {
    if (mode !== 'copy' && mode !== 'move') throw fail('EINVAL', 'Copy or move');
    if (!Array.isArray(sources) || !sources.length || sources.length > MAX_ITEMS) throw fail('EINVAL', 'Nothing to paste');
    const into = await paths.resolveInto(fsp, policy, destination);
    const intoStat = await fsp.stat(fsPath(into));
    const items = [];
    const names = new Set();
    for (const source of sources) {
      // A move changes the source (it must be Files' to change); a copy only reads it, the entry itself (a link stays a link).
      const { target: from, stat } = mode === 'move'
        ? await paths.resolveChange(fsp, policy, source)
        : await readEntry(source);
      const name = posix.basename(from);
      if (names.has(name)) throw fail('EINVAL', 'Two things of the same name');
      names.add(name);
      const folder = stat.isDirectory();
      if (folder && isInside(into, from)) throw fail('EINVAL', 'A folder can’t go inside itself');
      const to = posix.join(into, name);
      if (to === from && mode === 'move') continue;
      const there = await lstatOrNull(to);
      items.push({ from, to, name, folder, conflict: !!there, same: to === from, id: identity(stat), device: stat.dev, size: stat.size });
    }
    const id = String(nextId++);
    const record = { id, owner: owner.key, mode, into, intoDevice: intoStat.dev, items, made: now() };
    plans.set(id, record);
    for (const [key, old] of plans) if (now() - old.made > PLAN_TTL_MS) plans.delete(key);
    return { id, mode, items: items.map(({ from, to, name, folder, conflict, same }) => ({ from, to, name, folder, conflict: conflict && !same })) };
  }

  // A copy's source: its parent's real path, the entry lstat'ed (not followed); readable by the policy.
  async function readEntry(source) {
    const asked = paths.pathFromIpc(source);
    const parent = (await paths.resolveRead(fsp, policy, posix.dirname(asked))).real;
    const from = posix.join(parent, posix.basename(asked));
    if (!policy.mayRead(from)) throw fail('EACCES', 'Atmos Files doesn’t open that');
    // What Atmos keeps (its data, its caches) isn't copied out by Files.
    if (policy.mayGive && !policy.mayGive(from)) throw fail('ENOGIVE', 'What Atmos keeps stays where it is');
    return { target: from, stat: await fsp.lstat(fsPath(from)) };
  }

  async function freeName(into, name, folder) {
    for (let n = 2; n < 1000; n++) {
      const candidate = numbered(name, n, folder);
      if (!await lstatOrNull(posix.join(into, candidate))) return candidate;
    }
    throw fail('EEXIST', 'No free name');
  }

  // A whole copy given its name; if something took it meanwhile, "name (2)", never over it. Its path.
  async function place(part, to, folder) {
    try { await renameNoReplace(fsp, part, to, { folder }); return to; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const beside = posix.join(posix.dirname(to), await freeName(posix.dirname(to), posix.basename(to), folder));
    await renameNoReplace(fsp, part, beside, { folder });
    return beside;
  }

  // What cp made of an item it didn't finish: a file's is deleted (Files' own, never whole; the original is
  // where it was), a folder's named for what it is. The folder's path, or null.
  async function unfinished(part, item, cancelled) {
    const stat = await lstatOrNull(part).catch(() => null);
    if (!stat) return null;
    if (!stat.isDirectory()) { await fsp.unlink(fsPath(part)).catch(() => {}); return null; }
    const mark = ' (incomplete)';
    const name = item.name.length + mark.length > 255 ? 'Copy' + mark : item.name + mark;
    const kept = await place(part, posix.join(posix.dirname(part), name), true).catch(() => part);
    if (!cancelled) return kept;
    await trash.trash(kept, stat).catch(() => {});
    return null;
  }

  // Whether `into`'s drive has no room for the `bytes` still to come.
  async function isFull(into, bytes) {
    try { const { bavail, bsize } = await fsp.statfs(fsPath(into)); return bavail * bsize < bytes; } catch { return false; }
  }

  // cp -a for one item: resolves { ok, code } (code: cp's exit status); progress(bytes written so far).
  function copyOne(job, from, to, progress) {
    return new Promise(resolve => {
      if (job.cancelled) { resolve({ ok: false, code: 'ECANCELED' }); return; } // before cp began
      if (textOf(from) === null || textOf(to) === null) { resolve({ ok: false, code: 'ENOUTF8' }); return; }
      const args = [...copyFlags(fsTypeOf(posix.dirname(to))), textOf(from), textOf(to)];
      let child;
      try {
        child = spawn('cp', args, { stdio: ['ignore', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
      } catch {
        resolve({ ok: false, code: 'ESPAWN' });
        return;
      }
      job.child = child;
      let timer = null;
      const poll = () => {
        const written = wcharOf(procIo(child.pid));
        if (written !== null) progress(written);
        timer = setTimer(poll, PROGRESS_MS);
      };
      timer = setTimer(poll, PROGRESS_MS);
      child.once('error', () => { clearTimer(timer); job.child = null; resolve({ ok: false, code: 'ESPAWN' }); });
      child.once('close', status => {
        clearTimer(timer);
        job.child = null;
        resolve({ ok: status === 0, code: status === 0 ? null : job.cancelled ? 'ECANCELED' : 'ECOPY' });
      });
    });
  }

  /**
   * Runs plan `id` with `answers` for what's in the way: { all?: 'skip' |
   * 'keep-both' | 'replace', each?: { [to]: … } } (unanswered: skip).
   * `onProgress({ done, total, item })`. Resolves { results, journal }:
   * per item { from, to, ok, code }, and the undo entry (or null).
   */
  function run(owner, id, answers = {}, onProgress = () => {}) {
    const record = plans.get(id);
    if (!record || record.owner !== owner.key) return Promise.reject(fail('EINVAL', 'That paste has gone'));
    plans.delete(id);
    return new Promise((resolve, reject) => {
      queue.push({ record, answers, onProgress, resolve, reject, cancelled: false, child: null });
      if (!running) void next();
    });
  }

  async function next() {
    const job = queue.shift();
    if (!job) { running = null; return; }
    running = job;
    try { job.resolve(await execute(job)); } catch (error) { job.reject(error); }
    void next();
  }

  async function execute(job) {
    const { record, answers, onProgress } = job;
    const results = [];
    const done = [];        // journal items
    const across = [];      // moved to another drive: the originals still to go to the Trash
    const total = { bytes: 0 };
    const counted = new Map();
    for (const item of record.items) {
      const sameDrive = record.mode === 'move' && item.device === record.intoDevice;
      const size = item.folder && !sameDrive ? (await count(item.from, () => job.cancelled)).bytes : sameDrive ? 0 : item.size;
      counted.set(item, size);
      total.bytes += size;
    }
    let finished = 0;
    // Each item's bytes count once it's done with, however it ended (copied, skipped, failed), so the bar ends full.
    const credited = new Set();
    const credit = item => { if (!credited.has(item)) { credited.add(item); finished += counted.get(item); } };
    const report = (item, current = 0) => onProgress({ done: Math.min(total.bytes, finished + current), total: total.bytes, item: item.name });
    for (const item of record.items) {
      if (job.cancelled) { results.push({ from: item.from, to: item.to, ok: false, code: 'ECANCELED' }); continue; }
      let to = item.to;
      let replaced = null; // what was there, in the Trash
      let madeId = null;   // the copy made
      let part = null;     // the copy while it's being made
      try {
        const answer = answers.each?.[item.to] || answers.all || 'skip';
        const there = await lstatOrNull(to);
        const replacing = !!there && !item.same && answer === 'replace';
        if (item.same) {
          // A copy onto itself (a move onto itself was left out by the plan): beside it, as "name (2)".
          to = posix.join(record.into, await freeName(record.into, item.name, item.folder));
        } else if (there) {
          if (answer === 'keep-both') to = posix.join(record.into, await freeName(record.into, item.name, item.folder));
          else if (answer === 'replace') {
            // The source checked first, and never inside what would go to the Trash (x/x moved out over x).
            if (isInside(item.from, to)) throw fail('EINSIDE', 'It\u2019s inside the folder it would replace');
            if (identity(await fsp.lstat(fsPath(item.from))) !== item.id) throw fail('ECHANGED', 'It changed since');
            if (!policy.mayChange(to)) throw fail('EACCES', 'Atmos Files doesn\u2019t change that');
          } else {
            results.push({ from: item.from, to, ok: false, code: 'SKIPPED' });
            credit(item);
            report(item);
            continue;
          }
        }
        const fromStat = await fsp.lstat(fsPath(item.from));
        if (identity(fromStat) !== item.id) throw fail('ECHANGED', 'It changed since');
        if (record.mode === 'move' && fromStat.dev === record.intoDevice) {
          if (replacing) replaced = await trash.trash(to, there);
          await renameNoReplace(fsp, item.from, to, { folder: fromStat.isDirectory() });
          done.push({ kind: 'move', from: item.from, to, id: item.id, replaced });
          results.push({ from: item.from, to, ok: true });
          continue;
        }
        const folder = fromStat.isDirectory();
        part = posix.join(record.into, `.atmos-copy-${randomBytes(6).toString('hex')}.part`);
        const copied = await copyOne(job, item.from, part, written => report(item, Math.min(written, counted.get(item))));
        credit(item);
        const made = await lstatOrNull(part);
        // Every byte there and cp still not happy: its date or permissions, on a drive that keeps none. The copy is good.
        const bare = copied.code === 'ECOPY' && !!made?.isFile() && fromStat.isFile() && made.size === fromStat.size;
        if (!copied.ok && !bare) {
          const cancelled = copied.code === 'ECANCELED';
          const full = copied.code === 'ECOPY' && await isFull(record.into, Math.max(1, counted.get(item) - (folder ? (await count(part)).bytes : made?.size || 0)));
          const kept = await unfinished(part, item, cancelled);
          part = null;
          if (kept) done.push({ kind: 'copy', to: kept, id: identity(await fsp.lstat(fsPath(kept))), replaced: null });
          results.push({ from: item.from, to: kept || to, ok: false, code: full ? 'ENOSPC' : kept ? 'EPARTIAL' : copied.code, partial: !!kept });
          continue;
        }
        if (replacing) {
          // What you said to replace, and nothing that came there since.
          const now = await lstatOrNull(to);
          if (now && identity(now) === identity(there)) replaced = await trash.trash(to, now);
        }
        to = await place(part, to, folder);
        part = null;
        madeId = identity(await fsp.lstat(fsPath(to)));
        if (bare) {
          // Said, and a move keeps the original.
          done.push({ kind: 'copy', to, id: madeId, replaced });
          results.push({ from: item.from, to, ok: false, code: 'EBARE' });
          continue;
        }
        if (record.mode === 'move') {
          const entry = { kind: 'copy', to, id: madeId, replaced };
          const result = { from: item.from, to, ok: true };
          done.push(entry);
          results.push(result);
          across.push({ item, fromStat, entry, result });
          report(item);
          continue;
        } else {
          done.push({ kind: 'copy', to, id: madeId, replaced });
        }
        results.push({ from: item.from, to, ok: true });
      } catch (error) {
        if (part) await unfinished(part, item, true);
        // What it did before it failed can still be undone.
        if (madeId) done.push({ kind: 'copy', to, id: madeId, replaced });
        else if (replaced) done.push({ kind: 'replaced', replaced });
        results.push({ from: item.from, to: item.to, ok: false, code: error.code || 'EFAIL' });
        credit(item);
      }
      report(item);
    }
    let unwritten = null;
    if (done.length) {
      try { await flush(record.into, () => onProgress({ done: total.bytes, total: total.bytes, item: '', finishing: true })); } catch (error) { unwritten = error.code || 'EUNWRITTEN'; }
    }
    if (unwritten) for (const result of results) if (result.ok) Object.assign(result, { ok: false, code: unwritten });
    if (!unwritten) {
      for (const { item, fromStat, entry, result } of across) {
        try {
          Object.assign(entry, { kind: 'move-across', from: item.from, trashed: await trash.trash(item.from, fromStat) });
        } catch (error) { Object.assign(result, { to: item.to, ok: false, code: error.code || 'EFAIL' }); } // the copy stays, and can be undone
      }
    }
    return { results, journal: journalEntry(done) };
  }

  // One undo entry for the whole paste, each item with its own kind (files-journal.cjs).
  const journalEntry = done => (done.length ? { items: done } : null);

  return {
    plan,
    run,
    /** Stops `owner`'s running or queued transfers; cp is ended (its pid, never a pattern). */
    cancel(owner) {
      for (const job of queue) if (job.record.owner === owner.key) job.cancelled = true;
      if (running && running.record.owner === owner.key) {
        running.cancelled = true;
        try { running.child?.kill('SIGTERM'); } catch { /* gone */ }
      }
    },
    forget(owner) {
      for (const [key, record] of plans) if (record.owner === owner.key) plans.delete(key);
    },
    busy: () => !!running,
  };
}

module.exports = { numbered, wcharOf, createTransfers };
