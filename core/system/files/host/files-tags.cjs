'use strict';
/**
 * Atmos Files' tags (docs/ATMOS_FILES.md, "Tags"): what a tag may be, and
 * reading and writing them on the files themselves.
 *
 * A file's tags live on the file, in its extended attribute `user.xdg.tags`
 * (KDE's convention: UTF-8, comma-separated), so they go with it through a
 * rename, a move on the same drive, `cp -a`, `rsync -X` and a backup, and
 * other programs can read them. The index (files-index-*.cjs) only mirrors
 * them, for search; the file's attribute is what's true.
 *
 * A tag: any words, lower case, single spaces, at most 64 characters, no
 * comma (the separator) or double quote (a search quotes a tag with spaces:
 * #"open world"), no control or direction characters, not starting
 * with '-' (a search's "not") or '#' (a search's "tag": "#racing" typed is
 * the tag "racing"). At most 64 tags a file.
 *
 * Attributes are read and written with the attr tools (getfattr, setfattr:
 * coreutils needs them, so every Arch system has them), never through a
 * shell. The main process opens the file itself (no link followed), checks
 * it's the one asked about, and hands the tool that descriptor: the tool
 * works on /proc/self/fd/3, so it can only ever touch that file, whatever
 * its name. The index's process asks about many files at once by path
 * (readMany), only to mirror what's there.
 */

const ATTR = 'user.xdg.tags';
const GETFATTR = '/usr/bin/getfattr';
const SETFATTR = '/usr/bin/setfattr';
const MAX_TAG = 64;            // characters a tag
const MAX_TAGS = 64;           // tags a file
const MAX_VALUE = 8192;        // bytes of an attribute read (64 tags of 64 characters fit)
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const DIRECTION = /[؜‎‏‪-‮⁦-⁩]/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** `text` as a tag (lower case, single spaces, a leading '#' dropped), or null if it can't be one. */
function cleanTag(text) {
  if (typeof text !== 'string' || text.length > MAX_TAG * 4) return null;
  let tag = text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  if (tag.startsWith('#')) tag = tag.slice(1).trim();
  if (!tag || tag.length > MAX_TAG || !tag.isWellFormed() || CONTROL.test(tag) || DIRECTION.test(tag)) return null;
  if (tag.includes(',') || tag.includes('"') || tag.startsWith('-') || tag.startsWith('#')) return null;
  return tag;
}

/** A list of tags: each cleaned (what can't be one dropped), once each, in order, at most `max`. */
function cleanTags(list, max = MAX_TAGS) {
  const out = [];
  for (const each of Array.isArray(list) ? list : []) {
    const tag = cleanTag(each);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

/** An attribute's value (bytes) as tags. Another program's (KDE's: any case, spaces) is cleaned the same way. */
const parseValue = bytes => cleanTags(Buffer.from(bytes).subarray(0, MAX_VALUE).toString('utf8').split(','));
/** Tags as an attribute's value, in hex for setfattr ("0x…": never read as text it could misunderstand). */
const hexValue = tags => `0x${Buffer.from(tags.join(','), 'utf8').toString('hex')}`;

/** A name as getfattr prints it (a byte string: backslash and unprintable bytes as \ooo) back to its bytes. */
const unescapeName = text => text.replace(/\\([0-7]{3})/g, (_whole, octal) => String.fromCharCode(parseInt(octal, 8) & 0xff));

/**
 * getfattr's dump (`--absolute-names -e hex`), as a byte string: Map(path (a byte string) → tags).
 * Each file's block is "# file: <path>", then "user.xdg.tags=0x<hex>"; files without one aren't there.
 */
function parseDump(text) {
  const out = new Map();
  let file = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('# file: ')) { file = unescapeName(line.slice(8)); continue; }
    if (file === null || !line.startsWith(`${ATTR}=`)) continue;
    const value = line.slice(ATTR.length + 1);
    if (/^0x([0-9a-fA-F]{2})*$/.test(value)) out.set(file, parseValue(Buffer.from(value.slice(2), 'hex')));
    file = null;
  }
  return out;
}

/** Whether a path (a byte string) can be handed to a tool as an argument: valid UTF-8 that comes back the same. */
function sayable(bytes) {
  const buffer = Buffer.from(bytes, 'latin1');
  const text = buffer.toString('utf8');
  return !text.includes('�') && Buffer.from(text, 'utf8').equals(buffer) && !text.startsWith('-');
}

/**
 * The tags of many files by path (byte strings), for the index: Map(path → tags) of those that have any.
 * One getfattr for them all (paths that can't be passed as text are left out). `execFileSync` is child_process's.
 */
function readMany(paths, { execFileSync }) {
  const asked = paths.filter(sayable);
  if (!asked.length) return new Map();
  let stdout;
  try {
    stdout = execFileSync(GETFATTR, ['--absolute-names', '-n', ATTR, '-e', 'hex', '--', ...asked.map(bytes => Buffer.from(bytes, 'latin1').toString('utf8'))], {
      stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024, timeout: 30_000, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    });
  } catch (error) {
    // 1: some had no tags (or were gone): what it printed is still right. Anything else: nothing known.
    if (error?.status !== 1 || !error.stdout) return new Map();
    stdout = error.stdout;
  }
  const wanted = new Set(asked);
  const found = parseDump(Buffer.from(stdout).toString('latin1'));
  for (const where of found.keys()) if (!wanted.has(where)) found.delete(where);
  return found;
}

