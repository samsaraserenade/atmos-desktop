'use strict';
/**
 * Where extensions come from (moved out of main.js 25 Dec 2026, as it was):
 * the folders they're bundled and installed in, the keys trusted, the sources
 * asked, and the manager over them all (extension-manager.cjs), which installs,
 * updates and removes. The flags for tests count only unpackaged.
 *
 *   createExtensionSources({ electron, coreDir, catalog(), trust(), isActive })
 *     coreDir   core/, where trusted-keys.json and the built-in lists are
 */
const fs = require('fs');
const path = require('path');
const { createExtensionManager } = require('../../js/core/extension-manager.cjs');
const { createSourceFetch } = require('../../js/core/source-fetch.cjs');
const { loadTrustedKeys } = require('../../js/core/extension-signing.cjs');
const { ACTIVATION_TIMEOUT_MS } = require('../../js/core/extension-host.cjs');

function createExtensionSources({ electron, coreDir, catalog: _catalog, trust: _trust, isActive: _isActive }) {
  const { app, net } = electron;

  // ── Extension discovery ──────────────────────────────────────────────────
  // Bundled extensions ship with Atmos: resources/extensions/{plugins,services}
  // in a build, or the repo's plugins/ and services/ when running from source.
  // Unpackaged, launching with --extensions-root=<dir> bundles <dir>/plugins
  // and <dir>/services instead (development and the end-to-end checks). The
  // system services are not bundled extensions: they are part of Core
  // (core/system).
  //
  // Installed extensions live in ~/.config/atmos/{plugins,services}. The highest version of an id wins;
  // what's installed needs your approval. See
  // extension-catalog.cjs and extension-signing.cjs. The handlers below only
  // list what is present; frames load extensions' files over atmos-ext://.
  const _installedRoots = {};

  function _bundledRoot(kind) {
    // A packaged Atmos never takes its bundled extensions from elsewhere.
    const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--extensions-root='));
    if (flag) return path.join(path.resolve(flag.slice('--extensions-root='.length)), kind);
    // Extensions have repositories of their own: a folder of them, for Atmos from source (scripts/e2e/isolate.cjs sets it).
    if (!app.isPackaged && process.env.ATMOS_EXTENSIONS_ROOT) return path.join(path.resolve(process.env.ATMOS_EXTENSIONS_ROOT), kind);
    return app.isPackaged
      ? path.join(process.resourcesPath, 'extensions', kind)
      : path.join(coreDir, '..', kind);
  }

  function _installBase() {
    return path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME, '.config'), 'atmos');
  }

  // Services used to be installed in a singular "service" folder. Move it to
  // "services" once; if that fails (a file held open, say), keep using the old
  // folder for this session rather than starting with no services.
  function _migrateLegacyServicesDir(base) {
    const current = path.join(base, 'services');
    const legacy = path.join(base, 'service');
    if (!fs.existsSync(legacy)) return current;
    try {
      const isEmpty = dir => fs.readdirSync(dir).length === 0;
      if (fs.existsSync(current) && isEmpty(current)) fs.rmdirSync(current);
      if (!fs.existsSync(current)) {
        fs.renameSync(legacy, current);
        console.log(`[main] moved installed services: ${legacy} -> ${current}`);
      } else if (isEmpty(legacy)) {
        fs.rmdirSync(legacy);
      } else {
        console.warn(`[main] both ${legacy} and ${current} exist; loading ${current}. Merge or remove the old folder.`);
      }
      return current;
    } catch (error) {
      console.warn(`[main] could not move ${legacy} to ${current}; using the old folder this session:`, error.message);
      return legacy;
    }
  }

  /** ~/.config/atmos/<kind> — where installed extensions go. */
  function _installedRoot(kind) {
    if (_installedRoots[kind]) return _installedRoots[kind];
    const base = _installBase();
    const dir = kind === 'services' ? _migrateLegacyServicesDir(base) : path.join(base, kind);
    fs.mkdirSync(dir, { recursive: true });
    _installedRoots[kind] = dir;
    return dir;
  }

  // Atmos's own keys (they sign its update index, and may say "atmos"). Unpackaged (development
  // and end-to-end runs only), --trusted-keys=<file> or ATMOS_TRUSTED_KEYS adds
  // a list of test keys; a packaged Atmos trusts only its own list.
  function _trustedKeyFiles() {
    const files = [path.join(coreDir, 'trusted-keys.json')];
    if (!app.isPackaged) {
      const flag = process.argv.find(arg => arg.startsWith('--trusted-keys='));
      const extra = flag ? flag.slice('--trusted-keys='.length) : process.env.ATMOS_TRUSTED_KEYS;
      if (extra) files.push(path.resolve(extra));
    }
    return files;
  }
  const _trustedKeys = loadTrustedKeys(_trustedKeyFiles());

  // The extension manager (extension-manager.cjs): sources, and install /
  // update / remove applied at the next start. Unpackaged, --extension-source=
  // (or ATMOS_EXTENSION_SOURCE) adds a source for this session.
  function _sessionSources() {
    if (app.isPackaged) return [];
    const flag = process.argv.find(arg => arg.startsWith('--extension-source='));
    const value = flag ? flag.slice('--extension-source='.length) : process.env.ATMOS_EXTENSION_SOURCE;
    return value ? [value] : [];
  }

  // How long a main.cjs activate() may take (extension-host.cjs). Unpackaged,
  // --activation-timeout=<ms> changes it, so end-to-end runs needn't wait.
  function _activationTimeoutMs() {
    const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--activation-timeout='));
    const value = flag ? Number(flag.slice('--activation-timeout='.length)) : NaN;
    return Number.isFinite(value) && value > 0 ? value : ACTIVATION_TIMEOUT_MS;
  }

  // The AppImage carries Core and the system services built in; every other
  // extension is a package. A release build downloads them from Atmos's own
  // source (core/extension-sources.json, the GitHub releases); a personal
  // build also carries its own as signed packages in
  // resources/extensions/packages (scripts/build/after-pack.cjs), "Comes with
  // Atmos", which then serve upgrades offline. Unpackaged,
  // --seed-packages=<dir> stands in for those.
  function _seedSources() {
    let location = null;
    if (app.isPackaged) location = path.join(process.resourcesPath, 'extensions', 'packages');
    else {
      const flag = process.argv.find(arg => arg.startsWith('--seed-packages='));
      if (flag) location = path.resolve(flag.slice('--seed-packages='.length));
    }
    return location && fs.existsSync(path.join(location, 'index.json')) ? [{ location, name: 'Comes with Atmos' }] : [];
  }

  const _BUILT_IN_SOURCES_FILE = path.join(coreDir, 'extension-sources.json');

  // The extensions Atmos itself ships with (core/built-in-extensions.json):
  // Clock, Device Monitor and Now Playing. A build carries them (scripts/build/after-pack.cjs), so they
  // are there from the first start, switched off
  // rather than removed, and the built-in panel is the one Atmos opens on. Only
  // Atmos's own copy counts: a sandboxed extension can't take the id.
  function _loadBuiltIn() {
    const out = { plugin: new Set(), service: new Set() };
    try {
      const list = JSON.parse(fs.readFileSync(path.join(coreDir, 'built-in-extensions.json'), 'utf8'));
      for (const id of Array.isArray(list.plugins) ? list.plugins : []) if (typeof id === 'string') out.plugin.add(id);
      for (const id of Array.isArray(list.services) ? list.services : []) if (typeof id === 'string') out.service.add(id);
    } catch (error) {
      console.warn('[extensions] could not read built-in-extensions.json:', error.message);
    }
    return out;
  }
  const _BUILT_IN = _loadBuiltIn();

  /** Whether this catalog entry is one of the extensions Atmos ships with (Atmos's own copy of it). */
  function _isBuiltIn(entry) {
    return !!entry && (entry.source === 'bundled' || entry.signature?.known === true) && _BUILT_IN[entry.kind]?.has(entry.id) === true;
  }

  /**
   * Where the upgrade install takes packages from:
   * the packages that come with Atmos if there are any, otherwise (installed
   * Atmos) the built-in sources. Running from source has no upgrade install, unless
   * --setup-source=<folder or https://> (tests) says where from.
   */
  function _setupSources() {
    const seed = _seedSources();
    if (seed.length) return seed;
    if (!app.isPackaged) {
      const flag = process.argv.find(arg => arg.startsWith('--setup-source='));
      return flag ? [{ location: flag.slice('--setup-source='.length), name: 'Atmos' }] : [];
    }
    try {
      return (JSON.parse(fs.readFileSync(_BUILT_IN_SOURCES_FILE, 'utf8')).sources || [])
        .filter(item => typeof item?.location === 'string').map(item => ({ location: item.location, name: item.name || null }));
    } catch { return []; }
  }

  // Downloads from sources (indexes, packages, Atmos's own AppImage): Atmos's
  // own schemes bypassed, https kept through every redirect, bounded, and
  // stopped if they stall (source-fetch.cjs).
  const _sources = createSourceFetch({ net });

  // Unpackaged, --github-releases=<folder> serves GitHub repositories' latest
  // releases from <folder>/<owner>/<repo>/ (end-to-end tests of community
  // sources, without GitHub).
  const _GITHUB_RELEASES = (() => {
    const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--github-releases='));
    return flag ? path.resolve(flag.slice('--github-releases='.length)) : null;
  })();

  /** A download for a web source, refused past maxBytes. */
  function _fetchSourceFile(url, maxBytes) {
    const release = _GITHUB_RELEASES && /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download\/([^/]+)$/.exec(url);
    if (release) {
      const file = path.join(_GITHUB_RELEASES, release[1], release[2], release[3]);
      if (!file.startsWith(_GITHUB_RELEASES + path.sep)) return Promise.reject(new Error('Not found'));
      return fs.promises.stat(file).then(stat => {
        if (stat.size > maxBytes) throw new Error(`${release[3]} is too large`);
        return fs.promises.readFile(file);
      });
    }
    return _sources.fetchBuffer(url, maxBytes);
  }

  /** A package from a web source, written to `file` as it comes (never held in this process). */
  async function _downloadSourceFile(url, file, maxBytes) {
    const release = _GITHUB_RELEASES && /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download\/([^/]+)$/.exec(url);
    if (release) {
      const from = path.join(_GITHUB_RELEASES, release[1], release[2], release[3]);
      if (!from.startsWith(_GITHUB_RELEASES + path.sep)) throw new Error('Not found');
      if ((await fs.promises.stat(from)).size > maxBytes) throw new Error(`${release[3]} is too large`);
      await fs.promises.copyFile(from, file);
      return;
    }
    await _sources.downloadToFile(url, file, { maxBytes });
  }

  const _manager = createExtensionManager({
    userData: app.getPath('userData'),
    installedRoot: _installedRoot,
    trustedKeys: _trustedKeys,
    // Unpackaged, --no-built-in-sources leaves the Atmos's own source (GitHub) out: an end-to-end run reaches no network.
    builtInSourceFiles: !app.isPackaged && process.argv.includes('--no-built-in-sources') ? [] : [_BUILT_IN_SOURCES_FILE],
    extraSources: _sessionSources(),
    seedSources: _seedSources(),
    setupSources: _setupSources(),
    fetchUrl: _fetchSourceFile,
    downloadUrl: _downloadSourceFile,
    // A stand-in is the own copy behind it, as far as installing,
    // updating and removing go.
    installed: () => [..._catalog().list('plugins'), ..._catalog().list('services')].map(entry => ({
      ...(entry.standIn ? entry.standIn.base : entry), loadable: _trust()?.get(entry)?.loadable !== false, active: _isActive(entry),
    })),
    // Built in (core/built-in-extensions.json): never installed over.
    builtIn: (kind, id) => _BUILT_IN[kind]?.has(id) === true,
    appVersion: app.getVersion(),
  });

  return {
    manager: _manager, sources: _sources, bundledRoot: _bundledRoot, installedRoot: _installedRoot, trustedKeys: _trustedKeys,
    isBuiltIn: _isBuiltIn, seedSources: _seedSources, builtInSourcesFile: _BUILT_IN_SOURCES_FILE, activationTimeoutMs: _activationTimeoutMs,
  };
}

module.exports = { createExtensionSources };
