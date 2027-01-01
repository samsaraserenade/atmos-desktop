'use strict';

/**
 * Plugin discovery for the main process.
 *
 * Plugins come from three places:
 *
 *   core      — the system services, part of Atmos itself (core/system/<id>:
 *               Wallpaper, Audio). Core loads their code directly.
 *   bundled   — shipped with Atmos (resources/extensions in a build, or the
 *               repo's plugins/ and services/ when running from source).
 *   installed — ~/.config/atmos/{plugins,services}: anything added later.
 *
 * Each has an `access` (sdk/plugin-access.mjs): "system" in core/system,
 * otherwise "full" or "sandboxed" by what it declares. Where it sits and who
 * signed it don't change that. Who may load is plugin-trust.cjs's: what's
 * installed needs your approval, what ships in Atmos's own files doesn't.
 *
 * When several copies of an id exist:
 *   - a system plugin always wins;
 *   - otherwise the highest version wins; on a tie the bundled one does. The
 *     next one down is kept as `fallback`, used if the winner can't load;
 *   - an installed copy whose signature is broken loses to any other copy,
 *     and otherwise shows as not loadable.
 *
 * Developer folders (`developerFolders`, from --dev-plugin and
 * Settings) are plugins being written: loaded straight from where
 * they are. One never stands in for an installed copy of the same id (it would
 * take that copy's storage and saved state without an approval): the installed
 * copy loads, and the developer folder is ignored, marked on it as
 * `developerIgnored`.
 *
 * The exception is a stand-in (21 October 2026): a developer folder the
 * user let stand in for a plugin (Settings → Plugins, on that plugin's row;
 * `standIns`, from plugin-preferences.cjs). That approval is what the rule
 * above asks for, so the folder loads in that copy's place, with its id,
 * access, origin, storage and state. Only for plugins, never services (a
 * service always loads its own copy: one may hold keys that sign), and only
 * while the folder is what the approval was for: its name the id, a valid
 * plugin.json, permissions and access within that copy's, and what it
 * shares, where it runs and which services it replaces the same
 * (`standInProblem`). Otherwise that copy loads, carrying `standInRefused`
 * with the reason, for Settings. A stand-in carries `standIn` ({ folder,
 * base }) and keeps that copy as its `fallback`, used if it can't load.
 * plugin-trust.cjs lets it load only while that copy may.
 *
 * Copies of the old system services left in the installed folder by Atmos
 * 0.11 (when Audio, Location and Wallpaper were packages, their manifests
 * saying "tier": "system") are ignored: Core has those, or they are services
 * of their own again (Location, 0.21), whose package replaces the folder when
 * installed. Listed, the old copy showed as a plugin that can't load, and
 * stood in the real one's way.
 *
 * A fourth place, `previousRoot`, holds the version an update replaced
 * (plugin-manager.cjs keeps it until the new one has run a session). Its
 * copies only count if signed, and lose ties, so they only load when the
 * newer copy can't, and then only with the key you approved.
 */

const fs = require('fs');
const path = require('path');
const { orderPlugins } = require('./plugin-host.cjs');
const { checkSignature } = require('./plugin-signing.cjs');
const { compareVersions, isValidVersion } = require('./plugin-version.cjs');
const { withoutInvisibles } = require('./plugin-frames.cjs');
const { normalizePermissions, permissionsAdded } = require('./plugin-permissions.cjs');
const { ACCESS_LEVELS, declaresFullAccess } = require('../sdk/plugin-access.mjs');
const { manifestFile, manifestClash } = require('./manifest-file.cjs');

const KINDS = Object.freeze({ plugins: 'plugin', services: 'service' });
const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;
// The system services as Atmos 0.11 installed them, as packages.
const FORMER_SYSTEM_PACKAGES = new Set(['audio', 'location', 'wallpaper']);

