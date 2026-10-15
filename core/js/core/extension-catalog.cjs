'use strict';

/**
 * Extension discovery for the main process.
 *
 * Extensions come from three places:
 *
 *   core      — the system services, part of Atmos itself (core/system/<id>:
 *               Wallpaper, Audio). Core loads their code directly.
 *   bundled   — shipped with Atmos (resources/extensions in a build, or the
 *               repo's plugins/ and services/ when running from source).
 *   installed — %APPDATA%/atmos/{plugins,services}: anything added later.
 *
 * Where an extension sits no longer decides who vouches for it; its
 * signature does (extension-signing.cjs). Each gets a tier:
 *
 *   system       in core/system: part of Core, always on.
 *   first-party  "Official": bundled, or installed with a valid signature
 *                from an official key in core/trusted-keys.json.
 *   third-party  "Community": installed and not signed by an official key.
 *
 * When several copies of an id exist:
 *   - a system extension always wins;
 *   - among official copies (bundled, or installed and signed), the highest
 *     version wins; on a tie the bundled one does. The next one down is kept
 *     as `fallback`, used if the winner turns out not to load;
 *   - an installed copy whose official signature is broken loses to a
 *     bundled one, and otherwise shows as not loadable (tampered);
 *   - a community copy never replaces an official one with the same id.
 *
 * Developer folders (`developerFolders`, from --dev-extension and
 * --dev-service) are extensions being written: loaded straight from where
 * they are, always community. One never stands in for an installed copy of
 * the same id, official or community (it would take that copy's storage and
 * saved state without an approval): the installed copy loads, and the
 * developer folder is ignored, marked on it as `developerIgnored`.
 *
 * Copies of the old system services left in the installed folder by Atmos
 * 0.11 (when Audio, Location and Wallpaper were packages, their manifests
 * saying "tier": "system") are ignored: Core has those, or they are
 * official services again (Location, 0.21), whose package replaces the
 * folder when installed. Listed, the old copy showed as a community
 * extension that can't load, and stood in the official one's way.
 *
 * A third place, `previousRoot`, holds the version an update replaced
 * (extension-manager.cjs keeps it until the new one has run a session). Its
 * copies only count if officially signed, and lose ties, so they only load
 * when the newer copy can't.
 */

const fs = require('fs');
const path = require('path');
const { orderExtensions } = require('./extension-host.cjs');
const { checkSignature } = require('./extension-signing.cjs');
const { compareVersions, isValidVersion } = require('./extension-version.cjs');
const { withoutInvisibles } = require('./extension-frames.cjs');

const TIERS = Object.freeze(['system', 'first-party', 'third-party']);
const KINDS = Object.freeze({ plugins: 'plugin', services: 'service' });
const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;
// The system services as Atmos 0.11 installed them, as packages.
const FORMER_SYSTEM_PACKAGES = new Set(['audio', 'location', 'wallpaper']);

/**
 * The tier a bundled or unsigned extension gets from where it was found.
 * Installed extensions with an official signature are first-party; the
 * catalog decides that with the signature (see candidateFor below).
 */
function resolveTier(manifest, source) {
  if (source === 'core') return 'system';
  if (source !== 'bundled') return 'third-party';
  // "system" is where an extension lives (core/system), not a claim a
  // bundled manifest can make.
  return 'first-party';
}

