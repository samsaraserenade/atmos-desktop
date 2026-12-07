'use strict';
/**
 * Atmos Files: a program's own icon and name (6 Dec 2026: "do application appimages and jars like this not contain
 * their icons? I was hoping applications could be an index of all your applications").
 *
 *   AppImage   an ELF whose bytes 8–10 are "AI" 2 (the type 2 runtime), its squashfs right after the ELF's section
 *              headers: read by unsquashfs (squashfs-tools) at that offset, never run. Its root's .desktop gives
 *              Name= and X-AppImage-Version=; its icon is .DirIcon (or the root's Icon= picture), links followed
 *              by hand, inside the image only.
 *   jar        a zip named .jar: read by bsdtar. META-INF/MANIFEST.MF gives Implementation-Title / Application-Name
 *              and Implementation-Version; its icon is the largest picture at its top level named icon, logo or
 *              favicon (or any one there when it has only one).
 *
 * Everything that reads inside the file runs in files-sandbox.cjs (the file bound read-only from the descriptor
 * that was checked, no network, nothing else of the system but /usr), as thumbnails do; the picture goes from the
 * reader straight into ffmpeg there and comes out a PNG. Names and versions are untrusted text: cleaned and cut short.
 */
const { constants: FS } = require('fs');
const posix = require('path').posix;
const { fsPath } = require('./files-paths.cjs');

const fail = (code, message) => Object.assign(new Error(message), { code });
const HEAD = 64;
const SQUASHFS_MAGIC = 'hsqs';
const PICTURE = /\.(png|svg|jpe?g|webp|xpm)$/i;
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩؜]/g;
const clean = (value, max = 80) => (typeof value === 'string' ? value.replace(UNSAFE, '').trim().slice(0, max) : '') || null;

/** Where an AppImage's squashfs starts (the end of its ELF's section headers), from its first 64 bytes; or null. */
function appImageOffset(head) {
  if (!Buffer.isBuffer(head) || head.length < HEAD) return null;
  if (head.readUInt32BE(0) !== 0x7f454c46 || head[4] !== 2 || head[5] !== 1) return null; // ELF64, little-endian
  if (head[8] !== 0x41 || head[9] !== 0x49 || head[10] !== 2) return null; // "AI", type 2
  const offset = Number(head.readBigUInt64LE(0x28)) + head.readUInt16LE(0x3a) * head.readUInt16LE(0x3c);
  return Number.isSafeInteger(offset) && offset > HEAD ? offset : null;
}

/**
 * The program `real` is, checked as thumbnails' input is (a regular file, opened without following a link):
 * { handle, stat, kind: 'appimage' | 'jar', offset? } (the caller closes the handle); ENOTPROGRAM otherwise.
 */