function readManifest(extensionPath) {
  const manifestPath = manifestFile(extensionPath);
  if (!fs.existsSync(manifestPath)) return null; // legacy plugin
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error('manifest root must be an object');
    }
    return manifest;
  } catch (error) {
    return { invalid: true, error: error.message };
  }
}

function listFolders(root) {
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => entry.name)
    .sort();
}

function versionOf(manifest) {
  return manifest && !manifest.invalid && isValidVersion(manifest.version) ? manifest.version : null;
}

// What a stand-in must declare exactly as the copy it replaces does: what it
// shares, where and how it runs, and which services it replaces.
const STAND_IN_FIXED = ['exports', 'runtime', 'isolation', 'library', 'supersedesServices'];

/** JSON with every object's keys in order, so two blocks compare as data. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

/**
 * Why the developer folder `folder` (its plugin.json `manifest`, as
 * readManifest gives it) can't stand in for `base`, this copy of plugin `id`;
 * or null when it can. Used by the catalog at startup, by Settings before the
 * approval is stored, and when the folder's plugin.json changes while
 * Atmos runs.
 */
function standInProblem({ id, folder, manifest, base }) {
  if (!base || !['installed', 'bundled'].includes(base.source)) return `there is no copy of '${id}' here for it to stand in for: install it first`;
  if (base.kind !== 'plugin') return 'only plugins can have a stand-in';
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) return 'its folder must be an absolute path';
  if (path.basename(folder) !== id) return `the folder's name must be the plugin's id ('${id}')`;
  if (!manifest) return 'it has no plugin.json';
  if (manifest.invalid) return `its plugin.json is invalid: ${manifest.error}`;
  if (manifest.id !== undefined && manifest.id !== id) return `its plugin.json says it is '${manifest.id}'`;
  try { normalizePermissions(manifest.permissions); } catch (error) { return `its permissions are invalid: ${error.message}`; }
  const baseManifest = base.manifest && !base.manifest.invalid ? base.manifest : {};
  const added = permissionsAdded(manifest.permissions, baseManifest.permissions);
  if (added) {
    const what = Object.entries(added).map(([key, value]) => (Array.isArray(value) ? `${key}: ${value.join(', ')}` : key)).join('; ');
    return `it asks for more than its own copy (${what})`;
  }
  // main.cjs isn't a permission: one its own copy doesn't have would take it out of the sandbox.
  if (base.access !== 'full' && declaresFullAccess({ kind: base.kind, id, manifest, hasMain: fs.existsSync(path.join(folder, 'main.cjs')) })) {
    return 'it asks for full access, which its own copy doesn\u2019t have';
  }
  for (const key of STAND_IN_FIXED) {
    if (canonical(manifest[key]) !== canonical(baseManifest[key])) return `its "${key}" differs from its own copy's`;
  }
  return null;
}

const SOURCE_RANK = { core: -1, bundled: 0, installed: 1, previous: 2, developer: 3 };

/** Higher version first; a missing version sorts lowest; bundled, then installed, wins ties. */
function compareCandidates(a, b) {
  const va = a.version;
  const vb = b.version;
  if (va && vb) {
    const order = compareVersions(vb, va);
    if (order) return order;
  } else if (va || vb) {
    return va ? -1 : 1;
  }
  return SOURCE_RANK[a.source] - SOURCE_RANK[b.source];
}

/**
 * @param {object} options
 * @param {(kind: 'plugins'|'services') => string|null} [options.coreRoot]  the system services (core/system)
 * @param {(kind: 'plugins'|'services') => string|null} options.bundledRoot
 * @param {(kind: 'plugins'|'services') => string|null} options.installedRoot
 * @param {(kind: 'plugins'|'services') => string|null} [options.previousRoot]
 * @param {(kind: 'plugins'|'services') => string[]} [options.developerFolders]
 *        plugin folders being developed (each folder's name is its id)
 * @param {() => Object<string, string>} [options.standIns]
 *        { pluginId: folder }: developer folders the user let stand in for
 *        a plugin (never asked for services)
 * @param {Map} [options.trustedKeys]  from loadTrustedKeys()
 * @param {(message: string) => void} [options.warn]
 */
