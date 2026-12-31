'use strict';
/**
 * Atmos Files' places (docs/ATMOS_FILES.md): the sidebar's
 * folders, drives and bookmarks. Pure: the host reads the files and hands
 * their text here (files-host.cjs). Paths are byte strings (files-paths.cjs).
 *
 *   userDirs      your folders, from ~/.config/user-dirs.dirs (XDG user
 *                 dirs), else the usual names; a folder set to your home
 *                 itself is switched off there, and left out
 *   drives        real file systems mounted for you (/proc/self/mountinfo):
 *                 under /run/media/<you>, /media and /mnt, and other block
 *                 devices' mounts; not /, /boot, /efi, your home, nor
 *                 bind mounts of something already listed
 *   bookmarks     ~/.config/gtk-3.0/bookmarks, the file GTK's (and GTK 4's)
 *                 file dialogs read too: "file:///path Label" lines. Other
 *                 lines (sftp://… from Nautilus) are kept as they are.
 */
const path = require('path');

const posix = path.posix;
const USER_DIRS = Object.freeze([
  ['desktop', 'XDG_DESKTOP_DIR', 'Desktop'],
  ['documents', 'XDG_DOCUMENTS_DIR', 'Documents'],
  ['downloads', 'XDG_DOWNLOAD_DIR', 'Downloads'],
  ['pictures', 'XDG_PICTURES_DIR', 'Pictures'],
  ['videos', 'XDG_VIDEOS_DIR', 'Videos'],
  ['music', 'XDG_MUSIC_DIR', 'Music'],
]);
const MAX_BOOKMARKS = 200;
const MAX_LABEL = 256;

/**
 * Your folders: [{ id, label, path }] in the sidebar's order. `text`:
 * user-dirs.dirs (byte string) or null. `home`: a byte string.
 */
function userDirs({ home, text = null }) {
  const set = new Map();
  for (const line of String(text || '').split('\n')) {
    const match = /^\s*(XDG_[A-Z]+_DIR)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(line);
    if (!match) continue;
    let value = match[2].replace(/\\(.)/g, '$1');
    if (value === '$HOME' || value.startsWith('$HOME/')) value = home + value.slice(5);
    else if (!value.startsWith('/')) continue;
    set.set(match[1], posix.normalize(value).replace(/(.)\/$/, '$1'));
  }
  const out = [];
  for (const [id, key, label] of USER_DIRS) {
    const where = set.has(key) ? set.get(key) : posix.join(home, label);
    if (where === home || where === posix.normalize(`${home}/`)) continue;
    out.push({ id, label, path: where });
  }
  return out;
}

// \040 and the like: a space, tab, newline or backslash in a mount's path.
const unescapeMount = field => field.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));

/** /proc/self/mountinfo's lines (a byte string): [{ mountPoint, root, fsType, source, readOnly }]. */
function parseMountinfo(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const fields = line.split(' ');
    const dash = fields.indexOf('-');
    if (dash < 6 || fields.length < dash + 3) continue;
    out.push({ readOnly: fields[5].split(',').includes('ro'), root: unescapeMount(fields[3]), mountPoint: unescapeMount(fields[4]), fsType: fields[dash + 1], source: unescapeMount(fields[dash + 2]) });
  }
  return out;
}

