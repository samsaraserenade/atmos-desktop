'use strict';
/**
 * The plugin manager: installs, updates and removes packages from
 * sources, with every change applied on the next start.
 *
 * Sources. A source is a folder or an https:// URL holding index.json and
 * the .atmos packages it lists. The index is signed with one of Atmos's own
 * keys (plugin-signing.cjs signIndex), so its host needn't be trusted: every
 * package is also checked against the index's size and SHA-256 and then
 * against its own signature, if it has one, before it is staged. Whatever its
 * source, an installed package loads only once you approve it, and an update
 * only if it's signed with the key you approved and asks for nothing more
 * (plugin-trust.cjs). Sources come from
 * core/extension-sources.json (built in) and extension-sources.json in
 * user data (added in Settings).
 *
 * Nothing changes while Atmos runs. Install and update download, verify
 * and unpack into user data's extension-staging/, and record the change in
 * extension-pending.json; remove records it too. At the next start,
 * applyPending() (before the catalog looks at anything) moves staged
 * packages into the installed folder and deletes removed ones. The version
 * an update replaced is kept in extension-previous/<kind>/<id>, where the
 * catalog can fall back to it, until the new one has run a whole session
 * (confirmApplied()); one that didn't start (its main.cjs, or a frame that
 * failed to load: startFailed()) falls back to it at the next start
 * (failedUpdate()).
 *
 * Checking for updates only reads the indexes; nothing downloads until
 * the user presses Install or Update.
 *
 * An index is never older than one already seen from the same source (its
 * signed "generated" time), so a source can't be rolled back to an old
 * index that hides updates.
 *
 * Repositories. A GitHub repository added in Settings ("github:owner/repo"
 * or its github.com address) is read like any source, from its latest release
 * (releases/latest/download/index.json), except:
 *   - its index needn't be signed;
 *   - an id Atmos's own sources have, or Atmos's own copy installed here has,
 *     or one Atmos ships with, is never taken from a repository (what an
 *     plugin keeps is named by its id);
 *   - the first install binds the id to its repository
 *     (extension-community.json in user data), so the same id from another
 *     repository is refused until it is removed. The key the author signed
 *     with is remembered too, so an update signed with another key (or
 *     none) is pointed out.
 *
 * "official" in what's stored here (a data owner's { official: true }, the ids
 * in extension-official-ids.json) means from Atmos's own sources. It's only
 * about who a name and its data belong to, and grants nothing.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { unpackPackageInWorker, isSafeName, OBJECT_NAMES, PACKAGE_EXTENSION } = require('./plugin-package.cjs');
const { verifyAuthorSignature, checkIndexSignature, SIGNATURE_FILE } = require('./plugin-signing.cjs');
const { installProblem } = require('./plugin-trust.cjs');
const { createHasher, IGNORED_NAMES } = require('./plugin-integrity.cjs');
const { readJson, writeJson } = require('../system/state/json-files.cjs');
const { compareVersions, isValidVersion, satisfies } = require('./plugin-version.cjs');
const { normalizeDependencies } = require('./plugin-dependencies.cjs');
const { checkCompatibility } = require('./plugin-host.cjs');
const { describePermissions } = require('./plugin-permissions.cjs');
const { readIndexStore, mediaType, LIMITS: STORE_LIMITS } = require('../sdk/store.cjs');
const { MANIFEST_FILES, manifestFile, manifestClash } = require('./manifest-file.cjs');
const { keptRef } = require('../sdk/plugin-refs.mjs');
const { isAtmos } = require('./atmos-name.cjs');

const KIND_FOLDER = { plugin: 'plugins', service: 'services' };
const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 1024 * 1024 * 1024;
// A package added from a file (installFromFile): read whole, so less.
const MAX_FILE_BYTES = 256 * 1024 * 1024;

/** Move a folder, copying when a rename can't (another volume). */
// Moves are renames: whole or not at all, so a retry finds either folder
// complete. A folder held for a moment (EBUSY, EPERM, EACCES) is tried
// again for under a second, then the move fails as a whole. Only across drives (which user
// data never spans) is it a copy.
const MOVE_RETRY_MS = [50, 100, 200, 400];
const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);
function moveFolder(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (error.code === 'EXDEV') {
        fs.cpSync(from, to, { recursive: true });
        fs.rmSync(from, { recursive: true, force: true });
        return;
      }
      if (!LOCKED.has(error.code) || attempt >= MOVE_RETRY_MS.length) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, MOVE_RETRY_MS[attempt]);
    }
  }
}

const ref = (kind, id) => `${kind}:${id}`;

// Services that were part of Atmos before they were packages, with the
// versions that do what Atmos did: a plugin written then, which uses
// one (its "invokes") without naming it as a dependency, brings it
// (installBuiltInRecommendations). Readers talk to Core, not to the
// service, so any version from the first will do.
const LEFT_CORE = Object.freeze({ location: '>=1.0.0' });

