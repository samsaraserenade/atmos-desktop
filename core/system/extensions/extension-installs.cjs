'use strict';
/**
 * Settings → Extensions in the main process (moved out of main.js 25 Dec 2026,
 * as it was): installing, updating and removing, from the sources or a .atmos
 * file, what's waiting and what's wrong, and the look for updates, Atmos's own
 * among them. The page never names a file: Atmos's own dialogs ask.
 *
 *   createExtensionInstalls({ electron, page, ROLE, catalog, manager, updater, ... })
 *     trust(), dependencyState(), extensionPreferences()   main.js's own, as they are now
 */
const fs = require('fs');
const path = require('path');
const { refOf } = require('../../js/core/extension-dependencies.cjs');
const { oneLine } = require('../../js/core/extension-catalog.cjs');
const { createUpdateRetry } = require('../../js/core/update-retry.cjs');
const { readStoreManifest, mediaType: storeMediaType, LIMITS: STORE_LIMITS } = require('../../js/sdk/store.cjs');

function createExtensionInstalls({
  electron, page: _page, ROLE, frames, mustActFor: _mustActFor, catalog: _catalog, manager: _manager, trust: _trust, dependencyState: _dependencyState,
  extensionPreferences: _extensionPreferences, extensionAsks: _extensionAsks, extensionData: _extensionData, devFolders: _devFolders,
  activationFailures: _activationFailures, stoppedNow: _stoppedNow, removedNow: _removedNow, isStartupDisabled: _isStartupDisabled,
  refusedForSandbox: _refusedForSandbox, communityRefusal: _communityRefusal, webRefusal: _webRefusal,
  extensionFiles: _extensionFiles, filesOf: _filesOf, listedFiles: _listedFiles, describeExtension: _describeExtension, describeStandIn: _describeStandIn,
  loadApprovedNow: _loadApprovedNow, stopRemovedNow: _stopRemovedNow, activeEntries: _activeEntries, installBrowserPermissions: _installBrowserPermissions,
  atmosWindows: _atmosWindows, settingsParent: _settingsParent, choose: _choose, freshPanelIcons: _freshPanelIcons, refreshPanelWindows: _refreshPanelWindows,
  updater: _updater, quitToInstall: _quitToInstall, atmosDownloadUrl: _atmosDownloadUrl,
}) {
  const { app, BrowserWindow, dialog, safeStorage, session, shell } = electron;

  // ── Extension manager (Settings → Extensions, the footer icon) ───────────

  let _keyringWarned = false;
  /**
   * Linux: Chromium keeps cookies, and safeStorage what extensions seal
   * (Finance's connection, Matrix Chat's vault key), with a key from the
   * desktop's keyring (gnome-keyring, KWallet). With none it can reach (none
   * running or unlocked, or a desktop it doesn't know, such as Hyprland,
   * started without --password-store) it falls back to a fixed key, which
   * hides nothing: { backend } then, for Settings → Atmos to say so; null
   * with a keyring, or elsewhere.
   */
  function _keyringMissing() {
    if (!app.isReady()) return null;
    let backend;
    try {
      backend = safeStorage.getSelectedStorageBackend();
      if (backend !== 'basic_text' && safeStorage.isEncryptionAvailable()) return null;
    } catch {
      return null;
    }
    // Chromium picks its store when it first needs one, so this is said the
    // first time it's seen, not at startup.
    if (!_keyringWarned) {
      _keyringWarned = true;
      console.warn(`[main] no keyring (Chromium's "${backend}" store): cookies and what extensions seal are kept under a fixed key; start Atmos with a keyring unlocked at login (--password-store=gnome-libsecret)`);
    }
    return { backend };
  }

  /** What the footer icon needs: approvals, updates, changes waiting for a restart, and problems. */
  function _managerSummary(status = _manager.status()) {
    const problems = [];
    const approvals = [];
    const switchedOff = { plugin: _extensionPreferences()?.disabledIds('plugin') ?? new Set(), service: _extensionPreferences()?.disabledIds('service') ?? new Set() };
    for (const entry of [..._catalog.list('plugins'), ..._catalog.list('services')]) {
      if (_isStartupDisabled(entry)) continue;
      const trust = _trust()?.get(entry);
      const name = entry.manifest?.displayName || entry.id;
      // Extensions waiting for you (switched off since: no).
      if (['pending', 'changed'].includes(trust?.status)
        && !trust.approvalChanged && !switchedOff[entry.kind].has(entry.id)) {
        approvals.push({ kind: entry.kind, id: entry.id, name, status: trust.status });
        continue;
      }
      const deps = _dependencyState()?.get(refOf(entry));
      if (_refusedForSandbox(entry)) problems.push({ kind: entry.kind, id: entry.id, name, reason: _communityRefusal });
      else if (trust && !trust.loadable && ['tampered', 'blocked', 'incompatible'].includes(trust.status)) problems.push({ kind: entry.kind, id: entry.id, name, reason: trust.reason });
      else if (_activationFailures.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: _activationFailures.get(refOf(entry)) });
      else if (trust?.fellBackFrom) problems.push({ kind: entry.kind, id: entry.id, name, reason: `version ${trust.fellBackFrom.version} couldn't load` });
      // One stopped this session (removed, or its approval removed) isn't a problem of its own: its card says so.
      else if (deps && !deps.ok && trust?.loadable && !_stoppedNow.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: deps.problems[0] });
      // A developer folder the user let stand in for it that couldn't (while the setting still names it).
      else if (entry.standInRefused && _describeStandIn(entry).standInSetting === entry.standInRefused.folder) {
        problems.push({ kind: entry.kind, id: entry.id, name, reason: `its developer folder didn't stand in: ${entry.standInRefused.reason}` });
      }
    }
    // A newer Atmos: the updater's offer (it outlasts a check that couldn't
    // reach the source), else what the last check found.
    const update = _updater().state();
    const newer = update.version || status.core?.available || null;
    return {
      updates: status.updates, pending: status.pending.length, problems, approvals, checkedAt: status.checkedAt,
      atmosUpdate: newer ? { version: newer, current: app.getVersion(), download: _atmosDownloadUrl() !== null } : null,
      // Atmos updating itself: the setting, and where a newer version is.
      atmos: update,
      // Whether the last check heard from a source that names Atmos versions
      // (a folder of packages alone doesn't say whether Atmos is current).
      reached: !status.checkedAt || status.core?.seen === true,
      keyringMissing: _keyringMissing(),
      // Chromium's sandbox off: no web pages, and why (chromium-sandbox.cjs).
      sandboxOff: _webRefusal ? { title: _webRefusal.title, detail: _webRefusal.detail } : null,
    };
  }

  function _savedDevFolders() {
    const kept = _devFolders?.()?.saved?.() || {};
    return [...(kept.plugins || []), ...(kept.services || [])];
  }
  function _managerPayload(status = _manager.status()) {
    return { status, summary: _managerSummary(status), devFolders: _savedDevFolders() };
  }
  function _broadcastManager(status = _manager.status()) {
    const payload = _managerPayload(status);
    for (const win of _atmosWindows()) win.webContents.send('extensions:manager-changed', payload);
    return payload;
  }

  /**
   * Upgrading from an Atmos that bundled every extension, without packages of
   * its own: download what it had from the Atmos's own source, stage it, and
   * ask for a restart (Settings → Extensions opens on "Waiting for a
   * restart"). Offline, nothing is marked done, so the next start tries again.
   */
  let _upgradeDownloaded = false;
  async function _downloadForUpgrade() {
    try {
      const changes = await _manager.installFromSeed();
      _manager.finishSetup('upgrade');
      console.log(`[extensions] upgrade: downloaded ${changes.map(change => change.id).join(', ') || 'nothing'}; applied at the next restart`);
      _broadcastManager();
      if (changes.length) {
        _upgradeDownloaded = true;
        for (const win of _atmosWindows()) win.webContents.send('extensions:upgrade-downloaded', { changes });
      }
    } catch (error) {
      console.warn(`[extensions] upgrade: can't download extensions yet (${error.message}); trying again next start`);
    }
  }

  let _lastUpdateCheck = null;
  // A check that reached no source naming Atmos versions (the network not up
  // yet, at login) is tried again (update-retry.cjs), and by the hourly look below.
  const _updateRetry = createUpdateRetry({ check: () => void _checkForUpdates() });
  async function _checkForUpdates() {
    try {
      let status = await _manager.checkForUpdates();
      const seen = status.core?.seen === true;
      if (seen) _lastUpdateCheck = Date.now();
      _updateRetry.afterCheck(seen);
      // What an extension Atmos comes with recommends, the first time it does,
      // and Location for an extension that reads the location (it was part
      // of Atmos before 0.21): staged for the next restart, as an update that
      // first recommends one brings it. Not before an upgrade's own install.
      if (_manager.setupDone()) {
        const staged = await _manager.installBuiltInRecommendations().catch(error => {
          console.warn('[extensions] built-in recommendations:', error.message);
          return [];
        });
        if (staged.length) {
          console.log(`[extensions] staged ${staged.map(change => change.id).join(', ')}: recommended by an extension Atmos comes with, or used by one installed`);
          status = _manager.status();
        }
      }
      // What the sources name (with "Update Atmos automatically", downloaded
      // at once). An offer stands until its own source answers without it,
      // so being offline changes nothing.
      void _updater().consider(status.core?.offer || null, { answered: (status.sources || []).filter(source => source.ok).map(source => source.location) })
        .catch(() => {});
      return _broadcastManager(status);
    } catch (error) {
      console.warn('[extensions] update check failed:', error.message);
      _updateRetry.afterCheck(false);
      return _broadcastManager();
    }
  }

  function _managerHandler(name, fn) {
    // Settings's, once it is a window of its own.
    _page.handle(`extensions:${name}`, [ROLE.desktop], async (_event, ...args) => fn(...args));
  }

  _managerHandler('manager-status', () => _managerPayload());
  // Settings' Remove on a developer folder: stop developing it, now and at the next start.
  _managerHandler('forget-develop-folder', folder => {
    if (!_devFolders().forget(String(folder || ''))) throw new Error('That folder is not being developed');
    return _broadcastManager();
  });
  // The folders an extension was given (atmos.folders), for its page in Settings, and one taken back there.
  _managerHandler('given-folders', (kind, id) => _extensionAsks().folderGrants().list(`${kind === 'service' ? 'service' : 'plugin'}:${String(id)}`));
  _managerHandler('forget-given-folder', (kind, id, folder) => {
    const ref = `${kind === 'service' ? 'service' : 'plugin'}:${String(id)}`;
    const forgotten = _extensionAsks().folderGrants().forget(ref, String(folder));
    if (forgotten) console.log(`[extensions] ${ref} no longer has ${folder} (taken back in Settings)`);
    return forgotten;
  });
  _managerHandler('check-updates', () => _checkForUpdates());
  _managerHandler('install', async (kind, id) => {
    const result = await _manager.install(kind, id);
    return { changes: result.changes, ..._broadcastManager(result.status) };
  });
  _managerHandler('remove', (kind, id, options) => {
    const status = _manager.remove(kind, id, { deleteData: options?.deleteData === true });
    // Gone from use now where that's safe; deleted at the next start either way.
    try { _stopRemovedNow(kind, id); } catch (error) { console.warn(`[extensions] ${kind} '${id}' is removed at the next start; it couldn't stop now (${error.message})`); }
    return _broadcastManager(status);
  });
  _managerHandler('cancel', (kind, id) => _broadcastManager(_manager.cancel(kind, id)));
  // A picture of an extension's for Settings → Extensions (store.cjs: 'banner', 'icon', 'screenshot' n), as a data:
  // address: from the copy installed here when it has one (its own files, named by its extension.json), else from the
  // source that offers it, checked against that source's index. Null when it has none.
  _managerHandler('media', async (kind, id, role, n) => {
    if (!['plugin', 'service'].includes(kind) || typeof id !== 'string' || !['banner', 'icon', 'screenshot'].includes(role)) return null;
    const index = Number.isInteger(n) && n >= 0 ? n : 0;
    const entry = _catalog.find(`${kind}s`, id);
    if (entry?.path && entry.manifest && !entry.manifest.invalid) {
      const { fields } = readStoreManifest(entry.manifest);
      const file = role === 'screenshot' ? fields.screenshots[index] : fields[role];
      const type = file && storeMediaType(file, role);
      if (type) {
        try {
          const root = fs.realpathSync(entry.path);
          const full = fs.realpathSync(path.join(root, ...file.split('/')));
          if (full.startsWith(`${root}${path.sep}`) && fs.statSync(full).size <= STORE_LIMITS[role]) {
            return `data:${type};base64,${fs.readFileSync(full).toString('base64')}`;
          }
        } catch { /* not there: the source's copy, if any */ }
      }
    }
    const found = await _manager.media(kind, id, role, index);
    return found ? `data:${found.type};base64,${found.data.toString('base64')}` : null;
  });
  _managerHandler('add-source', async location => { _manager.addSource(location); return _checkForUpdates(); });
  _managerHandler('remove-source', async location => { _manager.removeSource(location); return _checkForUpdates(); });

  // Settings → Extensions → Add from file: main asks which files, so the page
  // never names a path. Each is checked as a repository's package is, installed
  // at the next start, then reviewed; one failing doesn't stop the others, and
  // what one needs another can bring (extension-manager.cjs installFromFiles).
  // The page gets each file's name and outcome, and what's still missing.
  _page.handle('extensions:add-file', [ROLE.desktop], async event => {
    const { canceled, filePaths } = await _choose(event, {
      title: 'Add extensions from files', buttonLabel: 'Add', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Atmos extensions', extensions: ['atmos'] }],
    });
    if (canceled || !filePaths?.length) return { canceled: true };
    const result = await _manager.installFromFiles(filePaths);
    for (const [index, outcome] of result.results.entries()) {
      if (outcome.error) console.warn(`[extensions] couldn't add ${filePaths[index]}: ${outcome.error}`);
      else console.log(`[extensions] added from ${filePaths[index]}: ${outcome.changes.map(change => `${change.kind} '${change.id}' ${change.version}`).join(', ')}`);
    }
    // A new one is installed now, and waits for your approval in the list (approved, it starts at once).
    const now = new Set(_installNewNow(result.changes).map(entry => `${entry.kind}:${entry.id}`));
    // An update of one running now: asked, and put in place now when it can be.
    const parent = _settingsParent(event);
    const show = options => (parent ? dialog.showMessageBox(parent, { noLink: true, ...options }) : dialog.showMessageBox({ noLink: true, ...options }));
    for (const change of result.changes) {
      const running = now.has(`${change.kind}:${change.id}`) ? null : _catalog.find(`${change.kind}s`, change.id);
      if (running && running.version !== change.version && await _offerUpdateNow(running, change, show)) now.add(`${change.kind}:${change.id}`);
    }
    const marked = change => ({ ...change, now: now.has(`${change.kind}:${change.id}`) });
    const results = result.results.map(outcome => (outcome?.changes ? { ...outcome, changes: outcome.changes.map(marked) } : outcome));
    return { results, changes: result.changes.map(marked), missing: result.missing, ..._broadcastManager() };
  });

  /**
   * Staged installs of extensions this Atmos doesn't have yet, put in place
   * now rather than at the next start: listed and assessed as the start
   * would have (waiting for approval). An update, or a removal, still waits
   * for the next start (the copy running now stays until then). Returns the
   * new catalog entries.
   */
  function _installNewNow(changes) {
    const fresh = (changes || []).filter(change => ['plugin', 'service'].includes(change.kind)
      && !_catalog.find(`${change.kind}s`, change.id));
    if (!fresh.length) return [];
    const added = [];
    for (const change of _manager.applyPending({ only: new Set(fresh.map(change => `${change.kind}:${change.id}`)) })) {
      if (change.action !== 'install') continue;
      const entry = _catalog.addInstalled(`${change.kind}s`, change.id);
      if (!entry) continue;
      _trust().reassess(`${change.kind}s`, entry);
      added.push(entry);
      console.log(`[extensions] installed ${change.kind} '${change.id}' ${change.version} now (new here: nothing to replace)`);
    }
    return added;
  }

  /**
   * Why the update of `entry` staged in `staged` can't replace it while Atmos
   * runs, or null when it can: both sandboxed, frames alone (no main.cjs),
   * installed here (not a stand-in, not Atmos's own), the same surfaces. Then
   * its frames reload from the new files, as a developer folder's do.
   */
  function _updateNowProblem(entry, staged) {
    if (!entry || entry.source !== 'installed' || entry.standIn) return 'it isn\u2019t an installed copy';
    if (!staged) return 'its update isn\u2019t staged';
    if (_removedNow.has(refOf(entry)) || _stoppedNow.has(refOf(entry))) return 'it was stopped this session';
    const next = _catalog.peek(`${entry.kind}s`, entry.id, staged);
    for (const item of [entry, next]) {
      if (item.access !== 'sandboxed' || fs.existsSync(path.join(item.path, 'main.cjs')) || frames.resolveRuntime(item) !== 'frame') return 'it has main-process code';
    }
    const shape = item => JSON.stringify(frames.describeContributions(item, _filesOf(item)));
    try { if (shape(entry) !== shape(next)) return 'its surfaces changed'; } catch (error) { return error.message; }
    _extensionFiles.forget(next);
    return null;
  }

  /**
   * An update of a running extension, put in place now (from a .atmos file):
   * asked first with what it asks for, then its files replaced and its
   * frames reloaded. False when it has to wait for the next start (said why
   * in the log), or you said not now.
   */
  async function _offerUpdateNow(entry, wanted, show) {
    const kindFolder = `${entry.kind}s`;
    const staged = _manager.stagedFolder(entry.kind, entry.id);
    const problem = _updateNowProblem(entry, staged);
    if (problem) { console.log(`[extensions] ${refOf(entry)} ${wanted.version} applies at the next start: ${problem}`); return false; }
    const preview = _trust().assess(kindFolder, _catalog.peek(kindFolder, entry.id, staged));
    // New files (an unsigned update's always are) wait for approval like a new install: this question is that approval.
    const awaiting = ['pending', 'changed'].includes(preview.status);
    if (!preview.loadable && !awaiting) { console.log(`[extensions] ${refOf(entry)} ${wanted.version} applies at the next start: ${preview.reason || preview.status}`); return false; }
    const name = oneLine(String(wanted.displayName || entry.manifest?.displayName || entry.id).slice(0, 80));
    const added = awaiting ? (preview.newPermissions || []) : [];
    const { response } = await show({
      type: 'question', buttons: ['Update now', 'At the next start'], defaultId: 0, cancelId: 1, title: 'Extensions',
      message: `Update ${name} to ${oneLine(wanted.version)}?`,
      detail: [
        `${name} ${oneLine(entry.version || '')} \u2192 ${oneLine(wanted.version)}`,
        added.length ? ['It now also asks to:', ...added.map(line => `\u2022 ${oneLine(line)}`)].join('\n') : 'It asks for nothing new.',
        'Its windows reload with the new version.',
      ].join('\n\n'),
    });
    if (response !== 0) return false;
    const done = _manager.applyPending({ only: new Set([refOf(entry)]) });
    if (!done.some(change => change.action === 'install')) return false;
    // The same entry, read again from its folder: everything that holds it sees the new version.
    const fresh = _catalog.peek(kindFolder, entry.id, entry.path);
    Object.assign(entry, { manifest: fresh.manifest, version: fresh.version, signature: fresh.signature, access: fresh.access });
    _extensionFiles.forget(entry);
    // Copies of the old files cached before extension files were served no-store: gone, so the reload runs the new code.
    try { await session.defaultSession.clearCache(); } catch { /* the reload still fetches what isn't cached */ }
    let trust = _trust().reassess(kindFolder, entry);
    if (['pending', 'changed'].includes(trust.status)) {
      _trust().approve(kindFolder, entry, trust.fingerprint);
      trust = _trust().reassess(kindFolder, entry);
    }
    _installBrowserPermissions(_activeEntries());
    _freshPanelIcons(entry);
    const description = _describeExtension(entry, _listedFiles(entry), new Set());
    for (const win of _atmosWindows()) win.webContents.send('extensions:developer-changed', { kind: entry.kind, id: entry.id, restart: !trust.loadable, extension: description });
    console.log(`[extensions] updated ${refOf(entry)} to ${entry.version} now (its frames reloaded)`);
    _broadcastManager();
    return true;
  }

  /**
   * A .atmos file opened from another app (atmos-control install: Files,
   * a browser's download, xdg-open, through atmos-extension-install.desktop):
   * checked as Settings' Add from file checks it, then one question, the
   * approval screen's: what it asks for. Install approves it and starts it
   * now; Cancel takes it away again. An update installs at the next start.
   */
  let _installAsking = false;
  async function _installFromApp(where) {
    let file;
    try { file = where.startsWith('file://') ? require('url').fileURLToPath(where) : path.resolve(where); } catch { return; }
    // Any program running as you can ask: one question at a time, never a pile.
    if (_installAsking || !file.endsWith('.atmos')) return;
    _installAsking = true;
    try {
      const focused = BrowserWindow.getFocusedWindow();
      const parent = focused && !focused.isDestroyed() && _atmosWindows().includes(focused) ? focused : null;
      const show = options => (parent ? dialog.showMessageBox(parent, { noLink: true, ...options }) : dialog.showMessageBox({ noLink: true, ...options }));
      const result = await _manager.installFromFiles([file]);
      const outcome = result.results[0];
      if (!outcome || outcome.error) {
        await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: 'Atmos can\u2019t install that file', detail: oneLine(outcome?.error || 'unknown problem') });
        return;
      }
      const added = _installNewNow(result.changes);
      const wanted = outcome.changes[0];
      const entry = added.find(item => item.kind === wanted.kind && item.id === wanted.id);
      const name = oneLine(String(wanted.displayName || wanted.id).slice(0, 80));
      _broadcastManager();
      if (!entry) {
        const running = _catalog.find(`${wanted.kind}s`, wanted.id);
        if (running && await _offerUpdateNow(running, wanted, show)) return;
        await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} ${oneLine(wanted.version)} is installed`, detail: 'It replaces the copy running now at Atmos\u2019s next start.' });
        return;
      }
      const assessed = _trust().get(entry);
      if (assessed && !assessed.loadable && assessed.status !== 'pending') {
        await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} can\u2019t run here`, detail: oneLine(assessed.reason || assessed.status) });
        return;
      }
      const signed = entry.signature?.status === 'verified' ? `Signed by ${oneLine(entry.signature.publisher || entry.manifest?.publisher || 'its author')}.` : 'Not signed: install it only if you know where it came from.';
      const { response } = await show({
        type: 'question', buttons: ['Install', 'Cancel'], defaultId: 0, cancelId: 1, title: 'Extensions',
        message: `Install ${name}?`,
        detail: [`${name} ${oneLine(wanted.version)} (${wanted.kind} '${wanted.id}')`, ['It asks to:', ...(assessed?.permissionSummary || []).map(line => `\u2022 ${oneLine(line)}`)].join('\n'), signed].join('\n\n'),
      });
      const kindFolder = `${entry.kind}s`;
      if (response !== 0) {
        try { _manager.remove(entry.kind, entry.id, { deleteData: true }); } catch (error) { console.warn(`[extensions] ${entry.kind} '${entry.id}' not installed after all; it couldn't be taken away (${error.message})`); }
        console.log(`[extensions] ${entry.kind} '${entry.id}' opened from a file and cancelled: removed at the next start`);
        _broadcastManager();
        return;
      }
      let loaded = null;
      if (assessed?.status === 'pending') _trust().approve(kindFolder, entry, assessed.fingerprint);
      try { loaded = _loadApprovedNow(kindFolder, entry); } catch (error) { console.warn(`[extensions] ${entry.kind} '${entry.id}' approved; it loads at the next start (${error.message})`); }
      if (loaded) {
        for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', loaded);
        _refreshPanelWindows();
      } else {
        await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} is installed`, detail: entry.access === 'full' ? 'It has full access, which starts with Atmos: it runs from Atmos\u2019s next start.' : 'It runs from Atmos\u2019s next start.' });
      }
      _broadcastManager();
    } catch (error) {
      console.warn(`[extensions] couldn't install ${file}: ${error.message}`);
    } finally {
      _installAsking = false;
    }
  }
  // … → Develop from a folder: a developer folder for this session, as
  // --dev-extension's. You chose it here, so nothing asks again.
  _page.handle('extensions:develop-folder', [ROLE.desktop], async event => {
    const { canceled, filePaths } = await _choose(event, { title: 'Develop an extension from a folder', buttonLabel: 'Develop', properties: ['openDirectory'] });
    if (canceled || !filePaths?.length) return { canceled: true };
    const result = await _devFolders().offer({ plugins: [filePaths[0]] }, { ask: false });
    if (!result.loaded.length && result.refused.length) throw new Error(`${path.basename(filePaths[0])}: ${result.refused[0].problem}`);
    return { loaded: result.loaded, ..._broadcastManager() };
  });
  // A frame of an extension didn't load: if that's an update in its first
  // session, the version it replaced runs from the next start (R4).
  // From the background window too (its boot frames), for the extensions it speaks for.
  _page.handle('extensions:frame-failed', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, reason) => {
    _mustActFor(event, `${kind}:${id}`);
    // A stand-in's frame isn't the update's (its record stays as it is).
    if (_catalog.find(kind === 'plugin' ? 'plugins' : 'services', String(id))?.standIn) return false;
    const failed = _manager.startFailed(String(kind), String(id), String(reason || '').slice(0, 300));
    if (failed) console.warn(`[extensions] the update of ${kind}:${id} didn't start (${reason}); the version before it runs from the next start`);
    return failed;
  });
  _managerHandler('take-data-cleanup', () => _extensionData().takeCleanup());
  // Atmos updating itself: download when asked (automatic updates off), install
  // now, and the setting.
  _managerHandler('atmos-update-download', async () => {
    await _updater().download();
    return _broadcastManager();
  });
  _managerHandler('atmos-update-install', () => {
    _quitToInstall();
    return _broadcastManager();
  });
  _managerHandler('atmos-update-auto', on => {
    _updater().setAuto(on === true);
    return _broadcastManager();
  });
  _managerHandler('open-atmos-download', async () => {
    const url = _atmosDownloadUrl();
    if (!url) throw new Error('No download page is set for Atmos');
    await shell.openExternal(url);
    return true;
  });
  // An upgrade's extensions downloaded already, for a page that starts after they were.
  _managerHandler('upgrade-is-downloaded', () => _upgradeDownloaded);

  return {
    broadcastManager: _broadcastManager, checkForUpdates: _checkForUpdates, downloadForUpgrade: _downloadForUpgrade, installFromApp: _installFromApp,
    /** When a source that names Atmos versions last answered, or null. */
    lastUpdateCheck: () => _lastUpdateCheck,
  };
}

module.exports = { createExtensionInstalls };
