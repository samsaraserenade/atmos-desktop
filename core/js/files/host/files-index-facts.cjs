'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1): what's skipped, and
 * the facts a file's name and its lstat give. Pure: no disk, no clock of
 * its own (`now` is passed in).
 *
 * A fact is (file, key, value, source). In v1 every fact comes from the
 * names layer: nothing is read from inside a file, so `type:` is a guess
 * from the extension (UNVERIFIED: source 'names'; a later content check
 * would add the same key with source 'content').
 *
 *   type:   image | video | audio | document | archive | code | other  (UNVERIFIED)
 *   folder: the top-level folder under home it's in ('~': home itself)
 *   year:   2026            from its mtime (local time)
 *   month:  2026-10         from its mtime (local time)
 *   age:    today | week | month | year | older   (mtime against `now`)
 *   size:   empty | tiny (< 10 KB) | small (< 1 MB) | medium (< 100 MB) | large (< 1 GB) | huge
 *
 * A folder holding `.git` (a folder or, for a git worktree, a file) is a
 * project: its one fact `project:<path under home>` (source 'folder'), and
 * everything inside it is in_repo (counted under the project, left out of
 * the other counts unless asked for).
 */

// Folders never walked (docs/ATMOS_FILES.md, Phase 1, "What the index
// leaves out"): one constant, by exact name, wherever they are.
//   always      dependencies and caches tools make and remake (thousands of
//               files nobody looks for by hand); the dot names among them
//               stay skipped when hidden folders are indexed
//   hidden      with hidden files and folders indexed (Settings' "Include
//               hidden folders"), the dot names still never indexed:
//               version control's own workings (and any .Trash, .Trash-1000…)
//   inHidden    and, only inside a hidden folder (an app's own data), the
//               caches apps rewrite all the time (Chromium's and every
//               Electron app's, Steam's shaders): a folder of yours called
//               `Cache` stays indexed
//   inProject   build output with names too common to skip everywhere: only
//               inside a code project (a folder holding .git) or beside a
//               manifest (a folder of yours called `build` stays indexed)
//   manifests   the files that make a folder a project's root for that
//               (not Makefile or requirements.txt: too common beside
//               folders of yours)
const SKIP = Object.freeze({
  always: Object.freeze([
    'node_modules', 'bower_components',                                            // JavaScript
    '.venv', '__pycache__', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.tox', '.nox', // Python
    '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.angular',         // web build caches
    'dist-newstyle', '.stack-work',                                                 // Haskell
    '.gradle', '.zig-cache', 'zig-cache', 'CMakeFiles', '.terraform', '.direnv',
  ]),
  inProject: Object.freeze(['target', 'venv', 'build', 'dist']),
  hidden: Object.freeze(['.git', '.hg', '.svn', '.bzr', '.jj']),
  inHidden: Object.freeze([
    'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache',
    'Service Worker', 'CacheStorage', 'blob_storage', 'IndexedDB', 'Local Storage', 'Session Storage', 'Crashpad',
    'shadercache', 'cache2', 'startupCache',
  ]),
  manifests: Object.freeze([
    'Cargo.toml', 'pyproject.toml', 'setup.py', 'setup.cfg', 'Pipfile', 'package.json',
    'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'CMakeLists.txt', 'meson.build',
    'stack.yaml', 'cabal.project', 'build.zig', 'mix.exs', 'Gemfile', 'composer.json', 'deno.json',
  ]),
});
const ALWAYS = new Set(SKIP.always);
const IN_PROJECT = new Set(SKIP.inProject);
const MANIFESTS = new Set(SKIP.manifests);
const NEVER_HIDDEN = new Set(SKIP.hidden);
const IN_HIDDEN = new Set(SKIP.inHidden);
/** Whether a name is hidden (a dot file or folder). */
const HIDDEN = name => name.startsWith('.');
/**
 * Whether a name is left out for being hidden: every dot name, or, with
 * hidden ones indexed (`hidden`), only SKIP.hidden's and the Trash's.
 */
const skipHidden = (name, hidden = false) => HIDDEN(name) && (!hidden || NEVER_HIDDEN.has(name) || name.startsWith('.Trash'));
/**
 * Whether a folder of this name is never walked. `inProject`: it's inside a
 * code project (or is one's own folder's child); `besideManifest`: its
 * folder holds one of SKIP.manifests; `inHidden`: it's inside a hidden folder.
 */
const skipDir = (name, { inProject = false, besideManifest = false, inHidden = false } = {}) => ALWAYS.has(name)
  || ((inProject || besideManifest) && IN_PROJECT.has(name)) || (inHidden && IN_HIDDEN.has(name));
/** Whether a name is a project manifest (SKIP.manifests). */
const isManifest = name => MANIFESTS.has(name);