function createPluginCatalog({
  coreRoot = () => null, bundledRoot, installedRoot, previousRoot = () => null, developerFolders = () => [],
  standIns = () => ({}), trustedKeys = new Map(), warn = message => console.warn(message),
}) {
  const cache = new Map();

  function candidateFor(kind, id, source, extensionPath) {
    const clash = source === 'installed' || source === 'previous' ? manifestClash(extensionPath) : null;
    const manifest = clash ? { invalid: true, error: clash } : readManifest(extensionPath);
    if (manifest?.invalid) warn(`[extensions] ${KINDS[kind]} '${id}' has invalid plugin.json: ${manifest.error}`);
    // "system" is where a plugin lives (core/system), not a claim a manifest can make.
    const access = source === 'core' ? 'system'
      : declaresFullAccess({ kind: KINDS[kind], id, manifest, hasMain: fs.existsSync(path.join(extensionPath, 'main.cjs')) }) ? 'full' : 'sandboxed';
    const base = { id, kind: KINDS[kind], path: extensionPath, source, manifest, version: versionOf(manifest), signature: null, access };
    if (source !== 'installed' && source !== 'previous') return base;
    const check = checkSignature(extensionPath, {
      kind: KINDS[kind], id, manifest: manifest && !manifest.invalid ? manifest : null, trustedKeys,
    });
    if (!check.signed) return base;
    return { ...base, signature: { status: check.status, reason: check.reason, keyId: check.keyId, publisher: check.publisher || null, known: check.known === true } };
  }

  /**
   * The developer folder approved to stand in for `base`: its entry (with
   * that copy's access, and that copy as its fallback), or
   * { refused } saying why it can't.
   */
  function standInFor(kind, id, folder, base, fallback) {
    let candidate = null;
    let problem = null;
    try {
      if (typeof folder !== 'string' || !path.isAbsolute(folder) || !fs.statSync(folder).isDirectory()) problem = 'its folder isn\u2019t there';
    } catch {
      problem = 'its folder isn\u2019t there';
    }
    if (!problem) {
      candidate = candidateFor(kind, id, 'developer', path.resolve(folder));
      problem = standInProblem({ id, folder: candidate.path, manifest: candidate.manifest, base });
    }
    if (problem) return { refused: { folder, reason: problem } };
    return {
      ...candidate,
      // That copy's access. Core checks nothing about the folder's files (trust says 'stand-in'): your
      // approval of the folder, and of that copy, stand for that.
      access: base.access,
      standIn: { folder: candidate.path, base },
      fallback: fallback ? { ...base, fallback } : base,
    };
  }

  function choose(kind, id, candidates, standInFolder = null) {
    const label = `${KINDS[kind]} '${id}'`;
    const system = candidates.find(item => item.access === 'system');
    const developer = candidates.find(item => item.source === 'developer');
    // A developer folder only loads on its own.
    const copies = candidates
      .filter(item => item.source !== 'developer' && item.access !== 'system' && item.signature?.status !== 'invalid')
      .sort(compareCandidates);
    const broken = candidates.filter(item => item.signature?.status === 'invalid');

    let chosen = system || copies[0] || broken[0] || developer;
    const fallback = !system && copies[0] ? copies[1] || null : null;
    // Only for plugins (the catalog never asks for services).
    let standIn = null;
    let standInRefused = null;
    if (standInFolder && kind === 'plugins' && !system) {
      const base = copies[0] || null;
      const found = standInFor(kind, id, standInFolder, base, fallback);
      if (found.refused) {
        standInRefused = found.refused;
        warn(`[extensions] not letting ${standInRefused.folder} stand in for ${label}: ${standInRefused.reason}; ${base ? 'its own copy loads' : 'nothing loads in its place'}`);
      } else {
        standIn = found;
        warn(`[extensions] ${label}: the developer folder ${standIn.path} stands in for its own copy (${base.path}), unsigned`);
      }
    }
    for (const item of candidates) {
      if (item === chosen || item === fallback || item.source === 'previous') continue;
      const why = item.signature?.status === 'invalid' ? `its signature is broken (${item.signature.reason})`
        : item.source === 'developer' ? `${chosen.source === 'installed' ? 'an installed' : 'another'} plugin has the id '${id}'; remove it (Settings → Plugins) or rename the folder`
        : chosen.access === 'system' ? 'it is part of Atmos'
          : `version ${chosen.version || '(none)'} from ${chosen.source === 'bundled' ? 'Atmos' : chosen.path} is loaded instead`;
      warn(`[extensions] ignoring ${item.source} ${label} (${item.path}): ${why}`);
    }
    // The stand-in loads; its own copy (and the one after it) are its fallbacks.
    if (standIn) chosen = standIn;
    else if (fallback) chosen = { ...chosen, fallback };
    if (standInRefused && chosen) chosen = { ...chosen, standInRefused };
    if (developer && chosen !== developer) chosen = { ...chosen, developerIgnored: developer.path };
    return chosen;
  }

  function discover(kind) {
    if (!KINDS[kind]) throw new TypeError(`Unknown plugin kind: ${kind}`);
    const byId = new Map();
    for (const [source, root] of [['core', coreRoot(kind)], ['bundled', bundledRoot(kind)], ['installed', installedRoot(kind)], ['previous', previousRoot(kind)]]) {
      for (const id of listFolders(root)) {
        const extensionPath = path.join(root, id);
        if (source === 'core' && !fs.existsSync(manifestFile(extensionPath))) continue; // Files, the Terminal: parts of Core, not services
        if (!VALID_ID.test(id)) {
          if (source !== 'previous') warn(`[extensions] ignoring ${KINDS[kind]} folder '${id}': ids use lowercase letters, numbers and hyphens`);
          continue;
        }
        const candidate = candidateFor(kind, id, source, extensionPath);
        if ((source === 'installed' || source === 'previous') && kind === 'services'
          && FORMER_SYSTEM_PACKAGES.has(id) && candidate.manifest?.tier === 'system') {
          if (source === 'installed') warn(`[extensions] ignoring installed service '${id}' (${extensionPath}): left by Atmos 0.11, when it was a package; installing its package replaces it`);
          continue;
        }
        // A kept previous version counts only if signed, as a fallback (it runs only with the key you approved).
        if (source === 'previous' && (!candidate.signature || candidate.signature.status === 'invalid')) continue;
        if (!byId.has(id)) byId.set(id, []);
        byId.get(id).push(candidate);
      }
    }
    for (const folder of developerFolders(kind) || []) {
      const id = path.basename(path.resolve(folder));
      if (!VALID_ID.test(id) || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
        warn(`[extensions] ignoring developer folder ${folder}: it must exist, and its name is the id (lowercase letters, numbers and hyphens)`);
        continue;
      }
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(candidateFor(kind, id, 'developer', path.resolve(folder)));
    }
    // A previous version on its own (the plugin was removed since) never loads.
    for (const [id, candidates] of byId) {
      if (candidates.every(item => item.source === 'previous')) byId.delete(id);
    }
    // Stand-ins: plugins only, whatever the setting holds.
    const approved = kind === 'plugins' ? standIns() || {} : {};
    const standInOf = id => (Object.hasOwn(approved, id) && VALID_ID.test(id) ? approved[id] : null);
    for (const id of Object.keys(approved)) {
      if (!byId.has(id)) warn(`[extensions] not letting ${approved[id]} stand in for plugin '${id}': there is no copy of it here`);
    }
    const chosen = [...byId].map(([id, candidates]) => choose(kind, id, candidates, standInOf(id)));
    return orderPlugins(chosen, warn);
  }

  function list(kind) {
    if (!cache.has(kind)) cache.set(kind, discover(kind));
    return cache.get(kind);
  }

  function find(kind, id) {
    return list(kind).find(entry => entry.id === id) || null;
  }

  /**
   * Replace a plugin with its fallback copy (the next version down),
   * for when the chosen one can't load. Returns the new entry, or null.
   */
  function useFallback(kind, id) {
    const entries = list(kind);
    const index = entries.findIndex(entry => entry.id === id);
    if (index < 0 || !entries[index].fallback) return null;
    const failed = entries[index];
    const replacement = { ...failed.fallback, replaced: { version: failed.version, path: failed.path } };
    // A stand-in that can't load: its own copy runs, and says why it isn't the folder.
    if (failed.standIn) replacement.standInRefused = { folder: failed.standIn.folder, reason: 'it couldn\u2019t load' };
    entries[index] = replacement;
    return replacement;
  }

  /**
   * A developer folder handed over while Atmos runs (a second start with
   * --dev-plugin, or Settings' Develop from a folder): added to the list
   * as one given at the start would be. Returns { entry }, or { problem }
   * when it can't be: not a folder named by an id, a plugin.json that
   * can't be read, or an id already here in either kind (installed, Atmos's,
   * or another folder: a developer folder only loads on its own, as at the
   * start; and an installed copy's data, at its id's origin, stays its own).
   * With `add: false`, only checked: { entry } is what it would add.
   */
  function addDeveloperFolder(kind, folder, { add = true } = {}) {
    if (!KINDS[kind]) throw new TypeError(`Unknown plugin kind: ${kind}`);
    const resolved = path.resolve(String(folder || ''));
    const id = path.basename(resolved);
    let isFolder = false;
    try { isFolder = fs.statSync(resolved).isDirectory(); } catch { isFolder = false; }
    if (!VALID_ID.test(id) || !isFolder) return { problem: 'it must be a folder whose name is its id (lowercase letters, numbers and hyphens)' };
    const taken = [...list('plugins'), ...list('services')].find(entry => entry.id === id);
    if (taken?.source === 'developer' && path.resolve(taken.path) === resolved) {
      return { problem: `it is loaded already${taken.kind === KINDS[kind] ? '' : ` (as a ${taken.kind})`}`, entry: taken };
    }
    if (taken) {
      const whose = taken.source === 'developer' ? 'another developer folder'
        : taken.source === 'installed' || taken.source === 'previous' ? 'an installed plugin'
          : 'a plugin that comes with Atmos';
      return { problem: `${whose} has the id '${id}'${taken.source === 'installed' ? '; remove it (Settings → Plugins) to develop it from a folder' : ''}` };
    }
    const entry = candidateFor(kind, id, 'developer', resolved);
    if (!entry.manifest || entry.manifest.invalid) return { problem: `its plugin.json can't be read (${entry.manifest?.error || 'missing'})` };
    // Its main-process code would have to start with Atmos: at the next start, it isn't on the list.
    if (entry.access === 'full') return { problem: 'it has full access, which only starts with Atmos: start Atmos with --dev-plugin, or install it and let this folder stand in for it' };
    if (add) list(kind).push(entry);
    return { entry };
  }

  /** A developer folder no longer developed: true when it was listed. */
  function removeDeveloperFolder(kind, folder) {
    if (!KINDS[kind]) throw new TypeError(`Unknown plugin kind: ${kind}`);
    const resolved = path.resolve(String(folder || ''));
    const entries = list(kind);
    const at = entries.findIndex(entry => entry.source === 'developer' && path.resolve(entry.path) === resolved);
    if (at < 0) return false;
    entries.splice(at, 1);
    return true;
  }

  /**
   * A package installed while Atmos runs (plugin-installs.cjs _installNewNow): the
   * id's first copy here, added to the list as the start would have found it.
   * Returns its entry, or null when the id is taken (an update: next start).
   */
  function addInstalled(kind, id) {
    if (!KINDS[kind]) throw new TypeError(`Unknown plugin kind: ${kind}`);
    if (!VALID_ID.test(String(id || ''))) return null;
    if ([...list('plugins'), ...list('services')].some(entry => entry.id === id)) return null;
    const folder = path.join(installedRoot(kind), id);
    if (!fs.existsSync(manifestFile(folder))) return null;
    const entry = candidateFor(kind, id, 'installed', folder);
    if (!entry.manifest || entry.manifest.invalid) return null;
    list(kind).push(entry);
    return entry;
  }

  /** What `folder` would be as installed copy `id` (an update looked at before it's applied), not listed. */
  function peek(kind, id, folder) {
    if (!KINDS[kind]) throw new TypeError(`Unknown plugin kind: ${kind}`);
    return candidateFor(kind, id, 'installed', folder);
  }

  return { list, find, useFallback, addDeveloperFolder, removeDeveloperFolder, addInstalled, peek, refresh: () => cache.clear() };
}

