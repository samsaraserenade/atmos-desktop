'use strict';
/**
 * Atmos Files' Open (docs/ATMOS_FILES.md): a file opened with the
 * app your desktop says opens its type (`gio open`, the MIME type's default
 * application), never run. Atmos Files never executes anything:
 *
 *   programs   .desktop launchers, executables (ELF), Windows programs,
 *              Flatpak bundles, Java archives: not opened; the window says
 *              what it is instead (Properties)
 *   AppImages  handed to a registered installer (such as CachyOS Package
 *              Installer); with none, `why: 'appimage'`: the window asks
 *              whether to run it (files-appimages.cjs)
 *   scripts    shell, Python, Perl, Ruby…: not opened either (a script's
 *              default app may be a terminal that runs it); "Open as text"
 *              comes with Open with (step 0d)
 *   unknown    an executable file of no known type (application/octet-stream
 *              with an x bit): taken for a program
 *   not files  FIFOs, sockets, devices: never handed to an app
 *
 * Open goes, by the file's type (`route`):
 *
 *   image, video   Atmos's own viewer, in Files' window, unless another app is
 *                  set as the type's default (viewerFirst; files-media.cjs;
 *                  the types Chromium draws, as the name says; the main
 *                  process checks the content again before it serves it)
 *   anything else  its type's default app (gio open); Open with lists the
 *                  apps gio has registered for the type (`gio mime`), and
 *                  starts the one chosen with `gio launch` (its .desktop
 *                  file, as found by desktop-entries.cjs entryFor; Atmos
 *                  never builds an Exec line)
 *
 * The type is GLib's (`gio info`, which reads the file as gio open will),
 * the file passed as a file:// URI (its bytes percent-encoded: any name),
 * as an argument list (execFile), never a shell. The app starts detached
 * from Atmos, with the environment a Terminal shell gets (the AppImage's own
 * folders taken out: terminal-host.cjs terminalEnv).
 *
 * A type is a program or a script by itself or by any type it's a subclass
 * of (shared-mime-info's hierarchy, read as gio reads it): gio open looks
 * for an app by the type's parents too, so a DOS program
 * (application/x-dosexec) goes to the app for Windows programs
 * (application/x-msdownload: Wine), which runs it.
 */
const fs = require('./disk-fs.cjs');
const os = require('os');
const path = require('path');
const { uriOf } = require('./files-places.cjs');
// gio from the system's own folders, never PATH (a folder of yours could stand in).
const { systemBin } = require('../../../js/core/system-bin.cjs');

// AppImages are handed to a registered installer (CachyOS Package Installer,
// say), or run once you've said so (files-appimages.cjs).
const APPIMAGE_TYPES = new Set(['application/vnd.appimage', 'application/x-iso9660-appimage', 'application/x-appimage']);
const PROGRAM_TYPES = new Set([
  'application/x-desktop', 'application/x-executable', 'application/x-pie-executable', 'application/x-sharedlib',
  'application/x-elf', 'application/x-core', 'application/x-object',
  'application/x-ms-dos-executable', 'application/x-msdownload', 'application/x-ms-ne-executable', 'application/x-msi',
  'application/x-dosexec', 'application/x-mswinurl',
  'application/x-ms-shortcut', 'application/x-ms-installer', 'application/vnd.microsoft.portable-executable',
  'application/x-java-archive', 'application/x-java-jnlp-file', 'application/x-jar',
  'application/vnd.flatpak', 'application/vnd.flatpak.ref', 'application/vnd.flatpak.repo',
  'application/x-snap', 'application/vnd.snap', 'application/x-executable-script',
]);
const SCRIPT_TYPES = new Set([
  'application/x-shellscript', 'text/x-shellscript', 'application/x-csh', 'text/x-csh', 'application/x-zsh',
  'application/x-fishscript', 'application/x-shar',
  'text/x-python', 'text/x-python3', 'application/x-python', 'application/x-python-code',
  'application/x-perl', 'text/x-perl', 'application/x-ruby', 'text/x-ruby',
  'text/x-msdos-batch', 'application/x-bat', 'application/x-powershell', 'text/x-tcl', 'application/x-tcl',
  'text/vbscript', 'text/x-ms-regedit',
  'application/x-lua', 'text/x-lua', 'application/x-awk', 'application/javascript', 'text/javascript',
]);
// Documents shared-mime-info files under a script or a program, whose parents aren't followed: JSON
// is a subclass of JSON5, and JSON5 of JavaScript (each is valid code of the next), and an icon
// theme's index (.theme) is a subclass of desktop entries (it's written like one). Their apps are
// editors and viewers, and they open as they always have.
const DOCUMENT_TYPES = new Set(['application/json', 'application/json5', 'application/x-theme']);
// Types Wine registers for what it runs (winemenubuilder writes them to your mime folder with no
// parent type, and a wine-extension-*.desktop that runs `wine start /ProgIDOpen`): .hta, .wsf,
// .msp… are scripts and installers Wine executes with your files in reach. Every one is a program.
const WINE_TYPE = /^application\/x-wine-extension-/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