/** A validated index entry, or null. */
function readIndexEntry(item) {
  if (!item || typeof item !== 'object') return null;
  const { kind, id, version, file, size, sha256: hash } = item;
  if (!KIND_FOLDER[kind] || !VALID_ID.test(id || '') || !isValidVersion(version)) return null;
  // No escapes, queries or fragments: the name is joined to the source's address as it is.
  if (typeof file !== 'string' || !isSafeName(file) || /[%?#]/.test(file) || !file.endsWith(PACKAGE_EXTENSION)) return null;
  if (!Number.isInteger(size) || size <= 0 || size > MAX_PACKAGE_BYTES || !/^[0-9a-f]{64}$/.test(hash || '')) return null;
  return {
    kind, id, version, file, size, sha256: hash,
    publisher: typeof item.publisher === 'string' ? item.publisher : null,
    displayName: typeof item.displayName === 'string' ? item.displayName : null,
    description: typeof item.description === 'string' ? item.description : null,
    apiVersion: item.apiVersion,
    requires: item.requires,
    engines: item.engines && typeof item.engines === 'object' && !Array.isArray(item.engines) ? item.engines : undefined,
    dependencies: item.dependencies && typeof item.dependencies === 'object' ? item.dependencies : {},
    // What Settings shows before it's installed (store.cjs). Only shown: the
    // package itself is what's checked, approved and run.
    permissions: item.permissions && typeof item.permissions === 'object' && !Array.isArray(item.permissions) ? item.permissions : null,
    keyId: typeof item.keyId === 'string' && /^[0-9a-f]{8,64}$/.test(item.keyId) ? item.keyId : null,
    store: readIndexStore(item.store),
  };
}

/** What a package says it will ask for, in Settings's words; [] when it can't be read. */
function describeAsks(permissions) {
  if (!permissions) return [];
  try { return describePermissions(permissions, { everyHost: true }); } catch { return []; }
}

/**
 * A GitHub repository as a community source, from "github:owner/repo",
 * "owner/repo" after "github:", or a github.com address (with or without
 * .git, a trailing slash, or a path under the repository). Null if it
 * isn't one.
 */
function parseGitHub(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  let owner;
  let repo;
  const short = /^github:([^/\s]+)\/([^/\s]+)$/i.exec(value);
  if (short) [, owner, repo] = short;
  else {
    let url;
    try { url = new URL(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`); } catch { return null; }
    if (!/^(www\.)?github\.com$/i.test(url.hostname) || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null;
    [owner, repo] = url.pathname.split('/').filter(Boolean);
  }
  repo = (repo || '').replace(/\.git$/i, '');
  // GitHub's own rules: owners are letters, digits and single hyphens; repositories add . and _.
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner || '') || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || /^\.+$/.test(repo)) return null;
  // GitHub's names ignore case: one repository, one spelling.
  const name = `${owner}/${repo}`.toLowerCase();
  return { repo: name, location: `https://github.com/${name}/releases/latest/download/` };
}

/**
 * @param {object} options
 * @param {string} options.userData            Atmos's user-data folder
 * @param {(kind: 'plugins'|'services') => string} options.installedRoot
 * @param {Map} options.trustedKeys
 * @param {string[]} [options.builtInSourceFiles]  lists of sources shipped with Atmos
 * @param {string[]} [options.extraSources]        sources for this session only (development)
 * @param {{ location: string, name?: string }[]} [options.seedSources]
 *        the packages that come with Atmos (resources/extensions/packages in
 *        a personal build): a built-in source
 * @param {{ location: string, name?: string }[]} [options.setupSources]
 *        where the upgrade install takes packages
 *        from (default: seedSources; a release build: the official
 *        source on GitHub). None: nothing to install (running from source).
 * @param {(url: string) => Promise<Buffer>} [options.fetchUrl]  https downloads
 * @param {() => Array} [options.installed]        catalog entries of both kinds, with trust
 * @param {string} [options.appVersion]  this Atmos's version: a signed index's
 *        "core" entry newer than it is offered as "Atmos X is available"
 * @param {(kind: 'plugin'|'service', id: string) => boolean} [options.builtIn]
 *        the plugins Atmos ships with (core/built-in-extensions.json): an
 *        own copy already there is never installed over by the
 *        upgrade's install
 */
function createPluginManager({
  userData, installedRoot, trustedKeys, builtInSourceFiles = [], extraSources = [], seedSources = [], setupSources = seedSources,
  fetchUrl = null, downloadUrl = null, installed = () => [], warn = message => console.warn(message), appVersion = null,
  builtIn = () => false,
}) {
  const files = {
    seen: path.join(userData, 'extension-index-seen.json'),
    sources: path.join(userData, 'extension-sources.json'),
    pending: path.join(userData, 'extension-pending.json'),
    applied: path.join(userData, 'extension-applied.json'),
    cleanup: path.join(userData, 'extension-data-cleanup.json'),
    setup: path.join(userData, 'extension-setup.json'),
    community: path.join(userData, 'extension-community.json'),
    dataOwners: path.join(userData, 'extension-data-owners.json'),
    officialIds: path.join(userData, 'extension-official-ids.json'),
    declined: path.join(userData, 'extension-declined.json'),
    recommended: path.join(userData, 'extension-recommended.json'),
  };
  const dirs = {
    staging: path.join(userData, 'extension-staging'),
    previous: path.join(userData, 'extension-previous'),
  };
  let lastCheck = { checkedAt: null, sources: [], packages: [], core: null, coreSeen: false, featured: [] };

  // ── Sources ────────────────────────────────────────────────────────────

  function userSources() {
    const list = readJson(files.sources, null)?.sources;
    return Array.isArray(list) ? list.filter(item => typeof item?.location === 'string') : [];
  }

  /** "kind:id" → { source, repo, keyId, version } for sandboxed plugins installed from a repository. */
  function repoBindings() {
    const stored = readJson(files.community, null)?.extensions;
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  }

  function writeRepoBindings(bindings) {
    writeJson(files.community, { format: 1, extensions: bindings }, { backup: true });
  }

  /**
   * Whose each id's data is: { official: true }, or { source, repo, keyId }
   * of the repository (or file) a repository's copy came from. Recorded at
   * every install and kept when a plugin is removed with its data left,
   * so that an id installed later from someone else doesn't inherit what
   * the first one kept (its state, storage and origin are named by id).
   */
  function dataOwners() {
    const stored = readJson(files.dataOwners, null)?.extensions;
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  }

  function ownerOfBinding(binding) {
    return { source: binding.source, repo: binding.repo || null, keyId: binding.keyId || null };
  }

  /**
   * Two owners are one: both official, or the same repository (the same author's key, for files). An unsigned one that's
   * signed now is the same author's; a signed one that isn't any more may be anybody's.
   */
  function sameOwner(a, b) {
    if (a.official || b.official) return a.official === true && b.official === true;
    if (a.source !== b.source) return false;
    return a.source !== 'file' || !a.keyId || a.keyId === b.keyId;
  }

  function ownerName(owner) {
    if (owner.official) return 'Atmos';
    if (owner.repo) return `github.com/${owner.repo}`;
    return owner.source === 'file' ? 'a file' : 'another source';
  }

  /** Every source: built in, added by the user, and this session's extras. */
  function sources() {
    const out = [];
    const seen = new Set();
    const add = (location, origin, name, community = null) => {
      const key = location.trim();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ location: key, origin, name: name || null, ...(community ? { community: true, repo: community.repo } : {}) });
    };
    for (const seed of seedSources) add(seed.location, 'built-in', seed.name || 'Comes with Atmos');
    for (const file of builtInSourceFiles) {
      for (const item of readJson(file, null)?.sources || []) if (typeof item?.location === 'string') add(item.location, 'built-in', item.name);
    }
    for (const item of userSources()) {
      // A repository is read only from its GitHub address, whatever the file says.
      const github = item.community ? parseGitHub(`github:${item.repo || ''}`) : null;
      if (item.community && !github) continue;
      add(github ? github.location : item.location, 'user', item.name || github?.repo, github);
    }
    for (const location of extraSources) add(location, 'session');
    return out;
  }

  function isUrl(location) {
    return /^https?:\/\//i.test(location);
  }

  function validateLocation(location) {
    if (typeof location !== 'string' || !location.trim()) throw new Error('Enter a GitHub repository, a folder or an https:// address');
    const value = location.trim();
    if (isUrl(value)) {
      if (!/^https:\/\//i.test(value)) throw new Error('Sources on the web must use https://');
      return value;
    }
    // "~/folder" is read as a terminal would: in your home folder.
    const expanded = value === '~' || value.startsWith('~/') ? path.join(os.homedir(), value.slice(1)) : value;
    if (!path.isAbsolute(expanded)) throw new Error('Enter the full path of a folder, from / (or ~/)');
    const folder = path.resolve(expanded);
    // A plugin's own folder holds no packages: it's run with Develop from
    // a folder, which is what was meant (13 October: it was tried here).
    if (fs.existsSync(manifestFile(folder))) {
      throw new Error('That folder is a plugin, not a source of them: to run it, use Develop from a folder…');
    }
    return folder;
  }

  /**
   * Add a source: a GitHub repository (community), or a folder or https://
   * address with an index signed by an official key.
   */
  function addSource(location) {
    const github = parseGitHub(location);
    const list = userSources();
    if (github) {
      if (!list.some(item => item.location === github.location)) {
        list.push({ location: github.location, community: true, repo: github.repo, addedAt: new Date().toISOString() });
      }
    } else {
      const value = validateLocation(location);
      if (!list.some(item => item.location === value)) list.push({ location: value, addedAt: new Date().toISOString() });
    }
    writeJson(files.sources, { format: 1, sources: list });
    return sources();
  }

  function removeSource(location) {
    writeJson(files.sources, { format: 1, sources: userSources().filter(item => item.location !== location) });
    // Added again later, it starts afresh.
    const seen = readJson(files.seen, null)?.sources;
    if (seen && location in seen) {
      delete seen[location];
      try { writeJson(files.seen, { format: 1, sources: seen }, { backup: true }); } catch { /* only a newest time */ }
    }
    return sources();
  }

  async function readFrom(location, file, maxBytes) {
    if (isUrl(location)) {
      if (!fetchUrl) throw new Error('Web sources are not available here');
      const url = new URL(file, location.endsWith('/') ? location : `${location}/`).toString();
      const buffer = await fetchUrl(url, maxBytes);
      if (buffer.length > maxBytes) throw new Error(`${file} is too large`);
      return buffer;
    }
    const full = path.join(location, ...file.split('/'));
    const stat = await fs.promises.stat(full);
    if (stat.size > maxBytes) throw new Error(`${file} is too large`);
    return fs.promises.readFile(full);
  }

  /** Read and check one source's index. */
  async function readSource(source) {
    const index = JSON.parse((await readFrom(source.location, 'index.json', MAX_INDEX_BYTES)).toString('utf8'));
    if (index?.format !== 1 || !Array.isArray(index.packages)) throw new Error('index.json has an unsupported format');
    if (source.community) {
      // Unsigned is fine: each package is checked when it's downloaded, and
      // installs only as a sandboxed plugin you approve. No freshness
      // check: an unsigned time proves nothing, and a far-future one would
      // stop every later index.
      const packages = index.packages.map(readIndexEntry).filter(Boolean)
        .map(item => ({ ...item, publisher: isAtmos(item.publisher) ? null : item.publisher, source: source.location, community: true, repo: source.repo }));
      return { name: source.repo, packages, core: null };
    }
    const signature = checkIndexSignature(index, trustedKeys);
    if (!signature.ok) throw new Error(signature.reason);
    checkFreshness(source.location, index.generated);
    const packages = index.packages.map(readIndexEntry).filter(Boolean)
      .map(item => ({ ...item, source: source.location }));
    rememberOfficialIds(source.location, packages);
    // The newest Atmos, as the signed index states it ("core": { "version" }):
    // only that there is one, never where to get it.
    const core = isValidVersion(index.core?.version) ? { version: index.core.version } : null;
    const featured = Array.isArray(index.featured) ? index.featured.filter(id => typeof id === 'string' && VALID_ID.test(id)).slice(0, 8) : [];
    return { name: typeof index.name === 'string' ? index.name : null, packages, core, featured };
  }

  /**
   * The ids each Atmos's own source has listed in a signed index, so a
   * repository can't take one of them while that source is unreachable, or
   * after it stops listing one (28 Oct: the shell is released alone, its
   * index lists no packages, and the apps' ids, Atmos's to release again,
   * would otherwise have been anyone's). Kept once listed.
   */
  function rememberOfficialIds(location, packages) {
    const stored = readJson(files.officialIds, null)?.sources || {};
    const ids = [...new Set([...(Array.isArray(stored[location]) ? stored[location] : []), ...packages.map(item => item.id)])].sort();
    if (JSON.stringify(stored[location] || []) === JSON.stringify(ids)) return;
    try { writeJson(files.officialIds, { format: 1, sources: { ...stored, [location]: ids } }, { backup: true }); } catch (error) {
      warn(`[extensions] could not record ${location}'s plugins: ${error.message}`);
    }
  }

  function knownOfficialIds() {
    const stored = readJson(files.officialIds, null)?.sources || {};
    return new Set(Object.values(stored).flat().filter(id => typeof id === 'string'));
  }

  /**
   * Refuse an index older than the newest one already seen from the same
   * source (its signed "generated" time), and remember a newer one. Someone
   * who controls where a source points can then serve an old, genuinely
   * signed index to hide updates only until Atmos has seen a newer one. One
   * that doesn't say when it was made is refused too: every packer writes
   * the time (pack-plugins.cjs buildIndex), and without one any index,
   * however old, would pass.
   */
  function checkFreshness(location, generated) {
    const time = typeof generated === 'string' ? Date.parse(generated) : NaN;
    if (!Number.isFinite(time)) throw new Error('This source\u2019s index doesn\u2019t say when it was made, so it was not used');
    const seen = readJson(files.seen, null)?.sources || {};
    const newest = Date.parse(seen[location] || '');
    if (Number.isFinite(newest) && time < newest) {
      throw new Error(`This source's index (${generated}) is older than one Atmos has already seen (${seen[location]}), so it was not used`);
    }
    if (!Number.isFinite(newest) || time > newest) {
      try { writeJson(files.seen, { format: 1, sources: { ...seen, [location]: new Date(time).toISOString() } }, { backup: true }); } catch (error) {
        warn(`[extensions] could not record ${location}'s index time: ${error.message}`);
      }
    }
  }

  // ── What is installed, pending and available ──────────────────────────

  /** The folder a pending install of `kind` `id` is staged in, or null (an update applied while Atmos runs looks first). */
  function stagedFolder(kind, id) {
    const change = pendingChanges().find(item => item.action === 'install' && item.kind === kind && item.id === id);
    if (!change?.staged) return null;
    const folder = path.join(userData, change.staged);
    return path.resolve(folder).startsWith(path.resolve(dirs.staging) + path.sep) && fs.existsSync(folder) ? folder : null;
  }

  function pendingChanges() {
    const list = readJson(files.pending, null)?.changes;
    return Array.isArray(list) ? list : [];
  }

  function writePending(changes) {
    writeJson(files.pending, { format: 1, changes });
  }

  function appliedRecords() {
    const list = readJson(files.applied, null)?.applied;
    return Array.isArray(list) ? list : [];
  }

  /** The best version of each package across sources that this Core can run. */
  function bestPackages(packages) {
    const best = new Map();
    for (const item of packages) {
      const compatibility = checkCompatibility({ apiVersion: item.apiVersion, requires: item.requires, engines: item.engines }, { appVersion });
      if (!compatibility.compatible) continue;
      const key = ref(item.kind, item.id);
      if (!best.has(key) || compareVersions(item.version, best.get(key).version) > 0) best.set(key, item);
    }
    return best;
  }

  /**
   * Check every source for packages and updates. Reads the indexes only.
   * Returns status().
   */
  async function checkForUpdates() {
    const results = [];
    const packages = [];
    let core = null;
    let coreSeen = false;
    const featured = [];
    for (const source of sources()) {
      try {
        const read = await readSource(source);
        packages.push(...read.packages);
        for (const id of read.featured || []) if (!featured.includes(id)) featured.push(id);
        if (read.core) coreSeen = true;
        if (read.core && (!core || compareVersions(read.core.version, core.version) > 0)) core = read.core;
        results.push({ ...source, ok: true, name: source.name || read.name, packages: read.packages.length, error: null });
      } catch (error) {
        results.push({ ...source, ok: false, packages: 0, error: error.code === 'ENOENT' ? 'Not found' : error.message });
      }
    }
    lastCheck = { checkedAt: new Date().toISOString(), sources: results, packages: withoutTakenIds(packages, results), core, coreSeen, featured };
    return status();
  }

  /**
   * A repository's packages whose id isn't theirs to use are dropped, and each
   * source's card says which ("refused"): an id Atmos's own sources list,
   * Atmos's own copy installed here has, or Atmos ships with; or one already
   * installed from another repository. Two repositories offering the same
   * new id: the one listed first is used.
   */
  function withoutTakenIds(packages, results = []) {
    // Ids, whatever the kind: a service can't take another's plugin's id (its
    // data folder in user data is named by id alone). They're also those Atmos's
    // own sources listed before, should one be unreachable.
    const official = new Set([...knownOfficialIds(), ...packages.filter(item => !item.community).map(item => item.id)]);
    const present = installedByRef();
    for (const entry of present.values()) if (atmosOwn(entry)) official.add(entry.id);
    const bindings = repoBindings();
    const owner = new Map();
    const refused = new Map();
    const kept = packages.filter(item => {
      if (!item.community) return true;
      const key = ref(item.kind, item.id);
      let why = null;
      if (official.has(item.id) || builtIn('plugin', item.id) || builtIn('service', item.id)) why = 'Atmos\'s own source has this id';
      else if ([...present.values()].some(entry => entry.id === item.id && entry.kind !== item.kind)) why = `another installed plugin has this id`;
      else if (bindings[key] && bindings[key].source !== item.source) why = `already installed from ${bindings[key].repo || (bindings[key].source === 'file' ? 'a file' : 'another source')}`;
      else if (keptRef(key) !== key) why = 'Atmos keeps this id for a plugin of its own'; // "plugin:location" is service:location
      else if (owner.has(key) && owner.get(key) !== item.source) why = 'another repository you added has this id';
      if (why) {
        if (!refused.has(item.source)) refused.set(item.source, []);
        refused.get(item.source).push({ kind: item.kind, id: item.id, reason: why });
        return false;
      }
      owner.set(key, item.source);
      return true;
    });
    for (const result of results) if (refused.has(result.location)) result.refused = refused.get(result.location);
    return kept;
  }

  /** Atmos's own copy of an id: in its files, or signed with one of its keys. Only keeps a repository from taking the name. */
  function atmosOwn(entry) {
    return entry.source === 'core' || entry.source === 'bundled' || entry.signature?.known === true;
  }

  function installedByRef() {
    return new Map(installed().map(entry => [ref(entry.kind, entry.id), entry]));
  }

  /**
   * Whether a package is a newer (or the same) version of what's installed,
   * rather than something to install over it: a package from Atmos's sources
   * over Atmos's own copy, or a repository's over the copy installed from that
   * repository. (A copy added by hand is replaced by either.)
   * `bindings`: repoBindings(), read once by the caller.
   */
  function sameLine(item, entry, bindings) {
    if (!item.community) return atmosOwn(entry);
    return !atmosOwn(entry) && bindings[ref(item.kind, item.id)]?.source === item.source;
  }

  /**
   * Optional dependencies worth offering: for each package on a source, each
   * change waiting for a restart and each installed plugin, the optional
   * dependencies a source has that are neither installed (in range) nor
   * about to be. "plugin:finance" → [{ kind, id, version, displayName, description, size }].
   * Installing one is the user's choice; install() pulls in only those marked
   * "recommended" (on a first install, or the update that first recommends
   * one; never one the user removed or cancelled, which stays offered).
   */
  function optionalOffers(best, present, pending) {
    const coming = new Set(pending.filter(change => change.action === 'install').map(change => ref(change.kind, change.id)));
    const going = new Set(pending.filter(change => change.action === 'remove').map(change => ref(change.kind, change.id)));
    const declared = new Map();
    for (const item of best.values()) declared.set(ref(item.kind, item.id), item.dependencies);
    for (const entry of present.values()) {
      const key = ref(entry.kind, entry.id);
      if (!declared.has(key) && !going.has(key) && atmosOwn(entry)) declared.set(key, entry.manifest?.dependencies);
    }
    const offers = {};
    for (const [key, dependencies] of declared) {
      const list = [];
      for (const dep of normalizeDependencies({ dependencies }).list) {
        if (!dep.optional) continue;
        const target = ref(dep.kind, dep.id);
        const have = present.get(target);
        if (coming.has(target) || (have && !going.has(target) && atmosOwn(have) && satisfies(have.version, dep.range))) continue;
        const item = best.get(target);
        if (!item || !satisfies(item.version, dep.range)) continue;
        list.push({ kind: item.kind, id: item.id, version: item.version, displayName: item.displayName, description: item.description, size: item.size });
      }
      if (list.length) offers[key] = list;
    }
    return offers;
  }

  /** A package's dependencies with display names: [{ kind, id, name, optional }]. */
  function namedDependencies(dependencies, best, present) {
    return normalizeDependencies({ dependencies }).list.map(dep => {
      const key = ref(dep.kind, dep.id);
      const known = best.get(key)?.displayName || present.get(key)?.manifest?.displayName;
      const name = known || dep.id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
      return { kind: dep.kind, id: dep.id, name, optional: dep.optional, system: present.get(key)?.access === 'system' };
    });
  }

  /** Everything Settings shows: sources, packages with what can be done, pending changes. */
  function status() {
    const present = installedByRef();
    const pending = pendingChanges();
    const pendingBy = new Map(pending.map(change => [ref(change.kind, change.id), change]));
    const best = bestPackages(lastCheck.packages);
    const bindings = repoBindings();
    const packages = [...best.values()].map(item => {
      const entry = present.get(ref(item.kind, item.id));
      const change = pendingBy.get(ref(item.kind, item.id)) || null;
      let action = 'install';
      if (entry?.access === 'system') action = 'none';
      else if (entry && sameLine(item, entry, bindings) && entry.version && isValidVersion(entry.version)) {
        action = compareVersions(item.version, entry.version) > 0 ? 'update' : 'none';
      }
      return {
        kind: item.kind, id: item.id, version: item.version, displayName: item.displayName, description: item.description,
        publisher: item.publisher, size: item.size, source: item.source,
        store: item.store, asks: describeAsks(item.permissions), keyId: item.keyId,
        ...(item.community ? { community: true, repo: item.repo } : {}),
        installedVersion: entry?.version || null, installedAccess: entry?.access || null, installedOwn: !!entry && atmosOwn(entry), installedSource: entry?.source || null,
        action, pending: change, dependencies: namedDependencies(item.dependencies, best, present),
      };
    });
    return {
      checkedAt: lastCheck.checkedAt,
      featured: lastCheck.featured || [],
      sources: lastCheck.checkedAt ? lastCheck.sources : sources().map(source => ({ ...source, ok: null })),
      packages,
      pending,
      optional: optionalOffers(best, present, pending),
      missing: missingDependencies(present, pending, best),
      applied: appliedRecords(),
      updates: packages.filter(item => item.action === 'update' && !item.pending).length,
      // "Atmos X is available": the newest version a source's signed index
      // names, when it is newer than this one. `seen` says a
      // source answered with a "core" entry at all (offline, nothing is
      // known either way).
      core: (() => {
        const newer = lastCheck.core && isValidVersion(appVersion) && compareVersions(lastCheck.core.version, appVersion) > 0;
        return {
          current: appVersion,
          available: newer ? lastCheck.core.version : null,
          seen: lastCheck.coreSeen === true,
        };
      })(),
    };
  }

  // ── Install and update ─────────────────────────────────────────────────

  /**
   * Plugins the user removed, or whose install they cancelled
   * ("service:location"): a recommended dependency never brings one back,
   * whichever plugin recommends it; installing it by hand does.
   */
  function declined() {
    const list = readJson(files.declined, null)?.declined;
    return new Set(Array.isArray(list) ? list.filter(item => typeof item === 'string') : []);
  }
  function setDeclined(key, on) {
    const set = declined();
    if (set.has(key) === on) return;
    if (on) set.add(key); else set.delete(key);
    try { writeJson(files.declined, { format: 1, declined: [...set].sort() }); } catch (error) { warn(`[extensions] couldn't record ${key} as removed by you: ${error.message}`); }
  }

  /**
   * The packages installing kind:id needs: itself and any required
   * dependency that is missing or too old, from the sources, plus the
   * recommended optional ones a source has.
   */
  function plan(kind, id, { recommendedBy = null, packages = lastCheck.packages } = {}) {
    const best = bestPackages(packages);
    const present = installedByRef();
    const pending = new Map(pendingChanges().filter(change => change.action === 'install').map(change => [ref(change.kind, change.id), change]));
    const steps = [];
    const visiting = new Set();
    const removedByYou = declined();
    const bindings = repoBindings();
    const visit = (targetKind, targetId, range, neededBy, recommended = false, officialParent = false) => {
      const key = ref(targetKind, targetId);
      if (visiting.has(key) || steps.some(step => ref(step.kind, step.id) === key)) return;
      const entry = present.get(key);
      const staged = pending.get(key);
      const candidate = best.get(key);
      const have = staged?.version || (entry && (candidate ? sameLine(candidate, entry, bindings) : atmosOwn(entry)) ? entry.version : null);
      if (neededBy && have && satisfies(have, range)) return;
      // A package from Atmos's sources never pulls in a repository's.
      const item = officialParent && candidate?.community ? null : candidate;
      if (!item || (range && !satisfies(item.version, range))) {
        throw new Error(neededBy
          ? `${neededBy} needs ${targetId}${range && range !== '*' ? ` ${range}` : ''}, which none of your sources has`
          : `No source has ${targetId}`);
      }
      visiting.add(key);
      // What the version it has (staged, else installed) already recommended.
      const current = staged ? readJson(manifestFile(path.join(userData, staged.staged || '')), null) : entry?.manifest;
      const before = have && current ? normalizeDependencies({ dependencies: current.dependencies }).list : [];
      const isNew = dep => !before.some(old => old.kind === dep.kind && old.id === dep.id && old.recommended);
      for (const dep of normalizeDependencies({ dependencies: item.dependencies }).list) {
        if (!dep.optional) visit(dep.kind, dep.id, dep.range, item.displayName || item.id, false, !item.community);
        // A recommended optional dependency comes too on a first install,
        // or with the update that first recommends it, when a source has it; not with a later
        // update, and never one the user removed or cancelled (declined()).
        // Without it the plugin still installs.
        else if (dep.recommended && !removedByYou.has(ref(dep.kind, dep.id)) && (!have || isNew(dep))) {
          const offered = best.get(ref(dep.kind, dep.id));
          if (offered && satisfies(offered.version, dep.range) && (item.community || !offered.community)) visit(dep.kind, dep.id, dep.range, item.displayName || item.id, true, !item.community);
        }
      }
      visiting.delete(key);
      steps.push({ ...item, reason: neededBy ? (recommended ? 'recommended' : 'dependency') : (have ? 'update' : 'install') });
    };
    // A built-in plugin's recommendation (installBuiltInRecommendations):
    // that plugin's range, and said to come with it.
    if (recommendedBy) visit(kind, id, recommendedBy.range, recommendedBy.name, true, true);
    else visit(kind, id, null, null);
    return steps;
  }

  /**
   * Download, check and unpack one package into staging. A web source's
   * package is written to a file as it comes (downloadUrl), and read,
   * checked and unpacked on a worker thread: the main process never holds
   * it, nor its files.
   */
  async function stage(item) {
    fs.mkdirSync(dirs.staging, { recursive: true });
    const temp = path.join(dirs.staging, `.unpack-${process.pid}-${crypto.randomUUID()}`);
    let downloaded = null;
    try {
      let file;
      if (isUrl(item.source)) {
        if (!fetchUrl && !downloadUrl) throw new Error('Web sources are not available here');
        const url = new URL(item.file, item.source.endsWith('/') ? item.source : `${item.source}/`).toString();
        downloaded = `${temp}.atmos`;
        // Never more than the signed index says the package is.
        if (downloadUrl) await downloadUrl(url, downloaded, item.size);
        else await fs.promises.writeFile(downloaded, await fetchUrl(url, item.size));
        file = downloaded;
      } else {
        file = path.join(item.source, ...item.file.split('/'));
        if ((await fs.promises.stat(file)).size > item.size) throw new Error(`${item.file} is too large`);
      }
      let unpacked;
      try {
        unpacked = await unpackPackageInWorker({ file, dir: temp, size: item.size, sha256: item.sha256 });
      } catch (error) {
        throw error.code === 'EMISMATCH' ? new Error(`${item.file} doesn't match the source's index`) : error;
      }
      return finishStaging(item, temp, unpacked.files);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
      if (downloaded) fs.rmSync(downloaded, { force: true });
    }
  }

  /** A hasher that takes the hashes of a package's files as its worker wrote them. */
  function unpackedHasher(dir, unpackedFiles) {
    return createHasher(null, { known: new Map(unpackedFiles.map(({ name, sha256: hash }) => [path.join(dir, name), hash])) });
  }

  /**
   * A package unpacked into `temp` (stage, installFromFile), checked
   * (checkPackage), moved to its staging folder.
   */
  function finishStaging(item, temp, unpackedFiles) {
    const target = path.join(dirs.staging, `${item.kind}-${item.id}-${item.version}`);
    const manifest = readJson(manifestFile(temp), null);
    if (!manifest || manifest.version !== item.version) throw new Error(`${item.file} is not version ${item.version} of ${item.id}`);
    const hasher = unpackedHasher(temp, unpackedFiles);
    const checked = checkPackage(item, temp, manifest, hasher);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(temp, target);
    return item.community ? { dir: target, community: checked } : { dir: target };
  }

  function checkPackage(item, dir, manifest, hasher = createHasher(null)) {
    if (manifest.id !== undefined && manifest.id !== item.id) throw new Error(`${item.file} is ${manifest.id}, not ${item.id}`);
    // Files neither a signature nor an approval would cover (they're left
    // out of both), or that Atmos never serves, or called after what every
    // object has ("__proto__"): a package has none.
    const hidden = listAll(dir).find(rel => rel.split('/').some(part => part.startsWith('.') || IGNORED_NAMES.has(part)) || OBJECT_NAMES.has(rel.split('/').at(-1)));
    if (hidden) throw new Error(`${item.file} contains ${hidden}, which a package can't have`);
    const problem = manifestClash(dir) || installProblem({ manifest });
    if (problem) throw new Error(`${item.displayName || item.id} can't be installed: ${problem}`);
    const author = verifyAuthorSignature(dir, { kind: item.kind, id: item.id, manifest, hasher, trustedKeys });
    if (author.status === 'invalid') throw new Error(`${item.file}'s signature doesn't match its files: ${author.reason}`);
    // However it's written ("Atmos", " ATMOS "): only Atmos's own keys can say so.
    if (typeof manifest.publisher === 'string' && isAtmos(manifest.publisher) && !(author.status === 'signed' && author.known)) {
      throw new Error(`${item.file} says its publisher is Atmos, and it isn't signed with one of Atmos's keys`);
    }
    const keyId = author.status === 'signed' ? author.keyId : null;
    const key = author.status === 'signed' ? author.keyFingerprint : null;
    const before = repoBindings()[ref(item.kind, item.id)];
    // The author's key, remembered across unsigned versions: signed with
    // another key than the last signed version, or not signed after one was.
    const lastKey = before?.lastKey || null;
    const keyChanged = !!lastKey && key !== lastKey;
    return { source: item.source, repo: item.repo, keyId, key, lastKey: key || lastKey, keyChanged };
  }

  /** Every file under dir, dot files and all (relative, forward slashes). */
  function listAll(dir, base = dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) listAll(full, base, out);
      else out.push(path.relative(base, full).split(path.sep).join('/'));
    }
    return out;
  }

  /**
   * A package from a file you chose (Settings → Plugins → Add from file),
   * installed at the next start, as every install is. Checked as any package
   * is (checkPackage: nothing that could never be approved, the author's
   * signature) and its id as a repository's: never Atmos's own, nor one installed from a
   * repository (remove that first). Its id, kind and version come from the
   * index.json beside it (pack.cjs writes both) when that lists this very
   * file; else from its signature (what its author signed it as), plugin.json
   * and the file's name (<id>-<version>.atmos). It has no source, so it never
   * updates itself; another file of it can replace it. What it needs
   * (required dependencies) comes from the sources when one has it; what
   * none has is in `missing` (status().missing). Returns { changes, missing, status }.
   */
  async function installFromFile(filePath) {
    const result = await installFromFiles([filePath]);
    if (result.results[0]?.error) throw new Error(result.results[0].error);
    return { changes: result.changes, missing: result.missing, status: result.status };
  }

  /**
   * Several files at once (Add from a file, more than one chosen): each is
   * installed as installFromFile's is, one failing doesn't stop the others,
   * and what one needs another brings. Returns { results: [{ file, changes }
   * or { file, error }] in the order given, changes (every file's and the
   * dependencies the sources brought), missing (what still isn't there, for
   * this batch's plugins), status }. `sha256`: the file you looked at, so another in its place is refused.
   */
  async function installFromFiles(filePaths, { sha256 = null } = {}) {
    const list = Array.isArray(filePaths) ? filePaths : [filePaths];
    const results = new Array(list.length).fill(null);
    const opened = [];
    try {
      for (const [index, filePath] of list.entries()) {
        try {
          const one = await openFile(filePath);
          opened.push({ index, ...one });
          if (sha256 && one.unpacked.sha256 !== sha256) throw new Error(`${one.file} changed since you looked at it`);
        } catch (error) {
          results[index] = { file: path.basename(String(filePath || '')), error: error.message };
        }
      }
      // A bare dependency id means a service: an unsigned package without an
      // index that another one names that way is that service.
      const wanted = servicesNamed(opened.map(item => item.manifest));
      for (const item of opened) {
        if (results[item.index]) continue;
        try {
          results[item.index] = { file: item.file, changes: stageOpened(item, wanted) };
        } catch (error) {
          results[item.index] = { file: item.file, error: error.message };
        }
      }
    } finally {
      for (const item of opened) fs.rmSync(item.temp, { recursive: true, force: true });
    }
    const added = results.flatMap(result => result?.changes || []);
    const brought = added.length ? await fileDependencies(added) : [];
    const mine = new Set(added.map(change => ref(change.kind, change.id)));
    const current = status();
    return {
      results,
      changes: [...added, ...brought],
      missing: current.missing.filter(item => mine.has(ref(item.kind, item.id))),
      status: current,
    };
  }

  /** A package file checked and unpacked into a temporary folder: { file, temp, unpacked, manifest }. */
  async function openFile(filePath) {
    const file = path.basename(String(filePath || ''));
    if (!file.endsWith(PACKAGE_EXTENSION)) throw new Error(`Choose a ${PACKAGE_EXTENSION} file (npm run pack makes one)`);
    let stat;
    try { stat = fs.statSync(filePath); } catch { throw new Error(`${file} can't be read`); }
    if (!stat.isFile()) throw new Error(`${file} isn't a file`);
    if (stat.size > MAX_FILE_BYTES) throw new Error(`${file} is bigger than a plugin can be (${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB)`);
    fs.mkdirSync(dirs.staging, { recursive: true });
    const temp = path.join(dirs.staging, `.unpack-${process.pid}-${crypto.randomUUID()}`);
    try {
      let unpacked;
      try { unpacked = await unpackPackageInWorker({ file: filePath, dir: temp, maxBytes: MAX_FILE_BYTES }); } catch (error) { throw new Error(`${file} isn't an Atmos package (${error.message})`); }
      const manifest = unpacked.files.some(entry => MANIFEST_FILES.includes(entry.name)) ? readJson(manifestFile(temp), null) : null;
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error(`${file} has no plugin.json that can be read`);
      if (!isValidVersion(manifest.version)) throw new Error(`${file}'s plugin.json has no version`);
      return { filePath, file, temp, unpacked, manifest };
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw error;
    }
  }

  /** The service ids these manifests name: bare dependencies and "service:<id>" ones, and "invokes". */
  function servicesNamed(manifests) {
    const out = new Set();
    for (const manifest of manifests) {
      for (const dep of normalizeDependencies(manifest).list) if (dep.kind === 'service') out.add(dep.id);
      const invokes = manifest?.permissions?.invokes;
      if (Array.isArray(invokes)) for (const name of invokes.map(keptRef)) if (typeof name === 'string' && name.startsWith('service:')) out.add(name.slice(8));
    }
    return out;
  }

  /** The manifests of what's installed and of what waits to be. */
  function knownManifests() {
    const out = installed().map(entry => entry.manifest).filter(Boolean);
    for (const change of pendingChanges()) {
      if (change.action !== 'install' || typeof change.staged !== 'string') continue;
      const manifest = readJson(manifestFile(path.join(userData, change.staged)), null);
      if (manifest) out.push(manifest);
    }
    return out;
  }

  /**
   * Which kind a file's package is, without an index.json listing it:
   * what its author signed it as (verifyAuthorSignature checks that the
   * signature is good, and refuses the package otherwise); unsigned, a
   * service when it's shaped as one (a library, a service's contract) or
   * when another plugin (installed, waiting, or in the same batch) names
   * its id as a service; else a plugin.
   */
  function kindOfFile(temp, manifest, id, wanted) {
    const signed = readJson(path.join(temp, SIGNATURE_FILE), null)?.payload;
    if (signed && KIND_FOLDER[signed.kind]) return { kind: signed.kind, signedId: typeof signed.id === 'string' ? signed.id : null };
    if (id && keptRef(`plugin:${id}`) !== `plugin:${id}`) return { kind: 'service', signedId: null }; // one of those there are (Location)
    if (manifest.library === true || (manifest.contract && typeof manifest.contract === 'object')) return { kind: 'service', signedId: null };
    if (id && (wanted.has(id) || servicesNamed(knownManifests()).has(id))) return { kind: 'service', signedId: null };
    return { kind: 'plugin', signedId: null };
  }

  /** Which plugin an opened package is, and whether it may be installed from a file: { item, own }. Throws why not. */
  function identify({ filePath, file, temp, unpacked, manifest }, wanted = new Set()) {
    const hash = unpacked.sha256;
    const listed = (readJson(path.join(path.dirname(filePath), 'index.json'), null)?.packages || [])
      .find(item => item?.file === file && item.sha256 === hash && item.version === manifest.version) || null;
    const named = file.slice(0, -PACKAGE_EXTENSION.length);
    const fromName = named.endsWith(`-${manifest.version}`) ? named.slice(0, -(manifest.version.length + 1)) : named;
    const guess = typeof manifest.id === 'string' ? manifest.id : fromName;
    const found = listed ? { kind: listed.kind, signedId: null } : kindOfFile(temp, manifest, guess, wanted);
    const kind = found.kind;
    const id = listed?.id || (typeof manifest.id === 'string' ? manifest.id
      : found.signedId && VALID_ID.test(found.signedId) ? found.signedId : fromName);
    if (!KIND_FOLDER[kind]) throw new Error(`${file}'s index.json gives a kind Atmos doesn't have`);
    if (!VALID_ID.test(id)) throw new Error(`${file} doesn't say which plugin it is: name it <id>-<version>${PACKAGE_EXTENSION} (npm run pack does)`);
    // Signed with one of Atmos's own keys, it's an update of Atmos's own copy,
    // from the repository that's now kept in: not someone else's taking its id.
    // Its data stays (no binding to a file: finishStaging's `community` below).
    const author = verifyAuthorSignature(temp, { kind, id, manifest, hasher: unpackedHasher(temp, unpacked.files), trustedKeys });
    const own = author.status === 'signed' && author.known === true;
    // Otherwise its id is its own, as a repository's must be (withoutTakenIds).
    const present = installedByRef();
    const official = new Set(knownOfficialIds());
    for (const entry of present.values()) if (atmosOwn(entry)) official.add(entry.id);
    if (!own && (official.has(id) || builtIn('plugin', id) || builtIn('service', id))) throw new Error(`Atmos's own source has the id ${id}`);
    if (!own && keptRef(ref(kind, id)) !== ref(kind, id)) throw new Error(`Atmos keeps the id ${id} for a plugin of its own`);
    const other = [...present.values()].find(entry => entry.id === id && entry.kind !== kind);
    if (other) throw new Error(`Another installed plugin (a ${other.kind}) has the id ${id}: remove it first`);
    const bound = repoBindings()[ref(kind, id)];
    if (!own && bound && bound.source !== 'file') throw new Error(`${manifest.displayName || id} is installed from ${bound.repo ? `github.com/${bound.repo}` : 'a source'}: remove it first to add it from a file`);
    return { own, item: { kind, id, version: manifest.version, file, displayName: typeof manifest.displayName === 'string' ? manifest.displayName : null, source: 'file', repo: null, community: true } };
  }

  /**
   * A package file looked into and left alone (Files' preview): checked as installing it would, then `look({ kind, id,
   * manifest, dir, sha256, own, keyId, keyChanged })` while it's unpacked in a folder of its own, gone after.
   */
  async function withPackage(filePath, look) {
    const opened = await openFile(filePath);
    try {
      const { item, own } = identify(opened);
      const checked = checkPackage(item, opened.temp, opened.manifest, unpackedHasher(opened.temp, opened.unpacked.files));
      return await look({ kind: item.kind, id: item.id, manifest: opened.manifest, dir: opened.temp, sha256: opened.unpacked.sha256, own, keyId: checked.keyId, keyChanged: checked.keyChanged });
    } finally { fs.rmSync(opened.temp, { recursive: true, force: true }); }
  }

  /** What a removal still waiting for the next start asked for, for the install that takes its place: it's a new one then. */
  function removedFirst(changes, kind, id) {
    const before = changes.find(change => change.kind === kind && change.id === id);
    if (before?.action !== 'remove' && !before?.afterRemoval) return {};
    return { afterRemoval: true, ...(before.deleteData === true ? { deleteData: true } : {}) };
  }

  function stageOpened(opened, wanted = new Set()) {
    const { file, temp, unpacked } = opened;
    const { item, own } = identify(opened, wanted);
    const { kind, id } = item;
    const { dir, community } = finishStaging(item, temp, unpacked.files);
    const pending = pendingChanges();
    const changes = pending.filter(change => !(change.kind === kind && change.id === id));
    changes.push({
      action: 'install', kind, id, version: item.version, reason: 'file', displayName: item.displayName,
      staged: path.relative(userData, dir), requestedAt: new Date().toISOString(), ...removedFirst(pending, kind, id), ...(own ? {} : { community: { ...community, file } }),
    });
    writePending(changes);
    return [{ kind, id, version: item.version, reason: 'file', displayName: item.displayName, ...(own ? {} : { community: { ...community, file } }) }];
  }

  /**
   * What the plugins just added from files need and don't have: each
   * required dependency neither installed nor waiting (in its range), from
   * the sources when one has it (as install() brings one). Whatever no
   * source has stays missing (status().missing). Returns the changes made.
   */
  async function fileDependencies(added) {
    const brought = [];
    for (const change of added) {
      const pending = pendingChanges().find(item => item.action === 'install' && item.kind === change.kind && item.id === change.id);
      const manifest = pending?.staged ? readJson(manifestFile(path.join(userData, pending.staged)), null) : null;
      for (const dep of normalizeDependencies(manifest).list) {
        if (dep.optional || dependencyMet(dep)) continue;
        try {
          if (!lastCheck.checkedAt) await checkForUpdates();
          const best = bestPackages(lastCheck.packages).get(ref(dep.kind, dep.id));
          if (!best || !satisfies(best.version, dep.range)) continue;
          const steps = plan(dep.kind, dep.id, { packages: lastCheck.packages }).map(step => (ref(step.kind, step.id) === ref(dep.kind, dep.id) ? { ...step, reason: 'dependency' } : step));
          brought.push(...(await stageSteps(steps)));
        } catch (error) {
          warn(`[extensions] couldn't bring ${dep.id} for ${change.id}: ${error.message}`);
        }
      }
    }
    return brought;
  }

  /** Whether a dependency is installed (and not being removed) or waiting to be, in its range. */
  function dependencyMet(dep, present = installedByRef(), pending = pendingChanges()) {
    const key = ref(dep.kind, dep.id);
    const change = pending.find(item => ref(item.kind, item.id) === key);
    if (change) return change.action === 'install' && satisfies(change.version, dep.range);
    const entry = present.get(key);
    return !!entry && satisfies(entry.version || entry.manifest?.version, dep.range);
  }

  /**
   * For each plugin waiting to be installed, the required dependencies
   * that are neither installed nor waiting: [{ kind, id, name, needs: [{
   * kind, id, name, range }] }]. One added from a file whose dependency no
   * source has says so at once, not after the restart.
   */
  function missingDependencies(present, pending, best) {
    const out = [];
    const going = new Set(pending.filter(change => change.action === 'remove').map(change => ref(change.kind, change.id)));
    const kept = new Map([...present].filter(([key]) => !going.has(key)));
    const nameOf = (kind, id) => best.get(ref(kind, id))?.displayName || present.get(ref(kind, id))?.manifest?.displayName
      || pending.find(change => change.kind === kind && change.id === id)?.displayName
      || id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    for (const change of pending) {
      if (change.action !== 'install' || typeof change.staged !== 'string') continue;
      const manifest = readJson(manifestFile(path.join(userData, change.staged)), null);
      const needs = normalizeDependencies(manifest).list
        .filter(dep => !dep.optional && !dependencyMet(dep, kept, pending))
        .map(dep => ({ kind: dep.kind, id: dep.id, name: nameOf(dep.kind, dep.id), range: dep.range }));
      if (needs.length) out.push({ kind: change.kind, id: change.id, name: change.displayName || nameOf(change.kind, change.id), needs });
    }
    return out;
  }

  /**
   * Install or update kind:id (and what it needs) at the next start.
   * Returns { changes, status }. `recommendedBy` ({ name, range }): one a
   * built-in plugin recommends, not installed by hand. `packages`: what
   * to plan from instead of the last check's (the setup sources').
   */
  async function install(kind, id, { recommendedBy = null, packages = null } = {}) {
    if (!packages && !lastCheck.checkedAt) await checkForUpdates();
    const steps = plan(kind, id, { recommendedBy, packages: packages || lastCheck.packages });
    const changes = await stageSteps(steps);
    // Installed by hand: recommendations may bring it back again later.
    if (!recommendedBy) setDeclined(ref(kind, id), false);
    return { changes, status: status() };
  }

  /** Stage what plan() gave and write it as waiting for the next start. Returns the changes. */
  async function stageSteps(steps) {
    const staged = [];
    for (const item of steps) staged.push({ item, ...(await stage(item)) });
    const pending = pendingChanges();
    const changes = pending.filter(change => !staged.some(({ item }) => change.kind === item.kind && change.id === item.id));
    for (const { item, dir, community } of staged) {
      changes.push({
        action: 'install', kind: item.kind, id: item.id, version: item.version, reason: item.reason,
        displayName: item.displayName, staged: path.relative(userData, dir), requestedAt: new Date().toISOString(),
        ...removedFirst(pending, item.kind, item.id), ...(community ? { community } : {}),
      });
    }
    writePending(changes);
    return staged.map(({ item, community }) => ({ kind: item.kind, id: item.id, version: item.version, reason: item.reason, ...(community ? { community } : {}) }));
  }

  /**
   * What Atmos itself brings, the first time each is due: installed as an
   * update that first recommends one brings it (plan()).
   *  - What the plugins Atmos comes with (Atmos Browser) recommend:
   *    Atmos ships them inside its own updates, so the manager never plans
   *    one; this is that step for them. Not after a first start that chose
   *    "Just Atmos Browser": that choice stands (Settings offers them instead).
   *  - A service that was part of Atmos before it was a package (Location,
   *    0.21), for an installed plugin that runs and uses it (its
   *    "invokes") without naming it as a dependency: one written when Atmos
   *    had it, which would find nothing there. One that names it chose
   *    already (a required one came with it; an optional one is its call).
   *    Whatever the first start chose.
   * Each is looked at once (extension-recommended.json): one the user
   * removed, or removes later, stays removed; one no source has yet
   * (offline) is looked at again next time. Only a package from Atmos's sources, from
   * the last check's (or `packages`, the setup sources'). Returns the
   * changes staged.
   */
  let recommending = null;
  function installBuiltInRecommendations(packages = null) {
    // One at a time: two checks at once (the timer's and a click) stage it once.
    if (!recommending) recommending = recommendBuiltIns(packages).finally(() => { recommending = null; });
    return recommending;
  }
  async function recommendBuiltIns(packages) {
    if (!packages && !lastCheck.checkedAt) return [];
    const skipped = readJson(files.setup, null)?.how === 'skipped';
    const stored = readJson(files.recommended, null)?.looked;
    const looked = stored && typeof stored === 'object' ? { ...stored } : {};
    const present = installedByRef();
    const pending = new Set(pendingChanges().filter(change => change.action === 'install').map(change => ref(change.kind, change.id)));
    const best = bestPackages(packages || lastCheck.packages);
    const removedByYou = declined();
    const changes = [];
    let changed = false;
    // `entry` recommends `dep`: staged once, said to come with it.
    const bring = async (entry, dep) => {
      const by = ref(entry.kind, entry.id);
      const key = ref(dep.kind, dep.id);
      const done = new Set(Array.isArray(looked[by]) ? looked[by] : []);
      if (done.has(key)) return;
      if (!present.get(key) && !pending.has(key) && !removedByYou.has(key)) {
        const offered = best.get(key);
        // No source has it yet: next time.
        if (!offered || offered.community || !satisfies(offered.version, dep.range)) return;
        try {
          const result = await install(dep.kind, dep.id, { recommendedBy: { name: entry.manifest?.displayName || entry.id, range: dep.range }, packages });
          changes.push(...result.changes);
          pending.add(key);
        } catch (error) {
          warn(`[extensions] ${key}, which ${by} ${dep.reads ? 'uses' : 'recommends'}, can't be installed: ${error.message}`);
          return;
        }
      }
      done.add(key);
      looked[by] = [...done].sort();
      changed = true;
    };
    for (const entry of present.values()) {
      if (skipped || !builtIn(entry.kind, entry.id) || !atmosOwn(entry)) continue;
      for (const dep of normalizeDependencies({ dependencies: entry.manifest?.dependencies }).list) {
        if (dep.optional && dep.recommended) await bring(entry, dep);
      }
    }
    for (const entry of present.values()) {
      const invokes = entry.manifest?.permissions?.invokes;
      if (!Array.isArray(invokes) || entry.active === false) continue;
      const named = normalizeDependencies(entry.manifest).list;
      for (const [id, range] of Object.entries(LEFT_CORE)) {
        if ((entry.kind === 'service' && entry.id === id) || !invokes.map(keptRef).includes(`service:${id}`)) continue;
        if (named.some(dep => dep.kind === 'service' && dep.id === id)) continue;
        await bring(entry, { kind: 'service', id, range, reads: true });
      }
    }
    if (changed) {
      try { writeJson(files.recommended, { format: 1, looked }); } catch (error) { warn(`[extensions] couldn't record what was recommended: ${error.message}`); }
    }
    return changes;
  }

  // ── Remove ────────────────────────────────────────────────────────────

  /**
   * Remove an installed plugin at the next start. Only what is in the
   * installed folder can be removed; one bundled with Atmos can be
   * switched off instead. Refused while something installed needs it.
   */
  function remove(kind, id, { deleteData = false } = {}) {
    const present = installedByRef();
    const entry = present.get(ref(kind, id));
    const folder = path.join(installedRoot(KIND_FOLDER[kind] || ''), id);
    if (!KIND_FOLDER[kind] || !VALID_ID.test(id) || !fs.existsSync(folder)) {
      throw new Error(entry?.source === 'bundled' ? 'It comes with Atmos; switch it off instead' : 'It is not installed');
    }
    const removing = new Set(pendingChanges().filter(change => change.action === 'remove').map(change => ref(change.kind, change.id)));
    removing.add(ref(kind, id));
    // Another copy stays (the one bundled with Atmos): nothing loses it.
    const bundledStays = entry && (entry.source === 'bundled' || entry.fallback?.source === 'bundled');
    const needers = bundledStays ? [] : [...present.values()].filter(other => !removing.has(ref(other.kind, other.id))
      && normalizeDependencies(other.manifest).list.some(dep => !dep.optional && dep.kind === kind && dep.id === id));
    if (needers.length) {
      const names = needers.map(other => other.manifest?.displayName || other.id).join(', ');
      throw new Error(`${names} ${needers.length === 1 ? 'needs' : 'need'} it; remove ${needers.length === 1 ? 'that' : 'those'} first`);
    }
    const changes = pendingChanges().filter(change => !(change.kind === kind && change.id === id));
    changes.push({
      action: 'remove', kind, id, version: entry?.version || null, deleteData: deleteData === true,
      displayName: entry?.manifest?.displayName || null, requestedAt: new Date().toISOString(),
    });
    writePending(changes);
    setDeclined(ref(kind, id), true);
    return status();
  }

  /** Undo a change that hasn't been applied yet. */
  function cancel(kind, id) {
    const keep = [];
    for (const change of pendingChanges()) {
      if (change.kind === kind && change.id === id) {
        if (change.staged) fs.rmSync(path.join(userData, change.staged), { recursive: true, force: true });
        // A first install cancelled: not wanted, like one removed. A removal
        // cancelled: wanted after all. (An update cancelled: neither.)
        if (change.action === 'remove') setDeclined(ref(kind, id), false);
        else if (change.reason !== 'update') setDeclined(ref(kind, id), true);
      } else keep.push(change);
    }
    writePending(keep);
    return status();
  }

  // ── At startup ────────────────────────────────────────────────────────

  function previousFolder(kind, id) {
    return path.join(dirs.previous, KIND_FOLDER[kind], id);
  }

  /**
   * A plugin's own data folder in user data (userData/<id>), if one
   * exists with exactly that name. Chromium's and Atmos's own folders have
   * capitals or dots, and are listed here too in case a case-insensitive
   * file system would match anyway.
   */
  const OWN_FILES = new Set(['cache', 'code cache', 'gpucache', 'dawncache', 'dawngraphitecache', 'dawnwebgpucache', 'indexeddb', 'local storage',
    'session storage', 'network', 'blob_storage', 'shared dictionary', 'shared_proto_db', 'crashpad', 'extension-staging', 'extension-previous',
    'sharedstorage', 'webstorage', 'service worker', 'databases', 'backups',
    // User data also holds the installed plugins (~/.config/atmos/plugins, services).
    'plugins', 'services', 'service', '_archive']);
  function dataFolder(id) {
    if (OWN_FILES.has(id.toLowerCase())) return null;
    let names = [];
    try { names = fs.readdirSync(userData); } catch { return null; }
    return names.includes(id) && fs.statSync(path.join(userData, id)).isDirectory() ? path.join(userData, id) : null;
  }

  /** Whose the data under this id is now: recorded, else the repository the installed copy came from, else (installed and bound to none) official. */
  function ownerNow(kind, id, owners = dataOwners(), bindings = repoBindings()) {
    const key = ref(kind, id);
    if (owners[key]) return owners[key];
    if (bindings[key]) return ownerOfBinding(bindings[key]);
    return fs.existsSync(path.join(installedRoot(KIND_FOLDER[kind]), id)) || fs.existsSync(previousFolder(kind, id)) ? { official: true } : null;
  }

  /** Whose it is once `change` (an install) is applied. */
  function ownerOfChange(change) {
    return typeof change.community?.source === 'string' ? ownerOfBinding(change.community) : { official: true };
  }

  /**
   * Why a staged install waits for the next start, or null when it may be put in place while Atmos runs: what the copy
   * before it kept (saved data, folders you gave it) isn't its to have, and that's only cleared as Atmos starts.
   */
  function waitsBecause(change, owners, bindings) {
    if (change.action !== 'install') return null;
    if (change.afterRemoval) return 'the copy before it was removed first';
    const before = ownerNow(change.kind, change.id, owners, bindings);
    return before && !sameOwner(before, ownerOfChange(change)) ? 'it\u2019s from someone else than the copy before it' : null;
  }
  function installWaits(kind, id) {
    const change = pendingChanges().find(item => item.kind === kind && item.id === id);
    return change ? waitsBecause(change) : null;
  }

  /**
   * Apply pending changes. Call once at startup, before the catalog lists
   * anything. Returns what was done.
   */
  /**
   * `only`: refs ("plugin:notes") to apply now, while Atmos runs (a new
   * plugin opened from its file); every other change waits, as it was.
   */
  function applyPending({ only = null } = {}) {
    const changes = pendingChanges();
    if (!changes.length) return [];
    const done = [];
    const applied = appliedRecords();
    const cleanup = readJson(files.cleanup, null)?.extensions || [];
    const bindings = repoBindings();
    const owners = dataOwners();
    const remaining = [];
    // The data an id keeps under its name (state, storage, userData/<id>)
    // is deleted at this start, as for a removal with its data.
    // `aside`: nobody asked for it to go (the id is someone else's now), so its folder is put in _archive, not deleted.
    const deleteDataOf = (kind, id, { aside = false } = {}) => {
      // userData/<id> is named by id alone: while a plugin of the
      // other kind has this id (installed, bundled or listed), or was
      // removed and its data kept (its keys, say), it stays.
      const other = kind === 'plugin' ? 'service' : 'plugin';
      const shared = fs.existsSync(path.join(installedRoot(KIND_FOLDER[other]), id))
        || installed().some(entry => entry.id === id && entry.kind === other)
        || !!owners[ref(other, id)];
      const folder = shared ? null : dataFolder(id);
      if (folder && aside) {
        const archive = path.join(userData, '_archive');
        fs.mkdirSync(archive, { recursive: true, mode: 0o700 });
        fs.renameSync(folder, path.join(archive, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`));
      } else if (folder) fs.rmSync(folder, { recursive: true, force: true });
      if (!cleanup.some(item => item.kind === kind && item.id === id)) cleanup.push({ kind, id });
    };
    // Written after every change (and before each move into place), so a
    // start that stops part way (a crash, power cut) loses none of what was
    // done: the next start goes on from the change it was at.
    const persist = rest => {
      writePending([...remaining.filter(change => !/missing/.test(change.error || '')), ...rest]);
      writeJson(files.applied, { format: 1, applied });
      if (Object.keys(bindings).length || fs.existsSync(files.community)) writeRepoBindings(bindings);
      if (cleanup.length) writeJson(files.cleanup, { format: 1, extensions: cleanup });
      writeJson(files.dataOwners, { format: 1, extensions: owners });
    };
    for (const [index, change] of changes.entries()) {
      const { kind, id } = change;
      if (!KIND_FOLDER[kind] || !VALID_ID.test(id || '')) continue;
      if (only && (!only.has(ref(kind, id)) || waitsBecause(change, owners, bindings))) { remaining.push(change); continue; }
      const target = path.join(installedRoot(KIND_FOLDER[kind]), id);
      const key = ref(kind, id);
      try {
        if (change.action === 'install') {
          const staged = path.join(userData, change.staged || '');
          const previous = previousFolder(kind, id);
          // The last start moved it into place and stopped before writing
          // that down: only what's written after the move is left to do.
          const resumed = typeof change.movingAt === 'string' && !fs.existsSync(staged) && fs.existsSync(target);
          if (!resumed && (!change.staged || !path.resolve(staged).startsWith(path.resolve(dirs.staging) + path.sep) || !fs.existsSync(staged))) {
            throw new Error('the downloaded package is missing');
          }
          // Whose the data under this id is now: recorded, else the
          // repository the installed copy came from, else (installed and
          // bound to none) official.
          const before = resumed ? (change.before || null) : ownerNow(kind, id, owners, bindings);
          if (!resumed) {
            // Kept aside by an attempt that stopped before the new copy was in
            // place: it is still the installed one, so it goes back first.
            if (!fs.existsSync(target) && fs.existsSync(previous)) moveFolder(previous, target);
            // In place, an update that didn't start (it fell back): the version
            // kept from before it stays the one to fall back to.
            const fellBack = applied.some(item => item.kind === kind && item.id === id && item.failed) && fs.existsSync(previous);
            if (fellBack) {
              fs.rmSync(target, { recursive: true, force: true });
            } else {
              fs.rmSync(previous, { recursive: true, force: true });
              if (fs.existsSync(target)) moveFolder(target, previous);
            }
            persist([{ ...change, movingAt: new Date().toISOString(), before }, ...changes.slice(index + 1)]);
            try {
              moveFolder(staged, target);
            } catch (error) {
              // Not installed: the version it was to replace goes back in
              // place (over whatever part of the new one a copy got there).
              if (fs.existsSync(previous)) {
                fs.rmSync(target, { recursive: true, force: true });
                moveFolder(previous, target);
              }
              throw error;
            }
          }
          // Installed from a repository: the id is that repository's now.
          // An package from Atmos's source replacing it frees it.
          const community = change.community && typeof change.community.source === 'string' ? change.community : null;
          // Someone else's now (another repository, or official over a
          // repository's copy): what the one before kept isn't theirs to read.
          const owner = ownerOfChange(change);
          const dataReset = before ? !sameOwner(before, owner) : false;
          if (change.deleteData === true) deleteDataOf(kind, id);
          else if (dataReset) {
            deleteDataOf(kind, id, { aside: true });
            warn(`[extensions] ${kind} '${id}' is installed from ${ownerName(owner)}; the data kept from ${ownerName(before)}'s is put aside`);
          }
          owners[key] = owner;
          if (community) {
            bindings[ref(kind, id)] = {
              source: community.source, repo: community.repo || null, keyId: community.keyId || null,
              ...(community.source === 'file' && typeof community.file === 'string' ? { file: community.file } : {}),
              lastKey: typeof community.lastKey === 'string' ? community.lastKey : null,
              version: change.version, keyChanged: community.keyChanged === true, installedAt: new Date().toISOString(),
            };
          } else delete bindings[ref(kind, id)];
          const record = { kind, id, version: change.version, previous: fs.existsSync(previous), appliedAt: new Date().toISOString() };
          // (fellBack: what's kept is from before the failed update, still.)
          applied.splice(0, applied.length, ...applied.filter(item => !(item.kind === kind && item.id === id)), record);
          done.push({ action: 'install', kind, id, version: change.version, ...(dataReset ? { dataReset: true } : {}), ...(change.afterRemoval ? { afterRemoval: true } : {}) });
        } else if (change.action === 'remove') {
          fs.rmSync(target, { recursive: true, force: true });
          fs.rmSync(previousFolder(kind, id), { recursive: true, force: true });
          if (change.deleteData) {
            deleteDataOf(kind, id);
            delete owners[key];
          } else if (!owners[key]) {
            owners[key] = bindings[key] ? ownerOfBinding(bindings[key]) : { official: true };
          }
          applied.splice(0, applied.length, ...applied.filter(item => !(item.kind === kind && item.id === id)));
          delete bindings[ref(kind, id)];
          done.push({ action: 'remove', kind, id, deleteData: change.deleteData === true });
        }
      } catch (error) {
        warn(`[extensions] could not ${change.action} ${kind} '${id}': ${error.message}`);
        const { movingAt: _movingAt, before: _before, ...unchanged } = change;
        remaining.push({ ...unchanged, error: error.message });
      }
      // Failed changes are tried again next start, unless the download is gone.
      persist(changes.slice(index + 1));
    }
    return done;
  }

  /**
   * After trust is decided and main.cjs files have started: an
   * update that loaded and started keeps the version it replaced through
   * its first session (a frame of it may still fail to load: startFailed),
   * and once it has run one without failing, at the next start, no longer
   * needs it. One that didn't load or start stays on record as failed, for
   * Settings, and the next start runs the version it replaced
   * (failedUpdate). `lookup(kind, id)` returns { entry, loadable,
   * awaitingApproval, problem }: a sandboxed plugin waiting for approval
   * (as each one does after it's installed or updated) hasn't failed.
   */
  function confirmApplied(lookup) {
    const keep = [];
    for (const { startingAt, ...record } of appliedRecords()) {
      const { entry, loadable, awaitingApproval, problem, inactive } = lookup(record.kind, record.id) || {};
      const isIt = !!entry && entry.source === 'installed' && entry.version === record.version;
      if (!record.failed && isIt && inactive) {
        // Switched off, or waiting for what it needs: it hasn't run yet.
        keep.push(record);
      } else if (!record.failed && isIt && (loadable || awaitingApproval)) {
        // (Nothing to wait for when nothing was kept, or for an unsigned
        // plugin, whose kept copy never runs in its place.)
        if (record.startedAt || !record.previous || !entry.signature) fs.rmSync(previousFolder(record.kind, record.id), { recursive: true, force: true });
        else keep.push({ ...record, startedAt: new Date().toISOString() });
      } else if (isIt && !entry.fallback) {
        // Didn't start, with nothing to fall back to (a first install): that
        // start's failure is shown; there's no update to keep on record.
      } else {
        const why = problem || (startingAt && !isIt ? 'Atmos stopped while it was starting' : null);
        keep.push({
          ...record, failed: true, ...(why && !record.reason ? { reason: String(why).slice(0, 300) } : {}),
          running: entry && entry.version !== record.version ? { version: entry.version, source: entry.source } : null,
        });
      }
    }
    // On a full disk too, Atmos starts.
    try { writeJson(files.applied, { format: 1, applied: keep }); } catch (error) { warn(`[extensions] couldn't record the updates applied: ${error.message}`); }
    // Staged folders nothing refers to any more (cancelled, or left by a crash).
    const referenced = new Set(pendingChanges().map(change => change.staged && path.resolve(userData, change.staged)).filter(Boolean));
    for (const name of fs.existsSync(dirs.staging) ? fs.readdirSync(dirs.staging) : []) {
      const full = path.resolve(dirs.staging, name);
      if (!referenced.has(full)) fs.rmSync(full, { recursive: true, force: true });
    }
  }

  /**
   * An update failed to start in its first session (a frame of it couldn't
   * load): the version it replaced stays, and runs from the next start.
   * Returns whether there was such an update on record.
   */
  function startFailed(kind, id, reason) {
    const records = appliedRecords();
    const record = records.find(item => item.kind === kind && item.id === id);
    if (!record || record.failed) return false;
    Object.assign(record, { failed: true, reason: String(reason || 'it failed to start').slice(0, 300) });
    writeJson(files.applied, { format: 1, applied: records });
    return true;
  }

  /**
   * Updates about to run for the first time (`entries`: { kind, id,
   * version } of what starts), marked before they do: a start that never
   * gets as far as confirmApplied (Atmos crashed, or a main.cjs hung it)
   * counts as a failed one at the next start (failedUpdate).
   */
  function markStarting(entries) {
    const starting = new Set(entries.map(entry => `${ref(entry.kind, entry.id)}@${entry.version}`));
    const records = appliedRecords();
    const now = new Date().toISOString();
    let changed = false;
    for (const record of records) {
      if (record.failed || record.startedAt || !starting.has(`${ref(record.kind, record.id)}@${record.version}`)) continue;
      record.startingAt = now;
      changed = true;
    }
    if (changed) writeJson(files.applied, { format: 1, applied: records });
  }

  /**
   * Why an installed update mustn't run (it failed to start, or Atmos
   * stopped while it was starting), or null. Trust then falls back to the
   * copy before it, if there is one.
   */
  function failedUpdate(entry) {
    if (entry?.source !== 'installed' || !KIND_FOLDER[entry.kind]) return null;
    const record = appliedRecords().find(item => item.kind === entry.kind && item.id === entry.id && item.version === entry.version);
    if (record?.failed) return record.reason || `version ${record.version} didn't start`;
    if (record?.startingAt && !record.startedAt) return 'Atmos stopped while it was starting';
    return null;
  }

  /**
   * Plugins removed with their data whose data is still to be deleted
   * (state file, storage, the page's namespaces). Listed at every start
   * until finishDataCleanup() says it's done, so a delete that fails is
   * tried again.
   */
  function dataCleanup() {
    return readJson(files.cleanup, null)?.extensions || [];
  }

  /**
   * A try to delete a plugin's data failed: counted, and after three
   * (each can cost a minute before the window opens) given up. Returns
   * whether it was given up.
   */
  function dataCleanupFailed(kind, id) {
    const list = dataCleanup();
    const item = list.find(entry => entry.kind === kind && entry.id === id);
    if (!item) return true;
    item.attempts = (item.attempts || 0) + 1;
    if (item.attempts >= 3) {
      finishDataCleanup(kind, id);
      return true;
    }
    writeJson(files.cleanup, { format: 1, extensions: list });
    return false;
  }

  /** A plugin's data is deleted: no longer listed. */
  function finishDataCleanup(kind, id) {
    const left = dataCleanup().filter(item => !(item.kind === kind && item.id === id));
    if (left.length) writeJson(files.cleanup, { format: 1, extensions: left });
    else fs.rmSync(files.cleanup, { force: true });
  }

  // ── The first start, and upgrading from an Atmos that bundled everything ─

  /** Whether the first start (or the upgrade install) is behind us. */
  function setupDone() {
    return !setupSources.length || readJson(files.setup, null)?.done === true;
  }

  /** A first start of an Atmos that asked for a choice (before 25 Dec 2026), never made. */
  function setupPending() {
    return readJson(files.setup, null)?.done === false;
  }

  function finishSetup(how) {
    writeJson(files.setup, { format: 1, done: true, how, at: new Date().toISOString() });
  }

  /**
   * What the setup sources offer: [{ kind, id, version, displayName,
   * description, dependencies }]. Throws when none can be read
   * (offline, say), so the caller can say so and try again.
   */
  async function seedPackages() {
    const packages = [];
    const errors = [];
    for (const seed of setupSources) {
      try { packages.push(...(await readSource({ location: seed.location })).packages); } catch (error) {
        errors.push(error.code === 'ENOENT' ? 'Not found' : error.message);
        warn(`[extensions] ${seed.location} can't be read: ${error.message}`);
      }
    }
    if (!packages.length && errors.length) throw new Error(errors[0]);
    const best = bestPackages(packages);
    const present = installedByRef();
    // What Atmos ships with is already here: not one to choose.
    return [...best.values()].filter(item => !builtInPresent(present, item));
  }

  /** An own copy of a built-in plugin (core/built-in-extensions.json) is already here. */
  function builtInPresent(present, item) {
    const have = present.get(ref(item.kind, item.id));
    return builtIn(item.kind, item.id) && !!have && atmosOwn(have);
  }

  /**
   * Stage the given packages (and what they need) as pending installs, from
   * the setup sources only. `wanted` is [{ kind, id }], or everything they
   * have. applyPending() then installs them. Throws if nothing can be read.
   */
  async function installFromSeed(wanted = null) {
    const packages = await seedPackages();
    // Planned from the setup sources' packages, passed along: the last
    // check's stay as they are (a check running meanwhile keeps its own).
    const changes = [];
    const present = installedByRef();
    for (const item of wanted || packages) {
      // What Atmos ships with (core/built-in-extensions.json) is already here; updates to
      // it come like any other's.
      if (builtInPresent(present, item)) continue;
      // Never over an installed own copy that is as new or newer.
      const have = present.get(ref(item.kind, item.id));
      const offered = packages.find(p => p.kind === item.kind && p.id === item.id);
      if (have && atmosOwn(have) && have.source !== 'bundled' && offered && compareVersions(have.version || '0.0.0', offered.version) >= 0) continue;
      if (pendingChanges().some(change => change.action === 'install' && change.kind === item.kind && change.id === item.id)) continue;
      try {
        changes.push(...(await install(item.kind, item.id, { packages })).changes);
      } catch (error) {
        warn(`[extensions] could not install ${item.kind} '${item.id}' for setup: ${error.message}`);
      }
    }
    // And what the plugins Atmos comes with recommend, with the same restart.
    changes.push(...await installBuiltInRecommendations(packages));
    return changes;
  }

  /** Where a sandboxed plugin was installed from: { source, repo, keyId, keyChanged, version }, or null. */
  function repoOrigin(kind, id) {
    return repoBindings()[ref(kind, id)] || null;
  }

  // Pictures already read and checked, by SHA-256 (a few MB at most: Settings asks for what it shows).
  const mediaCache = new Map();

  /**
   * One of a package's pictures from its source (store.cjs: 'banner', 'icon',
   * or 'screenshot' with its number), checked against the index: { type,
   * data } (a Buffer), or null when the package has none.
   */
  async function media(kind, id, role, n = 0) {
    const item = bestPackages(lastCheck.packages).get(ref(kind, id));
    const store = item?.store;
    if (!store) return null;
    const entry = role === 'screenshot' ? store.screenshots?.[n] : role === 'banner' || role === 'icon' ? store[role] : null;
    if (!entry) return null;
    const type = mediaType(entry.file, role);
    if (!type) return null;
    if (mediaCache.has(entry.sha256)) return { type, data: mediaCache.get(entry.sha256) };
    const data = await readFrom(item.source, entry.file, Math.min(entry.size, STORE_LIMITS[role]));
    if (data.length !== entry.size || crypto.createHash('sha256').update(data).digest('hex') !== entry.sha256) {
      throw new Error(`${entry.file} doesn't match the source's index`);
    }
    if (mediaCache.size >= 48) mediaCache.delete(mediaCache.keys().next().value);
    mediaCache.set(entry.sha256, data);
    return { type, data };
  }

  return {
    media,
    sources, addSource, removeSource, checkForUpdates, status, plan, install, installFromFile, installFromFiles, withPackage, remove, cancel, repoOrigin, installBuiltInRecommendations,
    applyPending, installWaits, stagedFolder, confirmApplied, markStarting, startFailed, failedUpdate, dataCleanup, dataCleanupFailed, finishDataCleanup,
    setupDone, setupPending, finishSetup, seedPackages, installFromSeed,
    previousRoot: kind => path.join(dirs.previous, kind),
  };
}

module.exports = { createPluginManager, parseGitHub };
