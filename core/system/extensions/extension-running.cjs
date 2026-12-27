'use strict';
/**
 * Extensions switched on and off, approved, and stopped while Atmos runs
 * (moved out of main.js 25 Dec 2026, as it was). Whether one may run is the
 * trust check's to say (extension-trust.cjs); this acts on it.
 *
 *   createExtensionRunning({ page, ROLE, catalog, frames, trust(), ... })
 *   → { loadApprovedNow(folder, entry), stopNow(entry), stopRemovedNow(kind, id) }
 */
const { resolveDependencies, normalizeDependencies, refOf } = require('../../js/core/extension-dependencies.cjs');

function createExtensionRunning({
  page: _page, ROLE, frames, catalog: _catalog, trust: _trust, dependencyState: _dependencyState, extensionPreferences: _extensionPreferences, startupDisabled: _startupDisabled,
  activationFailures: _activationFailures, stoppedNow: _stoppedNow, removedNow: _removedNow, resolveDependencyState: _resolveDependencyState,
  isActive: _isActive, isUsableAlone: _isUsableAlone, isStartupDisabled: _isStartupDisabled, activeEntries: _activeEntries, installBrowserPermissions: _installBrowserPermissions,
  describeExtension: _describeExtension, filesOf: _filesOf, listedFiles: _listedFiles, slotsChanged: _slotsChanged,
  atmosWindows: _atmosWindows, refreshPanelWindows: _refreshPanelWindows, broadcastManager: _broadcastManager,
}) {
  _page.handle('extensions:set-enabled', [ROLE.desktop], async (_event, kind, id, enabled) => {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (entry?.access === 'system' && enabled === false) throw new Error(`'${id}' is a system extension and cannot be disabled`);
    const result = _extensionPreferences().setEnabled(kind, id, enabled);
    // One that's only a slot goes from the taskbar, or comes back, at once; off when Atmos started, it starts now.
    if (entry && frames.isSlotOnly(entry, _filesOf(entry))) {
      if (enabled && _isStartupDisabled(entry) && !_stoppedNow.has(refOf(entry))) {
        _startupDisabled()[kind].delete(id);
        try { _tellLoaded(_loadApprovedNow(kind === 'plugin' ? 'plugins' : 'services', entry)); }
        catch (error) { console.warn(`[extensions] ${kind} '${id}' switched on; it loads at the next start (${error.message})`); }
      }
      _slotsChanged();
    }
    _broadcastManager(); // "Keep disabled" ends a wait for approval
    return result;
  });

  /**
   * A sandboxed extension approved while Atmos runs loads at once, with any
   * sandboxed extension that was waiting only for it (a plugin that needs a
   * service just approved). They run only in frames, so there is no main.cjs
   * to start: what a start does for them is trust (reassessed here), their
   * dependencies (resolved again), their files served and browser
   * permissions granted (both follow _isActive), and their surfaces, which
   * the page registers from the descriptions this returns. One with full access
   * extension that could now load too waits for a restart. Returns null,
   * and changes nothing, when the approved one can't load this session
   * (switched off at startup, or a dependency that isn't loading).
   */
  function _loadApprovedNow(folder, entry) {
    if (!entry || entry.access !== 'sandboxed' || entry.source === 'developer') return null;
    const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
    const before = new Set(all.filter(_isActive).map(refOf));
    // This one, and any approved earlier this session that couldn't load then
    // (it needed this one), as they are now.
    const assessed = new Map([[entry, _trust().assess(folder, entry)]]);
    for (const item of all) {
      const trust = _trust().get(item);
      if (item !== entry && item.access === 'sandboxed' && item.source !== 'developer' && trust?.approvalChanged && !trust.loadable) {
        assessed.set(item, _trust().assess(`${item.kind}s`, item));
      }
    }
    const usable = item => (assessed.has(item)
      ? assessed.get(item).loadable && !_isStartupDisabled(item) && !_activationFailures.has(refOf(item))
      : _isUsableAlone(item));
    const fresh = resolveDependencies(all, usable);
    let loading = all.filter(item => !before.has(refOf(item)) && item.access === 'sandboxed' && item.source !== 'developer'
      && usable(item) && fresh.get(refOf(item))?.ok);
    // Each needs what it requires to be loading already, or loading with it.
    for (let changed = true; changed;) {
      changed = false;
      const refs = new Set([...before, ...loading.map(refOf)]);
      const next = loading.filter(item => normalizeDependencies(item.manifest).list.every(dep => dep.optional || refs.has(dep.ref)));
      if (next.length !== loading.length) { loading = next; changed = true; }
    }
    if (!loading.includes(entry)) return null;
    for (const item of loading) if (assessed.has(item)) _trust().reassess(`${item.kind}s`, item);
    for (const item of loading) _dependencyState().set(refOf(item), fresh.get(refOf(item)));
    _installBrowserPermissions(_activeEntries());
    console.log(`[extensions] ${entry.kind} '${entry.id}' starts; loading ${loading.map(refOf).join(', ')} now`);
    // Services before plugins, each in start order, as at startup.
    const disabled = { plugin: _extensionPreferences()?.disabledIds('plugin') ?? new Set(), service: _extensionPreferences()?.disabledIds('service') ?? new Set() };
    const order = [..._catalog.list('services'), ..._catalog.list('plugins')];
    return order.filter(item => loading.includes(item)).map(item => _describeExtension(item, _listedFiles(item), disabled[item.kind]));
  }

  /** Extensions started just now (_loadApprovedNow's, or null): the pages register them, and their panels get windows. */
  function _tellLoaded(loaded) {
    if (!loaded) return;
    _refreshPanelWindows(); // first: a panel the desktop doesn't know has a window, it shows on itself
    for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', loaded);
  }

  // Third-party approval: the renderer passes the fingerprint it showed the
  // user; approval is refused if the files changed since. It loads at once
  // when it can (_loadApprovedNow), otherwise at the next start.
  _page.handle('extensions:approve', [ROLE.desktop], async (_event, kind, id, fingerprint) => {
    const folder = kind === 'plugin' ? 'plugins' : 'services';
    const entry = _catalog.find(folder, id);
    const result = _trust().approve(folder, entry, fingerprint);
    let loaded = null;
    // Stopped this session (its approval removed): it starts again at the next start.
    try { loaded = entry && _stoppedNow.has(refOf(entry)) ? null : _loadApprovedNow(folder, entry); }
    catch (error) { console.warn(`[extensions] ${kind} '${id}' approved; it loads at the next start (${error.message})`); }
    // The page registers their surfaces and starts their background frames.
    _tellLoaded(loaded);
    _broadcastManager();
    return loaded ? { ...result, restartRequired: false, loaded } : { ...result, loaded: [] };
  });

  /**
   * A sandboxed extension whose approval was just removed stops now, with
   * whatever needed it: it no longer counts as running (every channel to
   * Core, its files and its browser permissions follow _isActive), and the
   * page tears down its frames (extensions:stopped). Returns the refs that
   * stopped. The reverse of _loadApprovedNow; approving it again this
   * session takes a restart.
   */
  function _stopNow(entry, { removed = false, why = removed ? 'removing' : 'approval removed for' } = {}) {
    const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
    const before = new Set(all.filter(_isActive).map(refOf));
    if (!before.has(refOf(entry))) return [];
    _stoppedNow.add(refOf(entry));
    if (removed) _removedNow.add(refOf(entry));
    _resolveDependencyState();
    const stopped = all.filter(item => before.has(refOf(item)) && !_isActive(item)).map(refOf);
    _installBrowserPermissions(_activeEntries());
    console.log(`[extensions] ${why} ${refOf(entry)}; stopped ${stopped.join(', ')}`);
    return stopped;
  }

  /**
   * An extension you just removed (deleted at the next start) stops now when
   * that is safe: a sandboxed one installed here, its frames only, with no
   * copy bundled with Atmos to take its place at the restart and no developer
   * folder standing in for it. Main-process code (full access) can't be
   * stopped while Atmos runs, so the rest keep running until the restart.
   * Cancelling the removal doesn't start it again before the restart (frames
   * stopped this session stay stopped, as after Remove approval).
   */
  function _stopRemovedNow(kind, id) {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || entry.access !== 'sandboxed' || entry.standIn || !['installed', 'previous'].includes(entry.source)
      || entry.fallback?.source === 'bundled') return [];
    const stopped = _stopNow(entry, { removed: true });
    if (stopped.length) {
      for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped, { reason: 'removed' });
      _refreshPanelWindows();
    }
    return stopped;
  }

  /**
   * A developer folder forgotten in Settings: stops now, as a removed
   * extension does. It leaves the catalog next (extension-developer.cjs), so
   * nothing is kept against its id: the folder can be added again at once.
   */
  function _stopDeveloperNow(kind, id) {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || entry.source !== 'developer') return [];
    const stopped = _stopNow(entry, { why: 'no longer developing' });
    _stoppedNow.delete(refOf(entry));
    if (stopped.length) {
      for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped, { reason: 'forgot' });
      _refreshPanelWindows();
    }
    return stopped;
  }

  _page.handle('extensions:revoke', [ROLE.desktop], async (_event, kind, id) => {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || !['installed', 'previous'].includes(entry.source)) throw new Error('Only installed extensions have approvals');
    _trust().revoke(entry);
    // Its main-process code can't be stopped while Atmos runs: it stops at the restart.
    if (entry.access === 'full') {
      _broadcastManager();
      return { restartRequired: true, stopped: [] };
    }
    const stopped = _stopNow(entry);
    if (stopped.length) {
      for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped);
      // Their panels' windows go with them (a window of a stopped extension would be empty).
      _refreshPanelWindows();
    }
    _broadcastManager();
    return { restartRequired: false, stopped };
  });

  return { loadApprovedNow: _loadApprovedNow, stopNow: _stopNow, stopRemovedNow: _stopRemovedNow, stopDeveloperNow: _stopDeveloperNow };
}

module.exports = { createExtensionRunning };