function readManifest(extensionPath) {
  const manifestPath = path.join(extensionPath, 'extension.json');
  if (!fs.existsSync(manifestPath)) return null; // legacy extension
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
 *        extension folders being developed (each folder's name is its id)
 * @param {Map} [options.trustedKeys]  from loadTrustedKeys()
 * @param {(message: string) => void} [options.warn]
 */
function createExtensionCatalog({
  coreRoot = () => null, bundledRoot, installedRoot, previousRoot = () => null, developerFolders = () => [],
  trustedKeys = new Map(), warn = message => console.warn(message),
}) {
  const cache = new Map();

  function candidateFor(kind, id, source, extensionPath) {
    const manifest = readManifest(extensionPath);
    if (manifest?.invalid) warn(`[extensions] ${KINDS[kind]} '${id}' has invalid extension.json: ${manifest.error}`);
    const base = { id, kind: KINDS[kind], path: extensionPath, source, manifest, version: versionOf(manifest), signature: null };
    if (source === 'core' || source === 'bundled') return { ...base, tier: resolveTier(manifest, source) };
    // Being developed: community, whatever it carries.
    if (source === 'developer') return { ...base, tier: 'third-party' };
    const check = checkSignature(extensionPath, {
      kind: KINDS[kind], id, manifest: manifest && !manifest.invalid ? manifest : null, trustedKeys,
    });
    if (!check.signed) return { ...base, tier: 'third-party' };
    const signature = { status: check.status, reason: check.reason, keyId: check.keyId, publisher: check.publisher || null };
    // A valid official signature makes it official. A broken one keeps its
    // claim (so it shows as tampered rather than quietly becoming a
    // community extension); an unknown or non-official key is ignored.
    if (check.status === 'valid' && check.official) return { ...base, tier: 'first-party', signature };
    if (check.status === 'invalid') return { ...base, tier: 'first-party', signature };
    return { ...base, tier: 'third-party', signature };
  }

  function choose(kind, id, candidates) {
    const label = `${KINDS[kind]} '${id}'`;
    const system = candidates.find(item => item.tier === 'system');
    const official = candidates
      .filter(item => item.tier === 'first-party' && item.signature?.status !== 'invalid')
      .sort(compareCandidates);
    const broken = candidates.filter(item => item.signature?.status === 'invalid');
    // An installed copy first: a developer folder only loads on its own.
    const community = candidates.filter(item => item.tier === 'third-party')
      .sort((a, b) => (a.source === 'developer') - (b.source === 'developer'));
    const developer = candidates.find(item => item.source === 'developer');

    let chosen = system || official[0] || broken[0] || community[0];
    const fallback = !system && official[0] ? official[1] || null : null;
    for (const item of candidates) {
      if (item === chosen || item === fallback || item.source === 'previous') continue;
      const why = item.signature?.status === 'invalid' ? `its signature is broken (${item.signature.reason})`
        : item.source === 'developer' ? `${chosen.source === 'installed' ? 'an installed' : 'another'} extension has the id '${id}'; remove it (Settings → Extensions) or rename the folder`
        : item.tier === 'third-party' && chosen.tier !== 'third-party' ? 'it is not signed, and an official copy is present'
          : chosen.tier === 'system' ? 'it is part of Atmos'
            : `version ${chosen.version || '(none)'} from ${chosen.source === 'bundled' ? 'Atmos' : chosen.path} is loaded instead`;
      warn(`[extensions] ignoring ${item.source} ${label} (${item.path}): ${why}`);
    }
    if (fallback) chosen = { ...chosen, fallback };
    if (developer && chosen !== developer) chosen = { ...chosen, developerIgnored: developer.path };
    return chosen;
  }

  function discover(kind) {
    if (!KINDS[kind]) throw new TypeError(`Unknown extension kind: ${kind}`);
    const byId = new Map();
    for (const [source, root] of [['core', coreRoot(kind)], ['bundled', bundledRoot(kind)], ['installed', installedRoot(kind)], ['previous', previousRoot(kind)]]) {
      for (const id of listFolders(root)) {
        const extensionPath = path.join(root, id);
        if (!VALID_ID.test(id)) {
          if (source !== 'previous') warn(`[extensions] ignoring ${KINDS[kind]} folder '${id}': ids use lowercase letters, numbers and hyphens`);
          continue;
        }
        const candidate = candidateFor(kind, id, source, extensionPath);
        if ((source === 'installed' || source === 'previous') && kind === 'services'
          && FORMER_SYSTEM_PACKAGES.has(id) && candidate.manifest?.tier === 'system') {
          if (source === 'installed') warn(`[extensions] ignoring installed service '${id}' (${extensionPath}): left by Atmos 0.11, when it was a package; installing the official one replaces it`);
          continue;
        }
        // A kept previous version counts only as an official fallback.
        if (source === 'previous' && !(candidate.tier === 'first-party' && candidate.signature?.status === 'valid')) continue;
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
    // A previous version on its own (the extension was removed since) never loads.
    for (const [id, candidates] of byId) {
      if (candidates.every(item => item.source === 'previous')) byId.delete(id);
    }
    const chosen = [...byId].map(([id, candidates]) => choose(kind, id, candidates));
    return orderExtensions(chosen, warn);
  }

  function list(kind) {
    if (!cache.has(kind)) cache.set(kind, discover(kind));
    return cache.get(kind);
  }

  function find(kind, id) {
    return list(kind).find(entry => entry.id === id) || null;
  }

  /**
   * Replace an extension with its fallback copy (the next version down),
   * for when the chosen one can't load. Returns the new entry, or null.
   */
  function useFallback(kind, id) {
    const entries = list(kind);
    const index = entries.findIndex(entry => entry.id === id);
    if (index < 0 || !entries[index].fallback) return null;
    const replacement = { ...entries[index].fallback, replaced: { version: entries[index].version, path: entries[index].path } };
    entries[index] = replacement;
    return replacement;
  }

  /**
   * A developer folder handed over while Atmos runs (a second start with
   * --dev-extension, or Settings' Develop from a folder): added to the list
   * as one given at the start would be. Returns { entry }, or { problem }
   * when it can't be: not a folder named by an id, an extension.json that
   * can't be read, or an id already here in either kind (installed, Atmos's,
   * or another folder: a developer folder only loads on its own, as at the
   * start; and an installed copy's data, at its id's origin, stays its own).
   * With `add: false`, only checked: { entry } is what it would add.
   */
  function addDeveloperFolder(kind, folder, { add = true } = {}) {
    if (!KINDS[kind]) throw new TypeError(`Unknown extension kind: ${kind}`);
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
        : taken.source === 'installed' || taken.source === 'previous' ? 'an installed extension'
          : 'an extension that comes with Atmos';
      return { problem: `${whose} has the id '${id}'${taken.source === 'installed' ? '; remove it (Settings → Extensions) to develop it from a folder' : ''}` };
    }
    const entry = candidateFor(kind, id, 'developer', resolved);
    if (!entry.manifest || entry.manifest.invalid) return { problem: `its extension.json can't be read (${entry.manifest?.error || 'missing'})` };
    if (add) list(kind).push(entry);
    return { entry };
  }

  return { list, find, useFallback, addDeveloperFolder, refresh: () => cache.clear() };
}

// ── Developer folders handed over (main.js _offerDeveloperFolders) ─────────

const LINE_ESCAPES = Object.freeze({ '\n': '\\n', '\r': '\\r', '\t': '\\t' });

/**
 * Someone else's text (a folder's path, the name its extension.json gives)
 * as one line in a dialog: what would start a new line, turn text around
 * or can't be seen (controls, line separators, format characters but the
 * joiners a script needs, and the characters names are cleaned of:
 * extension-frames.cjs withoutInvisibles) shown as an escape ("\n",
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
 * and what its extension.json asks for, as the approval screen says it
 * (`asks`: the trust check's permissionSummary), or why it won't load
 * (`problem`). Then those `refused`, and why to say no.
 */
function developerFolderQuestion(ready, refused = []) {
  const nameOf = entry => oneLine(String(entry.manifest?.displayName || entry.id).slice(0, 80));
  return {
    message: ready.length === 1 ? `Load ${nameOf(ready[0].entry)} from a folder?` : `Load ${ready.length} extensions from folders?`,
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

module.exports = { createExtensionCatalog, TIERS, oneLine, refusedFolders, developerFolderQuestion };