// What Atmos's own viewer shows (Chromium draws these), by extension.
const VIEWER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico', 'apng', 'mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv']);
// Audio (the one list, audio-types.mjs): its app, as anything else; known so Space can show its tags.
const AUDIO_EXTENSIONS = new Set(require('../audio-types.mjs').AUDIO_EXTENSIONS);
const extensionOf = name => { const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''; };
/** Where Open sends a file by its name: 'viewer' | 'audio' | 'system'. */
function route(name) {
  const ext = extensionOf(String(name || ''));
  if (VIEWER_EXTENSIONS.has(ext)) return 'viewer';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return 'system';
}

// Files' own viewer as the session's app for pictures and videos (linux/system/mimeapps.list).
const OWN_VIEWER = 'atmos-viewer.desktop';
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,250}\.desktop$/;
/** `gio mime <type>`'s apps: { default, registered: [ids] } (desktop ids only). */
function parseGioMime(output) {
  const text = String(output || '');
  const first = /^Default application for .*?:\s*(\S+)\s*$/m.exec(text);
  const registered = [];
  let inList = false;
  for (const line of text.split('\n')) {
    if (/^Registered applications:/.test(line)) { inList = true; continue; }
    if (/^\S/.test(line)) { inList = false; continue; }
    const id = line.trim();
    if (inList && DESKTOP_ID.test(id) && !registered.includes(id)) registered.push(id);
  }
  const fallback = first && DESKTOP_ID.test(first[1]) ? first[1] : null;
  return { default: fallback, registered: fallback && !registered.includes(fallback) ? [fallback, ...registered] : registered };
}

/** gio info's content type, from its output, or null. */
function contentTypeOf(output) {
  const match = /^\s*standard::content-type:\s*(\S+)\s*$/m.exec(String(output || ''));
  return match && MIME.test(match[1]) ? match[1] : null;
}

const NO_HIERARCHY = Object.freeze({ parents: new Map(), aliases: new Map() });
/**
 * shared-mime-info's hierarchy as gio reads it: { parents, aliases }, each
 * a Map of a type to a Set of types (its parents; what an alias stands
 * for). From the `subclasses` and `aliases` files in mime/ of your data
 * folder ($XDG_DATA_HOME, or ~/.local/share) and of each of $XDG_DATA_DIRS
 * (or /usr/local/share:/usr/share). A file that isn't there is left out.
 */
