'use strict';
/**
 * What Atmos's pages are told of each plugin (moved out of main.js 25 Dec
 * 2026, as it was): the lists they load from, and for Settings what it may do,
 * what it shares with the others and who made it. And who may call whom
 * (invoke-authorizer.cjs), since both read the same declarations.
 *
 *   createPluginDescribe({ page, roles, ROLE, catalog, manager, frames, ... })
 *     trust(), dependencyState(), dependents(), extensionPreferences(),
 *     devFolders()   main.js's own, as they are now
 */
const { isAtmos } = require('./atmos-name.cjs');
const { exportDetails, describeExports, sharingRisk, SYSTEM_INVOKES } = require('./plugin-permissions.cjs');
const { normalizeDependencies, refOf } = require('./plugin-dependencies.cjs');
const { createInvokeAuthorizer } = require('./invoke-authorizer.cjs');
const { createPluginFiles } = require('./plugin-files.cjs');

function createPluginDescribe({
  page: _page, roles: _roles, ROLE, frames, catalog: _catalog, manager: _manager, trust: _trust, dependencyState: _dependencyState, dependents: _dependents,
  extensionPreferences: _pluginPreferences, devFolders: _devFolders, activationFailures: _activationFailures, stoppedNow: _stoppedNow, removedNow: _removedNow,
  entryOf: _entryOf, isActive: _isActive, isBuiltIn: _isBuiltIn, standInBase: _standInBase, taskbarSlots: _taskbarSlots, backgroundPlugins: _backgroundPlugins,
}) {
  // ── What plugins share with each other ("exports") ───────────────────
  // A plugin reaches another's IPC handlers, events and exposed methods
  // only when it declares it in "permissions.invokes" and
  // the other lists them in "exports" for its tier (plugin-permissions.cjs).

  // Who may call main.cjs IPC handlers, and what each plugin may use of
  // another's: invoke-authorizer.cjs.
  const _invokes = createInvokeAuthorizer({
    actsFor: (event, ref) => _roles.actsFor(event, ref),
    entryOf: ref => _entryOf(ref),
    isActive: entry => _isActive(entry),
    trustOf: entry => _trust()?.get(entry) || null,
  });

  /** What `entry` may use of the plugin `targetRef`: { ipc, events, methods }, or null for itself. */
  function _reachOf(entry, targetRef) {
    return _invokes.reachOf(entry, targetRef);
  }

  /** For each plugin a framed one declares: what it may use of it. */
  function _reachFor(entry) {
    const out = {};
    for (const target of _trust()?.get(entry)?.permissions.invokes || []) {
      if (target === `${entry.kind}:${entry.id}`) continue;
      const reach = _entryOf(target) && _reachOf(entry, target); // none for one that isn't installed
      if (reach) out[target] = reach;
    }
    return out;
  }

  /** Plain-language lines for Settings: what it can use of each plugin it declares. */
  function _describeSharing(entry) {
    const lines = [];
    for (const target of _trust()?.get(entry)?.permissions.invokes || []) {
      if (target === `${entry.kind}:${entry.id}`) continue;
      // Atmos's own calls (atmos.wallpaper, atmos.location…): Core in between,
      // nothing the other plugin shares. The permissions list says them.
      if (Object.hasOwn(SYSTEM_INVOKES, target)) continue;
      const owner = _entryOf(target);
      const name = owner?.manifest?.displayName || target.split(':')[1];
      if (!owner) { lines.push(`${name}: not installed`); continue; }
      // The Wallpaper and Audio system services are Atmos's own SDK calls, and
      // a library without a main.cjs is only code the plugin imports:
      // nothing to share.
      if (owner.access === 'system' || (owner.manifest?.library === true && !_trust()?.get(owner)?.hasMain)) continue;
      const reach = _reachOf(entry, target);
      if (reach.ipc.includes('*')) { lines.push(`${name}: everything (it doesn't list what it shares yet)`); continue; }
      // With what each gives, where the owner says (SDK 1.1 descriptions).
      let details = null;
      try { details = exportDetails(owner.manifest?.exports); } catch { details = null; }
      const said = (kind, item, label) => {
        const description = details?.[kind]?.[item]?.description;
        return description ? `${label} (${description})` : label;
      };
      const parts = [
        ...(reach.config || []).map(item => said('config', item, `its saved ${item}`)),
        ...reach.ipc.map(item => said('ipc', item, item)),
        ...reach.methods.map(item => said('methods', item, item)),
        ...reach.events.map(event => said('events', event, `${event} events`)),
      ];
      lines.push(parts.length
        ? `${name}: ${parts.join(', ')}`
        : `${name} shares nothing with ${entry.access === 'sandboxed' ? 'community' : 'other'} plugins`);
    }
    return lines;
  }

  /** Checked by plugin-host.cjs before every main.cjs IPC handler runs (invoke-authorizer.cjs). */
  function _authorizeInvoke(event, caller, target) {
    return _invokes.authorize(event, caller, target);
  }

  /**
   * What it shares with others, for its own card and approval prompt (null:
   * no "exports" block), and a warning when it holds something sensitive and
   * shares anything with every plugin.
   */
  function _describeOwnExports(entry) {
    const declared = entry.manifest && !entry.manifest.invalid ? entry.manifest.exports : undefined;
    let shares = null;
    try { shares = describeExports(declared); } catch { shares = []; }
    // A sandboxed plugin without a block shares with plugins with full access only.
    if (shares === null && entry.access !== 'system') {
      let offers = !!_trust()?.get(entry)?.hasMain;
      try { offers ||= frames.describeContributions(entry, _filesOf(entry)).some(item => item.surface === 'boot'); } catch { /* no surfaces to speak of */ }
      shares = offers ? ['Plugins with full access can use everything it offers (it doesn\u2019t list what it shares)'] : [];
    }
    return { shares: shares || [], sharingRisk: sharingRisk(entry.manifest?.permissions, declared) };
  }

  function _describeTrust(entry) {
    const trust = _trust()?.get(entry);
    if (!trust) return {};
    return {
      status: trust.status,
      statusReason: trust.reason,
      permissions: trust.permissions,
      permissionSummary: trust.permissionSummary,
      sharing: _describeSharing(entry),
      ..._describeOwnExports(entry),
      newPermissions: trust.newPermissions || [],
      hasMain: trust.hasMain,
      // Full access only to show web pages (plugin-access.mjs): Settings's warning says so.
      webOnly: trust.webOnly === true,
      fingerprint: trust.fingerprint || null,
      approvalChanged: trust.approvalChanged === true,
      // Its approval was removed this session, and it stopped then.
      stoppedNow: _stoppedNow.has(refOf(entry)) && !_removedNow.has(refOf(entry)),
      // You removed it this session, and it stopped then (extensions:remove):
      // it stays stopped until the next start, even if you cancel the removal.
      removedNow: _removedNow.has(refOf(entry)),
      // Whether its author signed it (and with which key), who it says made it,
      // and the GitHub repository it was installed from, if any.
      authorSignature: trust.authorSignature || null,
      creator: _creatorOf(entry, trust),
      origin: entry.source === 'installed' ? _repoOrigin(entry) : null,
    };
  }

  /** Who it says made it. Anyone can write a name; only Atmos's own files and keys get to be Atmos. */
  function _creatorOf(entry, trust) {
    const said = typeof entry.manifest?.publisher === 'string' ? entry.manifest.publisher.trim() : '';
    if (!isAtmos(said)) return said || null;
    return entry.source === 'bundled' || entry.source === 'core' || trust?.authorSignature?.known === true ? said : null;
  }

  /** The repository a sandboxed plugin came from: { repo, keyId, keyChanged }, or null (added by hand). */
  function _repoOrigin(entry) {
    const origin = _manager.repoOrigin(entry.kind, entry.id);
    // Only while what's installed is what came from it (not a copy put over it by hand).
    if (!origin || (origin.version && entry.version !== origin.version)) return null;
    return { repo: origin.repo || null, keyId: origin.keyId || null, keyChanged: origin.keyChanged === true, file: origin.source === 'file' ? origin.file || '' : null };
  }

  /** Its slot for the pages, with whether it's all it is (`only`) and, an app's, whether it's shown (`shown`). */
  function _describeSlot(entry) {
    const files = _filesOf(entry), slot = frames.describeSlot(entry, files);
    return slot && { ...slot, only: frames.isSlotOnly(entry, files), shown: _taskbarSlots().isOn(refOf(entry)) };
  }

  function _describeRuntime(entry) {
    const runtime = frames.resolveRuntime(entry);
    const trust = _trust()?.get(entry);
    const out = { runtime };
    if (frames.isLibrary(entry)) {
      out.libraryBase = `${frames.frameOrigin(entry)}${frames.extensionPath(entry)}`;
    }
    if (runtime !== 'frame') return out;
    out.frame = {
      origin: frames.frameOrigin(entry),
      base: frames.extensionPath(entry),
      allow: frames.framePermissionsPolicy(trust?.permissions),
      contributions: frames.describeContributions(entry, _filesOf(entry)),
      // rev/ commands for Atmos's command bar ("contributes.commands").
      commands: frames.describeCommands(entry),
      // Its slot on the taskbar ("contributes.taskbar"), or null.
      slot: _describeSlot(entry),
      // What the plugins it declares share with it (the bridge checks these).
      reach: _reachFor(entry),
    };
    return out;
  }

  function _describePlugin(entry, files, disabled) {
    return {
      id: entry.id, kind: entry.kind, path: entry.path, files,
      manifest: entry.manifest,
      access: entry.access,
      source: entry.source,
      // One of the plugins Atmos ships with: its panel is the default.
      builtIn: _isBuiltIn(entry),
      developerRestart: _devFolders().restartNeeded(refOf(entry)),
      developerMainChanged: _devFolders().mainChanged(refOf(entry)),
      developerIgnored: entry.developerIgnored || null,
      ..._describeStandIn(entry),
      enabled: entry.access === 'system' || !disabled.has(entry.id),
      active: _isActive(entry),
      ..._describeTrust(entry),
      ..._describePackage(entry),
      ..._describeRuntime(entry),
    };
  }

  /**
   * A developer folder standing in for a plugin (21 October 2026),
   * for Settings: the one running (`standIn`), the one the setting names now
   * (`standInSetting`: differs from the running one until a restart), the
   * one that couldn't load (`standInRefused`), and whether the row may offer
   * one (`mayStandIn`: a plugin, or an approved community plugin
   * installed here, 25 October 2026).
   */
  function _describeStandIn(entry) {
    if (entry.kind !== 'plugin') return { mayStandIn: false };
    const base = entry.standIn?.base || _standInBase(entry);
    let setting = null;
    try { setting = _pluginPreferences()?.standIns()[entry.id] || null; } catch { /* unreadable: none */ }
    return {
      mayStandIn: !!base,
      standIn: entry.standIn ? { folder: entry.standIn.folder, baseVersion: base.version || null, baseSource: base.source } : null,
      standInSetting: setting,
      standInRefused: entry.standInRefused || null,
    };
  }

  // The background window (4c) is told only of the plugins whose boot
  // frames it holds, and the libraries they may load.
  // A panel's window (step 5): its own plugin, and the libraries.
  const _forWindow = (event, entries) => {
    const record = _roles.of(event);
    const library = entry => entry.kind === 'service' && entry.manifest?.library === true;
    if (record?.role === ROLE.background) return entries.filter(entry => _backgroundPlugins().includes(refOf(entry)) || library(entry));
    if (record?.role === ROLE.panel) return entries.filter(entry => record.extensions !== '*' && (record.extensions.has(refOf(entry)) || library(entry)));
    return entries;
  };
  _page.handle('plugins:list', [ROLE.desktop, ROLE.background, ROLE.panel], async event => {
    const disabled = _pluginPreferences()?.disabledIds('plugin') ?? new Set();
    try {
      // Start order ("after", else alphabetical) decides the order the renderer
      // loads entry points in, and so the panel discovery/default order.
      return _describeEach(_forWindow(event, _catalog.list('plugins')), disabled, 'plugins:list');
    } catch (e) {
      console.error('[main] plugins:list error:', e.message);
      return [];
    }
  });

  // A plugin's files, walked once (plugin-files.cjs).
  const _pluginFiles = createPluginFiles();
  const _filesOf = entry => _pluginFiles.filesOf(entry);
  const _listedFiles = entry => _pluginFiles.listedFiles(entry);

  /** Each plugin described (_describePlugin), one that can't be left out and said, not the whole list. */
  function _describeEach(entries, disabled, channel) {
    const out = [];
    for (const entry of entries) {
      try {
        out.push(_describePlugin(entry, _listedFiles(entry), disabled));
      } catch (e) {
        console.error(`[main] ${channel}: ${entry.kind} '${entry.id}' left out:`, e.message);
      }
    }
    return out;
  }

  _page.handle('services:list', [ROLE.desktop, ROLE.background, ROLE.panel], async event => {
    const disabled = _pluginPreferences()?.disabledIds('service') ?? new Set();
    try {
      return _describeEach(_forWindow(event, _catalog.list('services')), disabled, 'services:list');
    } catch (e) {
      console.error('[main] services:list error:', e.message);
      return [];
    }
  });


  /** Version, publisher and dependency details for Settings. */
  function _describePackage(entry) {
    const trust = _trust()?.get(entry);
    const state = _dependencyState()?.get(refOf(entry));
    const label = ref => {
      const [kind, id] = ref.split(':');
      const target = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
      const declared = target?.manifest?.displayName || target?.manifest?.name;
      // Same fallback as Settings' own labels: "market-data" → "Market Data".
      return typeof declared === 'string' && declared.trim()
        ? declared.trim()
        : id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    };
    return {
      version: entry.version || null,
      publisher: entry.manifest?.publisher || null,
      signature: trust?.signature || entry.signature || null,
      fellBackFrom: trust?.fellBackFrom || null,
      dependencies: normalizeDependencies(entry.manifest).list
        .map(dep => {
          const [kind, id] = dep.ref.split(':');
          const system = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id)?.access === 'system';
          return { ref: dep.ref, name: label(dep.ref), range: dep.range, optional: dep.optional, system };
        }),
      dependencyProblems: _activationFailures.has(refOf(entry)) ? [_activationFailures.get(refOf(entry))] : state?.problems || [],
      activationFailed: _activationFailures.has(refOf(entry)),
      optionalMissing: (state?.optionalMissing || []).map(label),
      usedBy: (_dependents().get(refOf(entry)) || []).map(item => ({ ref: item.ref, name: label(item.ref), optional: item.optional })),
      removable: (entry.standIn?.base || entry).source === 'installed' || (entry.standIn?.base || entry).source === 'previous',
      bundledFallback: entry.fallback?.source === 'bundled',
    };
  }

  return {
    authorizeInvoke: _authorizeInvoke, describePlugin: _describePlugin, describeRuntime: _describeRuntime, describeStandIn: _describeStandIn,
    extensionFiles: _pluginFiles, filesOf: _filesOf, listedFiles: _listedFiles, invokes: _invokes,
  };
}

module.exports = { createPluginDescribe };