// ── Developer folders handed over (plugins/plugin-developer.cjs) ─

const LINE_ESCAPES = Object.freeze({ '\n': '\\n', '\r': '\\r', '\t': '\\t' });

/**
 * Someone else's text (a folder's path, the name its plugin.json gives)
 * as one line in a dialog: what would start a new line, turn text around
 * or can't be seen (controls, line separators, format characters but the
 * joiners a script needs, and the characters names are cleaned of:
 * plugin-frames.cjs withoutInvisibles) shown as an escape ("\n",
 * "\u{202E}"), so a name can't put words of its own under it, nor a path
 * pass for another.
 */
function oneLine(text) {
  return [...String(text ?? '')].map(character => {
    if (LINE_ESCAPES[character]) return LINE_ESCAPES[character];
    const unseen = /[\p{Cc}\p{Zl}\p{Zp}]/u.test(character) || (/\p{Cf}/u.test(character) && !/[\u200c\u200d]/.test(character))
      || withoutInvisibles(character) === '';
    return unseen ? `\\u{${character.codePointAt(0).toString(16).toUpperCase()}}` : character;
  }).join('');
}

/** "Can't load <path>: <why>." for each folder refused, one a line. */
function refusedFolders(refused) {
  return refused.map(item => `Can't load ${oneLine(item.path)}: ${oneLine(item.problem)}.`).join('\n');
}

