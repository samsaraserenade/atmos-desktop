'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md): what's skipped, and the type a
 * file's name suggests (nothing in it is read). Pure: no disk.
 */

// Folders never walked (docs/ATMOS_FILES.md): one constant, by exact name, wherever they are.
//   always      dependencies and caches tools make and remake (thousands of
//               files nobody looks for by hand); the dot names among them
//               stay skipped when hidden folders are indexed
//   hidden      with hidden files and folders indexed (the drive's page in Files: "Index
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

module.exports = { SKIP, HIDDEN, skipHidden, skipDir, isManifest, TYPES, TYPE_NAMES, typeOf };