const TYPES = Object.freeze({
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'ico', 'jxl', 'psd', 'xcf', 'kra', 'raw', 'cr2', 'cr3', 'nef', 'arw', 'dng', 'orf', 'rw2'],
  video: ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ogv', 'wmv', 'mpg', 'mpeg', 'flv', '3gp', 'm2ts'],
  audio: ['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'm4b', 'aac', 'wma', 'aiff', 'aif', 'alac', 'ape', 'wv', 'mka', 'mid', 'midi'],
  document: ['pdf', 'txt', 'md', 'rtf', 'odt', 'ods', 'odp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'epub', 'mobi', 'azw3', 'djvu', 'tex', 'html', 'htm', 'org', 'rst'],
  archive: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'lz', 'lzma', 'iso', 'img', 'deb', 'rpm', 'appimage', 'apk', 'jar', 'cab', 'dmg'],
  code: ['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'rs', 'go', 'py', 'pyi', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'java', 'kt', 'kts', 'scala', 'rb', 'php', 'pl', 'sh', 'bash', 'zsh', 'fish', 'lua', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'xml', 'css', 'scss', 'sass', 'less', 'sql', 'swift', 'm', 'cs', 'fs', 'hs', 'ml', 'ex', 'exs', 'erl', 'clj', 'dart', 'zig', 'nim', 'vue', 'svelte', 'gd', 'glsl', 'wgsl', 'cmake', 'mk', 'gradle', 'ipynb', 'patch', 'diff'],
});
const TYPE_NAMES = Object.freeze([...Object.keys(TYPES), 'other']);
const BY_EXTENSION = new Map();
for (const [type, list] of Object.entries(TYPES)) for (const extension of list) BY_EXTENSION.set(extension, type);

/** A name's extension, lower case ('' for none; a dot file's leading dot isn't one). */
function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '';
}
/** The type a file's name suggests (UNVERIFIED: nothing in it is read). */
const typeOf = name => BY_EXTENSION.get(extensionOf(name)) || 'other';

function sizeOf(bytes) {
  if (!(bytes > 0)) return 'empty';
  if (bytes < 10e3) return 'tiny';
  if (bytes < 1e6) return 'small';
  if (bytes < 100e6) return 'medium';
  if (bytes < 1e9) return 'large';
  return 'huge';
}

const pad = n => String(n).padStart(2, '0');
/** year and month of an mtime (ms), local time: ['2026', '2026-10']. */
function yearMonth(mtimeMs) {
  const date = new Date(mtimeMs);
  return [String(date.getFullYear()), `${date.getFullYear()}-${pad(date.getMonth() + 1)}`];
}

const AGES = Object.freeze(['today', 'week', 'month', 'year', 'older']);
const DAY = 24 * 60 * 60 * 1000;
/**
 * The mtimes (ms) each age covers at `now`, newest first: [age, from, to)
 * with `from` inclusive. today: since local midnight (the future too);
 * week: the last 7 days; month: the last 31; year: the last 365; older.
 * One table for both a new file's fact (ageOf) and the index's refresh as
 * time passes (files-index-store.cjs refreshAges), so they agree.
 */
function ageRanges(now) {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  return [
    ['today', today, Infinity],
    ['week', Math.min(today, now - 7 * DAY), today],
    ['month', now - 31 * DAY, Math.min(today, now - 7 * DAY)],
    ['year', now - 365 * DAY, now - 31 * DAY],
    ['older', -Infinity, now - 365 * DAY],
  ];
}
/** How old an mtime is against `now` (ageRanges). */
function ageOf(mtimeMs, now) {
  for (const [age, from, to] of ageRanges(now)) if (mtimeMs >= from && mtimeMs < to) return age;
  return 'older';
}

const SOURCES = Object.freeze(['names', 'content', 'folder', 'audio', 'image', 'user']);
const KEYS = Object.freeze(['type', 'folder', 'year', 'month', 'age', 'size', 'project']);

/**
 * The facts of a file: [[key, value, source], …]. `name` its name as text,
 * `top` the top-level folder under home it's in ('~' when in home itself),
 * `mtime` ms, `size` bytes, `now` ms.
 */
function factsOf({ name, top, mtime, size }, now) {
  const [year, month] = yearMonth(mtime);
  return [
    ['type', typeOf(name), 'names'],
    ['folder', top, 'folder'],
    ['year', year, 'names'],
    ['month', month, 'names'],
    ['age', ageOf(mtime, now), 'names'],
    ['size', sizeOf(size), 'names'],
  ];
}

module.exports = { SKIP, HIDDEN, skipHidden, skipDir, isManifest, TYPES, TYPE_NAMES, typeOf, sizeOf, yearMonth, AGES, ageRanges, ageOf, SOURCES, KEYS, factsOf };