/**
 * The question asked before developer folders handed to a running Atmos
 * load: { message, detail }. `ready`: [{ kind, folder, entry, asks,
 * problem }], each said with its name, kind and id, its path on one line,
 * and what its plugin.json asks for, as the approval screen says it
 * (`asks`: the trust check's permissionSummary), or why it won't load
 * (`problem`). Then those `refused`, and why to say no.
 */
function developerFolderQuestion(ready, refused = []) {
  const nameOf = entry => oneLine(String(entry.manifest?.displayName || entry.id).slice(0, 80));
  return {
    message: ready.length === 1 ? `Load ${nameOf(ready[0].entry)} from a folder?` : `Load ${ready.length} plugins from folders?`,
    detail: [
      ...ready.map(({ kind, folder, entry, asks = [], problem = null }) => [
        `${nameOf(entry)} (${kind === 'services' ? 'service' : 'plugin'} '${entry.id}')`,
        oneLine(folder),
        problem ? `It won't load: ${oneLine(problem)}.` : ['It asks to:', ...asks.map(line => `\u2022 ${oneLine(line)}`)].join('\n'),
      ].join('\n')),
      refusedFolders(refused),
      'A developer folder runs without your approval and reloads as its files change, until Atmos restarts. Something just started Atmos asking for this: load it only if that was you.',
    ].filter(Boolean).join('\n\n'),
  };
}

module.exports = { createPluginCatalog, standInProblem, readManifest, ACCESS_LEVELS, oneLine, refusedFolders, developerFolderQuestion };