function readMimeHierarchy(env = process.env, { readFile = file => fs.readFileSync(file, 'utf8'), home = os.homedir() } = {}) {
  const absolute = dir => typeof dir === 'string' && path.isAbsolute(dir);
  const dataHome = absolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(absolute(env.HOME) ? env.HOME : home, '.local', 'share');
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(absolute);
  const hierarchy = { parents: new Map(), aliases: new Map() };
  for (const dir of [dataHome, ...dataDirs]) {
    for (const [file, map] of [['subclasses', hierarchy.parents], ['aliases', hierarchy.aliases]]) {
      let text;
      try { text = String(readFile(path.join(dir, 'mime', file))); } catch { continue; }
      for (const line of text.split('\n')) {
        const [type, other, extra] = line.trim().split(/\s+/);
        if (extra !== undefined || !type?.includes('/') || !other?.includes('/')) continue;
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(other);
      }
    }
  }
  return hierarchy;
}

/**
 * Why a type is never opened ('program' | 'script'), or null: the type
 * itself, or the nearest of the types it's a subclass of (every one, all
 * the way up, aliases followed) that is a program or a script.
 */
function neverOpened(type, { parents, aliases } = NO_HIERARCHY) {
  const queue = [type];
  const seen = new Set(queue);
  for (let at = 0; at < queue.length; at++) {
    const each = queue[at];
    if (PROGRAM_TYPES.has(each) || /executable/.test(each) || WINE_TYPE.test(each)) return 'program';
    if (SCRIPT_TYPES.has(each)) return 'script';
    if (DOCUMENT_TYPES.has(each)) continue;
    for (const next of [...(aliases.get(each) || []), ...(parents.get(each) || [])]) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return null;
}

// Programs that run what they're given: Wine and Windows' script hosts, whatever the type says.
const RUNNERS = /^(?:wine(?:64)?(?:-(?:stable|staging|development))?|wine(?:64)?-preloader|mshta(?:\.exe)?|wscript(?:\.exe)?|cscript(?:\.exe)?|proton)$/i;
// Interpreters: they run the file as code when it's their first argument (`python3 %f`, `java -jar %f`).
const INTERPRETERS = /^(?:sh|bash|dash|zsh|ksh|mksh|fish|csh|tcsh|python[0-9.]*|perl[0-9.]*|ruby[0-9.]*|node|nodejs|deno|bun|lua[0-9.]*|luajit|php[0-9.]*|tclsh[0-9.]*|wish[0-9.]*|pwsh|java)$/;
const FIELD_FILE = /^%[fFuU]$/;

/** An Exec value's arguments (already string-unescaped), quoted as the Desktop Entry spec quotes them. */
function execArgs(exec) {
  const args = [];
  let current = null;
  let quoted = false;
  const text = String(exec || '');
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quoted) {
      if (char === '\\' && at + 1 < text.length) { current += text[++at]; continue; }
      if (char === '"') { quoted = false; continue; }
      current += char;
      continue;
    }
    if (char === '"') { quoted = true; current ??= ''; continue; }
    if (char === ' ' || char === '\t') { if (current !== null) { args.push(current); current = null; } continue; }
    current = (current ?? '') + char;
  }
  if (current !== null) args.push(current);
  return args;
}

/**
 * Whether a desktop entry's Exec runs the file it's given: Wine or a Windows
 * script host at all, or an interpreter with the file as its script (also
 * inside `sh -c '…'`). `env` and its variables in front are looked past.
 */
function handlerRuns(exec, depth = 0) {
  const args = execArgs(exec);
  let at = 0;
  if (args[at] && path.basename(args[at]) === 'env') {
    at++;
    while (at < args.length && (/^-/.test(args[at]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[at]))) {
      if (args[at] === '-u' || args[at] === '--unset' || args[at] === '-C' || args[at] === '--chdir') at++;
      at++;
    }
  }
  while (at < args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[at])) at++;
  const program = args[at] ? path.basename(args[at]) : '';
  if (!program) return false;
  if (RUNNERS.test(program)) return true;
  if (!INTERPRETERS.test(program)) return false;
  for (let next = at + 1; next < args.length; next++) {
    const arg = args[next];
    if (arg === '-c') return depth < 2 && next + 1 < args.length && handlerRuns(args[next + 1], depth + 1);
    if (/^-/.test(arg)) continue;
    return FIELD_FILE.test(arg);
  }
  return false;
}

