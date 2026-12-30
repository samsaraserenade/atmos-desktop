'use strict';
/**
 * Developer folders in the main process (moved out of main.js 25 Dec 2026,
 * as it was): watched while Atmos runs, a change reloading the extension's
 * frames, and folders handed over by a second start, or chosen in Settings,
 * loaded for this session. What they may do is the catalog's and the trust
 * check's to say (extension-catalog.cjs, extension-trust.cjs), never this.
 *
 *   createDeveloperFolders({ electron, catalog, trust, dependencyState, ... })
 *     trust(), dependencyState(), started()   main.js's own, as they are now
 *   → { restartNeeded(ref), mainChanged(ref), watchAll(), offer(folders, { ask }), offerQueued() }
 */
const fs = require('fs');
const path = require('path');
const { standInProblem, oneLine, refusedFolders, developerFolderQuestion } = require('./extension-catalog.cjs');
const { resolveDependencies, refOf } = require('./extension-dependencies.cjs');
const { MANIFEST_FILES, manifestFile } = require('./manifest-file.cjs');

function createDeveloperFolders({
  electron, frames, catalog: _catalog, trust: _trust, dependencyState: _dependencyState, started: _started,
  extensionFiles: _extensionFiles, filesOf: _filesOf, listedFiles: _listedFiles, describeExtension: _describeExtension,
  activeEntries: _activeEntries, isUsableAlone: _isUsableAlone, installBrowserPermissions: _installBrowserPermissions,
  atmosWindows: _atmosWindows, freshPanelIcons: _freshPanelIcons, refreshPanelWindows: _refreshPanelWindows, broadcastManager: _broadcastManager,
  store: _store, stopDeveloperNow: _stopDeveloperNow,
}) {
  const { BrowserWindow, dialog } = electron;

  // ── Developer folders (--dev-extension) and stand-ins ───────────────────────
  // A change to a file reloads the extension's frames; a changed plugin.json
  // is read again first (permissions, network hosts). New or removed surfaces
  // need a restart, which Settings says. So does a change to a stand-in's
  // main-process code (21 October 2026): its main.cjs, and every file of the
  // folder it loaded, run once, at startup (extension-host.cjs requires them;
  // starting them again would leave the old copy's timers, sockets and
  // handlers running beside the new one's).
  const _developerRestart = new Set(); // refs whose surfaces changed since start
  const _developerMainChanged = new Set(); // stand-ins whose main-process code changed since start
  const _watchers = new Map(); // ref -> { watcher, timer } of the folders watched now
  const _DEV_IGNORED = /(^|[\\/])(\.|node_modules([\\/]|$)|tests([\\/]|$))/;

  function _closeWatcher(ref) {
    const watched = _watchers.get(ref);
    if (!watched) return;
    _watchers.delete(ref);
    clearTimeout(watched.timer);
    try { watched.watcher.close(); } catch { /* already closed */ }
  }

  /**
   * Which of `names` (paths relative to `folder`) are main-process code: its
   * main.cjs, or a file of the folder the main process has loaded (what
   * main.cjs requires). require.cache holds real paths, so they're compared
   * through the folder's.
   */
  function _mainProcessChanges(folder, names) {
    let real = folder;
    try { real = fs.realpathSync(folder); } catch { /* gone: compare as it is */ }
    const inside = `${real}${path.sep}`;
    const loaded = new Set([path.join(real, 'main.cjs'), ...Object.keys(require.cache).filter(file => file.startsWith(inside))]);
    return names.filter(name => loaded.has(path.join(real, name)));
  }

  function _watchDeveloperFolders() {
    for (const entry of [..._catalog.list('plugins'), ..._catalog.list('services')]) {
      if (entry.source === 'developer') _watchDeveloperFolder(entry);
    }
  }

  /** One developer folder watched: a change reloads its frames (all windows'), plugin.json read again first. */
  function _watchDeveloperFolder(entry) {
    const kind = `${entry.kind}s`;
    _closeWatcher(refOf(entry));
    const watched = { watcher: null, timer: null };
    let manifestChanged = false;
    const changed = new Set();
    const flush = () => {
      watched.timer = null;
      let restart = false;
      const names = [...changed];
      changed.clear();
      // Its walk, as it was: kept for "before", then forgotten.
      const walked = _filesOf(entry);
      _extensionFiles.forget(entry);
      if (manifestChanged) {
        manifestChanged = false;
        // Its surfaces (registered as it starts): changed, a restart.
        const before = JSON.stringify(frames.describeContributions(entry, walked));
        let manifest;
        try {
          const text = fs.readFileSync(manifestFile(entry.path), 'utf8');
          manifest = JSON.parse(text);
          if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) manifest = { invalid: true, error: 'manifest root must be an object' };
        } catch (error) {
          manifest = { invalid: true, error: error.message };
        }
        // A stand-in's may never ask for more than the own copy's: one
        // that does isn't taken, and at the next start the own copy loads.
        const problem = entry.standIn
          ? standInProblem({ id: entry.id, folder: entry.path, manifest, base: entry.standIn.base })
          : null;
        if (problem) {
          restart = true;
          _developerRestart.add(refOf(entry));
          console.warn(`[extensions] ${entry.kind} '${entry.id}': plugin.json changed, not applied: ${problem}; its own copy loads at the next start`);
        } else {
          entry.manifest = manifest;
          _trust().reassess(kind, entry);
          restart = JSON.stringify(frames.describeContributions(entry, _filesOf(entry))) !== before
            || _trust().get(entry)?.loadable === false;
          if (restart) _developerRestart.add(refOf(entry));
          console.log(`[extensions] ${entry.kind} '${entry.id}': plugin.json changed${restart ? '; restart Atmos to apply its surfaces' : ''}`);
        }
      }
      if (entry.access !== 'sandboxed') {
        const main = _mainProcessChanges(entry.path, names);
        if (main.length) {
          restart = true;
          _developerRestart.add(refOf(entry));
          _developerMainChanged.add(refOf(entry));
          console.log(`[extensions] ${entry.kind} '${entry.id}': main-process code changed (${main.join(', ')}); restart Atmos to run it`);
        }
      }
      // Its app icon, as its files have it now (the taskbar's, Alt+Tab's).
      _freshPanelIcons(entry);
      const description = _describeExtension(entry, _listedFiles(entry), new Set());
      for (const win of _atmosWindows()) win.webContents.send('extensions:developer-changed', { kind: entry.kind, id: entry.id, restart, extension: description });
    };
    try {
      watched.watcher = fs.watch(entry.path, { recursive: true }, (_event, filename) => {
        const name = String(filename || '');
        if (name && _DEV_IGNORED.test(name)) return;
        if (MANIFEST_FILES.includes(name)) manifestChanged = true;
        if (name) changed.add(name);
        clearTimeout(watched.timer);
        watched.timer = setTimeout(flush, 150);
      });
      _watchers.set(refOf(entry), watched);
      console.log(`[extensions] ${entry.standIn ? 'standing in for its own copy' : 'developing'} ${entry.kind} '${entry.id}' from ${entry.path}`);
    } catch (error) {
      console.warn(`[extensions] can't watch ${entry.path} (${error.message}); restart Atmos to see changes`);
    }
  }

  // ── Developer folders handed over while Atmos runs ──────────────────────────
  // Atmos runs once per profile. A second start (`npm start -- --dev-extension=
  // <folder>` while Atmos is open, as in the Atmos session, where it always
  // is) hands its folders to this one and quits (app.requestSingleInstanceLock
  // below). They load for this session only, as the flag's folders do, and
  // only once you say so: any program running as you could start Atmos that
  // way, and a developer folder runs without approval. The question says what
  // each asks for, as the approval screen would, and its path on one line;
  // and there's one at a time. One whose id is here already (an installed
  // copy, Atmos's own, another folder) is refused, as at the start: it would
  // share that one's origin, and so its data. Settings' Develop from a folder
  // (you chose it there) loads without asking.
  const _handedOver = [];   // { kind, folder } that came before Atmos had started
  let _asking = false;      // a question about folders handed over is open

  /**
   * Developer folders offered to this session: { plugins: [folder], services:
   * [folder] }. Asked first unless `ask` is false; while that question is
   * open, another hand-off is dropped (said in the log), never queued behind
   * it. Resolves to { loaded: [{ kind, id, path }], refused: [{ path,
   * problem }], declined } (and `dropped`).
   */
  function _offerDeveloperFolders(folders, { ask = true } = {}) {
    const wanted = [];
    for (const kind of ['plugins', 'services']) {
      const list = Array.isArray(folders?.[kind]) ? folders[kind] : [];
      for (const folder of list.slice(0, 20)) if (typeof folder === 'string' && folder.length <= 4096 && path.isAbsolute(folder)) wanted.push({ kind, folder: path.resolve(folder) });
    }
    if (!wanted.length) return Promise.resolve({ loaded: [], refused: [], declined: false });
    if (!_started()) {
      _handedOver.push(...wanted.map(item => ({ ...item, ask })));
      return Promise.resolve({ loaded: [], refused: [], declined: false, queued: true });
    }
    // Chosen in Settings, there's nothing to ask: it doesn't wait behind a
    // question still open (one left unanswered held it up for good). Both
    // check the catalog again before adding, so neither can load a folder twice.
    if (!ask) return _offerNow(wanted, { ask });
    // Any program running as you can hand folders over, as often as it likes:
    // one question, and none piling up behind it.
    if (_asking) {
      console.log(`[extensions] developer folders not offered (Atmos is asking about others): ${wanted.map(item => oneLine(item.folder)).join(', ')}`);
      return Promise.resolve({ loaded: [], refused: [], declined: false, dropped: true });
    }
    _asking = true;
    return _offerNow(wanted, { ask }).finally(() => { _asking = false; });
  }

  async function _offerNow(wanted, { ask }) {
    const refused = [];
    const ready = [];
    for (const { kind, folder } of wanted) {
      const checked = _catalog.addDeveloperFolder(kind, folder, { add: false });
      if (checked.problem) refused.push({ path: folder, problem: checked.problem });
      else ready.push({ kind, folder, entry: checked.entry });
    }
    // Asked from the Atmos window you're in, if you're in one. Asked because
    // of a terminal, it's a window of its own, which opens where you are:
    // attached to the desktop window it could open on another workspace, or
    // under your windows, and never be seen (13 October).
    const focused = BrowserWindow.getFocusedWindow();
    const parent = focused && !focused.isDestroyed() && _atmosWindows().includes(focused) ? focused : null;
    const show = options => (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
    const refusedText = refusedFolders(refused);
    if (!ready.length) {
      for (const item of refused) console.warn(`[extensions] not developing ${item.path}: ${item.problem}`);
      if (ask && refused.length) await show({ type: 'info', buttons: ['OK'], noLink: true, title: 'Developer plugins', message: 'Atmos can\u2019t load that folder as a plugin', detail: refusedText });
      return { loaded: [], refused, declined: false };
    }
    if (ask) {
      // What each asks for, in the approval screen's words (the trust check's
      // own lines), or why it won't load: Load grants it all, unapproved.
      const asked = ready.map(item => {
        try {
          const assessed = _trust().assess(item.kind, item.entry);
          return { ...item, asks: assessed.permissionSummary || [], problem: assessed.loadable ? null : assessed.reason || assessed.status };
        } catch (error) {
          return { ...item, asks: [], problem: error.message };
        }
      });
      const { message, detail } = developerFolderQuestion(asked, refused);
      const { response } = await show({
        type: 'question', buttons: ['Load', 'Don\u2019t load'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'Developer plugins', message, detail,
      });
      if (response !== 0) {
        console.log(`[extensions] developer folders not loaded (declined): ${ready.map(item => item.folder).join(', ')}`);
        return { loaded: [], refused, declined: true };
      }
    }
    const loaded = [];
    const described = [];
    for (const { kind, folder } of ready) {
      // Checked again: the catalog may have changed while the question was open.
      const added = _catalog.addDeveloperFolder(kind, folder);
      if (added.problem) { refused.push({ path: folder, problem: added.problem }); continue; }
      const result = _loadDeveloperNow(added.entry);
      if (result.problem) {
        _catalog.removeDeveloperFolder(kind, folder); // off the list again: it can be tried again
        refused.push({ path: folder, problem: result.problem });
        continue;
      }
      _watchDeveloperFolder(added.entry);
      loaded.push({ kind: added.entry.kind, id: added.entry.id, path: folder });
      described.push(result.description);
    }
    if (!ask && _store) {
      for (const item of loaded) {
        try { _store.add(item.kind === 'service' ? 'services' : 'plugins', item.path); }
        catch (error) { console.warn(`[extensions] developer folder ${item.path} not kept: ${error.message}`); }
      }
    }
    if (described.length) {
      for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', described);
      _refreshPanelWindows();
      _broadcastManager();
    }
    for (const item of refused) console.warn(`[extensions] not developing ${item.path}: ${item.problem}`);
    return { loaded, refused, declined: false };
  }

  /**
   * A developer folder just added to the catalog, started now: trusted as one
   * (no approval), its dependencies resolved, its files served and browser
   * permissions granted (both follow _isActive). Returns { description } for
   * the pages to register its surfaces, or { problem }.
   */
  function _loadDeveloperNow(entry) {
    const trust = _trust().reassess(`${entry.kind}s`, entry);
    if (!trust?.loadable) return { problem: `it can't load (${trust?.reason || trust?.status || 'unknown'})` };
    if (frames.resolveRuntime(entry) !== 'frame') return { problem: 'it has main-process code (main.cjs), which only loads at a start' };
    const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
    const state = resolveDependencies(all, _isUsableAlone).get(refOf(entry));
    if (!state?.ok) return { problem: state?.problems?.join('; ') || 'what it needs isn\u2019t loading' };
    _dependencyState().set(refOf(entry), state);
    _installBrowserPermissions(_activeEntries());
    console.log(`[extensions] developing ${entry.kind} '${entry.id}' from ${entry.path} (handed over while Atmos runs)`);
    return { description: _describeExtension(entry, _listedFiles(entry), new Set()) };
  }

  /**
   * Developer folders kept from Settings, loaded as Atmos starts. One that
   * isn't there is skipped with a line in the log and stays on the list: its
   * drive may only be unplugged. Settings' Remove is what forgets it.
   */
  async function _restoreDeveloperFolders() {
    if (!_store) return { loaded: [], refused: [], missing: [] };
    const kept = _store.folders();
    const wanted = { plugins: [], services: [] };
    const missing = [];
    for (const kind of ['plugins', 'services']) {
      for (const folder of kept[kind] || []) {
        let isFolder = false;
        try { isFolder = fs.statSync(folder).isDirectory(); } catch { isFolder = false; }
        if (!isFolder) {
          missing.push(folder);
          console.warn(`[extensions] developer folder ${folder} is missing; not loaded this time`);
          continue;
        }
        wanted[kind].push(folder);
      }
    }
    if (!wanted.plugins.length && !wanted.services.length) return { loaded: [], refused: [], missing };
    const result = await _offerDeveloperFolders(wanted, { ask: false });
    return { ...result, missing };
  }

  /** Stop developing `folder` (Settings' Remove): stops it, stops watching it, forgets it. */
  function _forgetDeveloperFolder(folder) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return false;
    const resolved = path.resolve(folder);
    let forgotten = false;
    for (const kind of ['plugins', 'services']) {
      const entry = _catalog.list(kind).find(item => item.source === 'developer' && path.resolve(item.path) === resolved);
      if (!entry) continue;
      _closeWatcher(refOf(entry));
      try { _stopDeveloperNow?.(entry.kind, entry.id); } catch (error) { console.warn(`[extensions] developer folder ${resolved} couldn't stop (${error.message})`); }
      if (_catalog.removeDeveloperFolder(kind, resolved)) forgotten = true;
    }
    if (_store?.forget(resolved)) forgotten = true;
    if (!forgotten) return false;
    console.log(`[extensions] no longer developing ${resolved}`);
    _broadcastManager();
    _refreshPanelWindows();
    return true;
  }

  /** What was handed over before Atmos had started, offered now: what a terminal gave asked about, what you chose not. */
  function offerQueued() {
    if (_handedOver.length) {
      const queued = _handedOver.splice(0);
      for (const ask of [true, false]) {
        const folders = { plugins: [], services: [] };
        for (const item of queued) if (item.ask === ask) folders[item.kind].push(item.folder);
        void _offerDeveloperFolders(folders, { ask });
      }
    }
  }

  return {
    restartNeeded: ref => _developerRestart.has(ref),
    mainChanged: ref => _developerMainChanged.has(ref),
    watchAll: _watchDeveloperFolders, offer: _offerDeveloperFolders, offerQueued, restore: _restoreDeveloperFolders, forget: _forgetDeveloperFolder,
    saved: () => (_store ? _store.folders() : { plugins: [], services: [] }),
  };
}

module.exports = { createDeveloperFolders };