/**
 * The same as readMany, asynchronously (the main process: "Tag everything inside", never blocking it), a
 * batch at a time: `execFile` is child_process's. Map(path → tags) of those that have any.
 */
async function readManyAsync(paths, { execFile, batch = 400 }) {
  const asked = paths.filter(sayable);
  const found = new Map();
  for (let at = 0; at < asked.length; at += batch) {
    const part = asked.slice(at, at + batch);
    const stdout = await new Promise(resolve => {
      execFile(GETFATTR, ['--absolute-names', '-n', ATTR, '-e', 'hex', '--', ...part.map(bytes => Buffer.from(bytes, 'latin1').toString('utf8'))], {
        encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 30_000, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      }, (error, out) => resolve(!error || error.code === 1 ? out : null));
    });
    if (!stdout) continue;
    const wanted = new Set(part);
    for (const [where, tags] of parseDump(Buffer.from(stdout).toString('latin1'))) if (wanted.has(where)) found.set(where, tags);
  }
  return found;
}

/**
 * Many files' tags written at once: `writes` [{ path, tags }] (cleaned lists), those with the same tags
 * together, one setfattr a batch (-h: a link at the end of a path isn't followed; the caller walked
 * without following any). Resolves the paths written ([] for a batch the tool refused).
 */
async function writeMany(writes, { execFile, batch = 200 }) {
  const groups = new Map();
  for (const { path: where, tags } of writes) {
    if (!sayable(where) || !tags.length) continue;
    const value = hexValue(tags);
    (groups.get(value) || groups.set(value, []).get(value)).push(where);
  }
  const done = [];
  for (const [value, paths] of groups) {
    for (let at = 0; at < paths.length; at += batch) {
      const part = paths.slice(at, at + batch);
      const ok = await new Promise(resolve => {
        execFile(SETFATTR, ['-h', '-n', ATTR, '-v', value, '--', ...part.map(bytes => Buffer.from(bytes, 'latin1').toString('utf8'))], {
          timeout: 30_000, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        }, error => resolve(!error));
      });
      if (ok) done.push(...part);
    }
  }
  return done;
}

/** What a tool's complaint means. */
function codeOf(stderr) {
  const text = String(stderr);
  if (/Operation not supported/i.test(text)) return 'ENOTSUP';
  if (/Permission denied|Operation not permitted/i.test(text)) return 'EACCES';
  if (/No space left|Disk quota/i.test(text)) return 'ENOSPC';
  if (/Read-only file system/i.test(text)) return 'EROFS';
  if (/Argument list too long|too large|Numerical result out of range/i.test(text)) return 'E2BIG';
  return 'EFAIL';
}

/**
 * One file's tags, through a descriptor the caller opened and checked: { read(fd), write(fd, tags) }.
 * `spawn` is child_process's; the tool gets the descriptor as its fd 3 and nothing else of ours.
 */
function createTagIo({ spawn }) {
  function run(tool, args, fd) {
    return new Promise(resolve => {
      let child;
      try {
        child = spawn(tool, [...args, '/proc/self/fd/3'], { stdio: ['ignore', 'pipe', 'pipe', fd], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
      } catch {
        resolve({ status: -1, stdout: Buffer.alloc(0), stderr: 'spawn' });
        return;
      }
      const out = [], err = [];
      let outBytes = 0;
      child.stdout.on('data', chunk => { if (outBytes < MAX_VALUE) { out.push(chunk); outBytes += chunk.length; } });
      child.stderr.on('data', chunk => { if (err.length < 16) err.push(chunk); });
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      child.once('error', () => { clearTimeout(timer); resolve({ status: -1, stdout: Buffer.alloc(0), stderr: 'spawn' }); });
      child.once('close', status => { clearTimeout(timer); resolve({ status, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString() }); });
    });
  }
  return {
    /** The file's tags ([] when it has none). */
    async read(fd) {
      const result = await run(GETFATTR, ['-n', ATTR, '--only-values'], fd);
      if (result.status === 0) return parseValue(result.stdout);
      if (/No such attribute|No data available/i.test(result.stderr)) return [];
      throw fail(codeOf(result.stderr), 'Its tags couldn’t be read');
    },
    /** The file's tags made `tags` (none: the attribute removed). */
    async write(fd, tags) {
      const clean = cleanTags(tags);
      const result = clean.length
        ? await run(SETFATTR, ['-n', ATTR, '-v', hexValue(clean)], fd)
        : await run(SETFATTR, ['-x', ATTR], fd);
      if (result.status === 0 || (!clean.length && /No such attribute|No data available/i.test(result.stderr))) return clean;
      throw fail(codeOf(result.stderr), 'Its tags couldn’t be written');
    },
  };
}

/** A file's tags changed by `add` and `remove` (both cleaned lists): the new list, or throws ETOOMANY past MAX_TAGS. */
function changed(current, { add = [], remove = [] } = {}) {
  const next = current.filter(tag => !remove.includes(tag));
  for (const tag of add) if (!next.includes(tag)) next.push(tag);
  if (next.length > MAX_TAGS) throw fail('ETOOMANY', 'Too many tags');
  return next;
}

module.exports = { ATTR, MAX_TAG, MAX_TAGS, cleanTag, cleanTags, parseValue, hexValue, unescapeName, parseDump, sayable, readMany, readManyAsync, writeMany, createTagIo, changed };