/**
 * Whether a file may be opened: { open: true } or { open: false, why }
 * (why: 'program' | 'script' | 'not-a-file'). `stat` follows links (what
 * would be opened); `type` gio's content type; `hierarchy` shared-mime-info's
 * (readMimeHierarchy).
 */
function openable(type, stat, hierarchy = NO_HIERARCHY) {
  if (!stat || !stat.isFile()) return { open: false, why: 'not-a-file' };
  if (!type) return { open: false, why: 'unknown' };
  // A registered installer may open an AppImage; with none, it's asked about (open, below).
  if (APPIMAGE_TYPES.has(type)) return { open: true };
  const why = neverOpened(type, hierarchy);
  if (why) return { open: false, why };
  if (type === 'application/octet-stream' && (stat.mode & 0o111)) return { open: false, why: 'program' };
  return { open: true };
}

/**
 * createOpener({ execFile, spawn, env, entryFor, execFor }): `execFile` and
 * `spawn` as child_process's; `env` the apps' environment; `entryFor(id)` a
 * desktop file's { id, name, file } or null (desktop-entries.cjs);
 * `execFor(id)` its Exec value or null (an app that runs what it's given,
 * handlerRuns, never opens or lists anything); `hierarchy()`
 * shared-mime-info's (readMimeHierarchy, with `env`: gio's), read at the
 * first file asked about and kept.
 *   typeOf(real)          gio's content type of a real path (a byte string), or null
 *   open(real, stat)      opens it with its default app: { ok, type, why?, code? }
 *   appsFor(real, stat)   the apps gio has for its type: { type, apps: [{ id, name, default }] }
 *                         (none for what may never run)
 *   openWith(real, stat, id)  opens it with one of those: { ok, type, code? }
 *   viewerFirst(real)     whether Files' own viewer opens it: it's the type's default, or nothing is
 */