const DISK_TYPES = new Set(['ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'f2fs', 'zfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'iso9660', 'udf', 'hfsplus', 'bcachefs']);
const NETWORK_TYPES = new Set(['nfs', 'nfs4', 'cifs', 'smb3']);
const SYSTEM = Object.freeze(['/boot', '/efi', '/proc', '/sys', '/dev', '/run', '/var', '/usr', '/etc', '/opt', '/srv', '/snap', '/tmp', '/root', '/nix']);
const inside = (child, parent) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}/`);

/**
 * The drives to show: [{ id, label, path, fsType }]. `mounts` from
 * parseMountinfo; `home` and `user` say whose they are.
 */
function drives(mounts, { home, user }) {
  const userMedia = [`/run/media/${user}`, `/media/${user}`, '/media', '/mnt'];
  const seen = new Set();
  const out = [];
  for (const mount of mounts) {
    const where = mount.mountPoint;
    if (!DISK_TYPES.has(mount.fsType) || mount.root !== '/' || seen.has(where)) continue;
    if (where === '/' || inside(home, where) || inside(where, home)) continue;
    const media = userMedia.some(root => inside(where, root) && where !== root);
    if (!media && SYSTEM.some(root => inside(where, root))) continue;
    // A source mounted twice (a bind of a whole disk): the first.
    if (mount.source.startsWith('/dev/') && out.some(drive => drive.source === mount.source)) continue;
    seen.add(where);
    out.push({ id: `drive:${where}`, label: posix.basename(where), path: where, fsType: mount.fsType, source: mount.source });
  }
  return out.map(({ source, ...drive }) => drive);
}

/**
 * Disks mounted inside your home (~/Games): not in the drives' list (they're reached as the folder they are),
 * but each keeps its own Trash. Their paths; ones only read left out, nothing in them can be deleted.
 */
function insideHome(mounts, { home }) {
  return [...new Set(mounts.filter(mount => (DISK_TYPES.has(mount.fsType) || NETWORK_TYPES.has(mount.fsType)) && !mount.readOnly && mount.mountPoint !== home && inside(mount.mountPoint, home)).map(mount => mount.mountPoint))];
}

// Bookmarks' URIs: file:// and the path's bytes percent-encoded, as GLib writes them.
const UNRESERVED = /[A-Za-z0-9\-._~!$&'()*+,;=:@/]/;
function uriOf(bytes) {
  let out = 'file://';
  for (const char of bytes) out += UNRESERVED.test(char) ? char : `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
  return out;
}
/** A file:// URI's path as a byte string, or null (another scheme, a host, a bad escape). */
function pathOfUri(uri) {
  const match = /^file:\/\/(?:localhost)?(\/[^?#]*)$/.exec(uri);
  if (!match) return null;
  let bad = false;
  const bytes = match[1].replace(/%([0-9A-Fa-f]{2})?/g, (_, hex) => {
    if (!hex) { bad = true; return ''; }
    return String.fromCharCode(parseInt(hex, 16));
  });
  return bad || bytes.includes('\0') ? null : bytes;
}

const cleanLabel = label => String(label || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_LABEL);

/**
 * The bookmarks file's lines: { lines, bookmarks }, `bookmarks` being the
 * file:// ones [{ path, label, line }] (label '' when it has none). `text`
 * is the file as a byte string (the URI is ASCII; a label UTF-8).
 */
function parseBookmarks(text) {
  const lines = String(text || '').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const bookmarks = [];
  lines.forEach((line, index) => {
    const space = line.indexOf(' ');
    const uri = space < 0 ? line : line.slice(0, space);
    const where = pathOfUri(uri);
    if (where === null || bookmarks.length >= MAX_BOOKMARKS) return;
    const label = space < 0 ? '' : Buffer.from(line.slice(space + 1), 'latin1').toString('utf8');
    bookmarks.push({ path: where, label: cleanLabel(label), line: index });
  });
  return { lines, bookmarks };
}

const lineOf = (where, label) => {
  const text = cleanLabel(label);
  return text ? `${uriOf(where)} ${Buffer.from(text, 'utf8').toString('latin1')}` : uriOf(where);
};
const joined = lines => (lines.length ? `${lines.join('\n')}\n` : '');

/** The file with `where` bookmarked at the end (unchanged if it is already). */
function addBookmark(text, where, label = '') {
  const { lines, bookmarks } = parseBookmarks(text);
  if (bookmarks.some(mark => mark.path === where)) return joined(lines);
  if (bookmarks.length >= MAX_BOOKMARKS) throw Object.assign(new Error('Too many bookmarks'), { code: 'ELIMIT' });
  return joined([...lines, lineOf(where, label)]);
}
/** The file without `where`'s bookmark (only that line goes). */
function removeBookmark(text, where) {
  const { lines, bookmarks } = parseBookmarks(text);
  const gone = new Set(bookmarks.filter(mark => mark.path === where).map(mark => mark.line));
  return joined(lines.filter((_, index) => !gone.has(index)));
}
/** The file with `where`'s bookmark named `label` ('' for the folder's own name). */
function renameBookmark(text, where, label) {
  const { lines, bookmarks } = parseBookmarks(text);
  for (const mark of bookmarks) if (mark.path === where) lines[mark.line] = lineOf(where, label);
  return joined(lines);
}

module.exports = {
  userDirs, parseMountinfo, drives, insideHome, uriOf, pathOfUri, parseBookmarks, addBookmark, removeBookmark, renameBookmark,
};