async function programCheck(fsp, real) {
  let handle;
  try { handle = await fsp.open(fsPath(real), FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK); } catch (error) {
    throw error.code === 'ELOOP' ? fail('ENOTFILE', 'A link') : error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < HEAD) throw fail('ENOTPROGRAM', 'Not a program');
    const head = Buffer.alloc(HEAD);
    await handle.read(head, 0, HEAD, 0);
    const offset = appImageOffset(head);
    if (offset !== null && offset + 4 <= stat.size) {
      const magic = Buffer.alloc(4);
      await handle.read(magic, 0, 4, offset);
      if (magic.toString('latin1') === SQUASHFS_MAGIC) return { handle, stat, kind: 'appimage', offset };
    }
    if (head.readUInt32BE(0) === 0x504b0304 && /\.jar$/i.test(real)) return { handle, stat, kind: 'jar' };
    throw fail('ENOTPROGRAM', 'Not a program');
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

// ── Reading inside (each a command for the sandbox: the file at /in/input) ──────────────────────────────────
const IN = '/in/input';
const squash = offset => ['unsquashfs', '-o', String(offset), '-processors', '1'];
const listCommand = checked => (checked.kind === 'appimage'
  ? [...squash(checked.offset), '-lls', '-max-depth', '1', IN]
  : ['bsdtar', '-tvf', IN]);
const catCommand = (checked, inside) => (checked.kind === 'appimage'
  ? [...squash(checked.offset), '-cat', IN, inside]
  : ['bsdtar', '-xOf', IN, inside]);
/** One file inside, straight into `ffmpeg` (its arguments, reading pipe:0), in one sandboxed shell. */
function iconCommand(checked, inside, ffmpeg) {
  return checked.kind === 'appimage'
    ? ['sh', '-c', `o=$1; p=$2; shift 2; unsquashfs -o "$o" -processors 1 -cat ${IN} "$p" 2>/dev/null | "$@"`, 'sh', String(checked.offset), inside, ...ffmpeg]
    : ['sh', '-c', `p=$1; shift; bsdtar -xOf ${IN} "$p" 2>/dev/null | "$@"`, 'sh', inside, ...ffmpeg];
}

/** unsquashfs -lls (its root) or bsdtar -tvf: [{ name, size, link }], names inside the image. */
function parseListing(kind, stdout) {
  const out = [];
  for (const line of String(stdout || '').split('\n')) {
    if (kind === 'appimage') {
      const match = /^(\S)\S*\s+\S+\s+(\d+)\s+\S+\s+\S+\s+squashfs-root\/(.+)$/.exec(line);
      if (!match) continue;
      const [name, link] = match[1] === 'l' ? match[3].split(' -> ') : [match[3], null];
      out.push({ name, size: Number(match[2]), link: link ?? null, file: match[1] === '-' });
    } else {
      // "-rw-r--r--  0 0      0    4086 Oct 16  2025 logo.png"
      const match = /^(\S)\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s+(.+)$/.exec(line);
      if (match) out.push({ name: match[3], size: Number(match[2]), link: null, file: match[1] === '-' });
    }
  }
  return out;
}

/** A .desktop's [Desktop Entry]: { name, icon, version }. */
function parseDesktop(text) {
  const out = {};
  let inEntry = false;
  for (const raw of String(text || '').split('\n').slice(0, 400)) {
    const line = raw.trim();
    if (line.startsWith('[')) { inEntry = line === '[Desktop Entry]'; continue; }
    if (!inEntry) continue;
    const match = /^(Name|Icon|X-AppImage-Version)=(.*)$/.exec(line);
    if (match && !(match[1] in out)) out[match[1]] = match[2];
  }
  return { name: clean(out.Name), icon: clean(out.Icon, 200), version: clean(out['X-AppImage-Version'], 40) };
}

/** A jar's MANIFEST.MF: { name, version } (lines continued by a leading space joined). */
function parseManifest(text) {
  const fields = {};
  for (const line of String(text || '').replace(/\r?\n /g, '').split(/\r?\n/).slice(0, 400)) {
    const match = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (match && !(match[1] in fields)) fields[match[1]] = match[2];
  }
  return { name: clean(fields['Application-Name'] || fields['Implementation-Title'] || fields['Specification-Title']), version: clean(fields['Implementation-Version'], 40) };
}

/** A link inside the image, followed (at most 4 deep, never out of it): the path it ends at, or null. */
function follow(entries, start) {
  let name = start;
  for (let hop = 0; hop < 4; hop++) {
    const entry = entries.find(item => item.name === name);
    if (!entry?.link) return name;
    const next = posix.normalize(entry.link.startsWith('/') ? entry.link.slice(1) : posix.join(posix.dirname(name), entry.link));
    if (!next || next.startsWith('..') || next.startsWith('/')) return null;
    name = next;
  }
  return null;
}

/** The picture inside to make the icon from: a path, or null. */
function chooseIcon(kind, entries, { icon = null } = {}) {
  if (kind === 'appimage') {
    if (entries.some(item => item.name === '.DirIcon')) return follow(entries, '.DirIcon');
    const named = icon && entries.find(item => PICTURE.test(item.name) && item.name.replace(PICTURE, '') === icon);
    return named ? follow(entries, named.name) : null;
  }
  const top = entries.filter(item => item.file && !item.name.includes('/') && PICTURE.test(item.name) && item.size > 0);
  const marked = top.filter(item => /icon|logo|favicon/i.test(item.name));
  // A favicon is the smallest of a jar's pictures, usually: an icon or logo first, the largest of them.
  const pick = [...marked].sort((a, b) => (/favicon/i.test(a.name) - /favicon/i.test(b.name)) || b.size - a.size)[0] || (top.length === 1 ? top[0] : null);
  return pick ? pick.name : null;
}

/**
 * A program's icon, name and version, read in `sandbox`: { png, name, version } (png null without an icon).
 * `ffmpeg(px)` is the picture's ffmpeg command reading pipe:0 (files-thumbs.cjs).
 */
async function readProgram(sandbox, checked, ffmpeg, { timeoutMs = 15000 } = {}) {
  const fd = checked.handle.fd;
  const run = (command, maxOutput = 256 * 1024) => sandbox.run(fd, command, { timeoutMs, maxOutput });
  const listed = await run(listCommand(checked));
  if (listed.error === 'EUNSUPPORTED' || listed.error === 'ESPAWN') return { unsupported: true };
  if (!listed.ok) return { png: null, name: null, version: null };
  const entries = parseListing(checked.kind, listed.stdout);
  let about = { name: null, version: null, icon: null };
  if (checked.kind === 'appimage') {
    const desktop = entries.find(item => item.name.endsWith('.desktop') && !item.name.includes('/'));
    const path = desktop && follow(entries, desktop.name);
    if (path) {
      const read = await run(catCommand(checked, path), 64 * 1024);
      if (read.ok) about = parseDesktop(read.stdout);
    }
  } else if (entries.some(item => item.name === 'META-INF/MANIFEST.MF')) {
    const read = await run(catCommand(checked, 'META-INF/MANIFEST.MF'), 64 * 1024);
    if (read.ok) about = { ...parseManifest(read.stdout), icon: null };
  }
  const inside = chooseIcon(checked.kind, entries, about);
  let png = null;
  if (inside) {
    const made = await run(iconCommand(checked, inside, ffmpeg), 4 * 1024 * 1024);
    if (made.ok && made.stdout?.length) png = made.stdout;
  }
  return { png, name: about.name, version: about.version };
}

module.exports = { appImageOffset, programCheck, listCommand, catCommand, iconCommand, parseListing, parseDesktop, parseManifest, follow, chooseIcon, readProgram };