function createOpener({ execFile, spawn, env, entryFor = () => null, execFor = null, timeoutMs = 10000, hierarchy: readHierarchy = () => readMimeHierarchy(env || {}) }) {
  let hierarchy = null;
  // gio's human-readable output is localised; the parsers below need its English labels.
  // Keep the user's locale for the apps gio itself opens or launches.
  const parseEnv = { ...(env || {}), LC_ALL: 'C' };
  const allowedFor = (type, stat) => openable(type, stat, hierarchy ??= readHierarchy());
  const typeOf = real => new Promise(resolve => {
    execFile(systemBin('gio'), ['info', '--attributes=standard::content-type', '--', uriOf(real)], { env: parseEnv, timeout: timeoutMs, maxBuffer: 64 * 1024 }, (error, stdout) => {
      resolve(error ? null : contentTypeOf(stdout));
    });
  });

  // The app that would open it runs what it's given (Wine, an interpreter on the file): a program.
  const runsIt = id => {
    try { const exec = id && execFor ? execFor(id) : null; return typeof exec === 'string' && handlerRuns(exec); } catch { return false; }
  };

  async function open(real, stat) {
    const type = await typeOf(real);
    const allowed = allowedFor(type, stat);
    if (!allowed.open) return { ok: false, type, why: allowed.why };
    // Only an app registered for AppImages themselves: gio would go on to one for any program.
    if (APPIMAGE_TYPES.has(type) && !(await mimeApps(type)).registered.some(id => id !== OWN_VIEWER && entryFor(id))) return { ok: false, type, why: 'appimage' };
    if (execFor) {
      const found = await mimeApps(type);
      // Files' own viewer couldn't show it, so it's asking here: the next app for it, never itself again.
      if (found.default === OWN_VIEWER) {
        const next = found.registered.find(id => id !== OWN_VIEWER && entryFor(id));
        return next ? openWith(real, stat, next) : { ok: false, type, code: 'ENOAPP' };
      }
      if (runsIt(found.default ?? found.registered[0])) return { ok: false, type, why: 'program' };
    }
    return new Promise(resolve => {
      let child;
      try {
        // Detached: the app is the session's, not Atmos's (it stays open if Atmos restarts).
        child = spawn(systemBin('gio'), ['open', '--', uriOf(real)], { env, detached: true, stdio: 'ignore' });
      } catch {
        resolve({ ok: false, type, code: 'ESPAWN' });
        return;
      }
      const timer = setTimeout(() => { child.unref(); resolve({ ok: true, type }); }, timeoutMs);
      child.once('error', () => { clearTimeout(timer); resolve({ ok: false, type, code: 'ESPAWN' }); });
      // gio open hands the file to the app and ends: an error status is "no app for this type".
      child.once('exit', status => { clearTimeout(timer); resolve(status === 0 ? { ok: true, type } : { ok: false, type, code: 'ENOAPP' }); });
    });
  }

  const mimeApps = type => new Promise(resolve => {
    execFile(systemBin('gio'), ['mime', '--', type], { env: parseEnv, timeout: timeoutMs, maxBuffer: 64 * 1024 }, (error, stdout) => resolve(error ? { default: null, registered: [] } : parseGioMime(stdout)));
  });

  async function appsFor(real, stat) {
    const type = await typeOf(real);
    const allowed = allowedFor(type, stat);
    if (!allowed.open) return { type, apps: [], blocked: allowed.why };
    const found = await mimeApps(type);
    const apps = [];
    for (const id of found.registered.slice(0, 32)) {
      const entry = id !== OWN_VIEWER && entryFor(id); // (Files has its own row for its viewer)
      if (entry && !runsIt(id)) apps.push({ id, name: entry.name, default: id === found.default });
    }
    if (!apps.length && APPIMAGE_TYPES.has(type)) return { type, apps, blocked: 'appimage' };
    return { type, apps };
  }

  async function viewerFirst(real) {
    const app = (await mimeApps(await typeOf(real))).default;
    return !app || app === OWN_VIEWER;
  }

  async function openWith(real, stat, id) {
    const type = await typeOf(real);
    const allowed = allowedFor(type, stat);
    if (!allowed.open) return { ok: false, type, why: allowed.why };
    // Only an app gio itself has for this type, found again now (never one the window names freely).
    const found = await mimeApps(type);
    const entry = typeof id === 'string' && found.registered.includes(id) ? entryFor(id) : null;
    if (!entry) return { ok: false, type, code: 'ENOAPP' };
    if (runsIt(id)) return { ok: false, type, why: 'program' };
    return new Promise(resolve => {
      let child;
      try {
        child = spawn(systemBin('gio'), ['launch', entry.file, uriOf(real)], { env, detached: true, stdio: 'ignore' });
      } catch {
        resolve({ ok: false, type, code: 'ESPAWN' });
        return;
      }
      const timer = setTimeout(() => { child.unref(); resolve({ ok: true, type }); }, timeoutMs);
      child.once('error', () => { clearTimeout(timer); resolve({ ok: false, type, code: 'ESPAWN' }); });
      child.once('exit', status => { clearTimeout(timer); resolve(status === 0 ? { ok: true, type } : { ok: false, type, code: 'ENOAPP' }); });
    });
  }

  return { typeOf, open, appsFor, openWith, viewerFirst };
}

/** The environment apps start with: a Terminal shell's (terminalEnv), without the terminal's own variables. */
function appEnv(terminalEnv) {
  const env = { ...terminalEnv };
  for (const key of ['TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION']) delete env[key];
  return env;
}

module.exports = { VIEWER_EXTENSIONS, AUDIO_EXTENSIONS, route, parseGioMime, contentTypeOf, readMimeHierarchy, openable, execArgs, handlerRuns, createOpener, appEnv };
