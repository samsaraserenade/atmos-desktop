const fs = require('fs');
const { EventEmitter } = require('events');
const { CONTEXT_ELECTRON, normalizePermissions } = require('./extension-permissions.cjs');
const path = require('path');
const { normalizeDependencies } = require('./extension-dependencies.cjs');
const { checkEngines } = require('./extension-version.cjs');
const { startProcessBackend, wantsProcess, processRefusal } = require('./extension-process.cjs');
const { manifestFile } = require('./manifest-file.cjs');

// Main-process mirror of capabilities.js. Keep these values aligned so a
// manifest receives the same decision before privileged and renderer loading.
// apiVersion 4 is SDK 1.0: "engines" and the SDK 1.0 calls. A manifest that
// says 4 isn't loaded by Atmos 0.14 and older, which don't read "engines".
const CORE_API_VERSION = 4;
const CORE_CAPABILITIES = new Map(Object.entries({
  'extensions.manifest': 1,
  'events.namespaced': 1,
  'lifecycle.context': 1,
  'renderer.capabilities': 1,
  'surface.workspace': 1,
  'context-menu.contributions': 1,
  'state.namespaced': 1,
  'settings.appearance-contributions': 1,
  'extensions.frames': 3, // the SDK level before SDK 1.0 (2: listen, shortcut; 3: menus, notifications, wallpaper, audio, drawers, boot keys…)
  'files.save': 1, // a file the user names in Atmos's save dialog, after a click (atmos.files.save, SDK 1.10)
  'midi.input': 1, // what MIDI devices play, channel messages only ("midi"; atmos.midi, SDK 1.10)
}));
// Capabilities Atmos had and deleted without a new API version (SDK 1.19:
// 'files.open', receiving files opened in Atmos Files; 1.24 effects; 1.25 inputs
// and outputs). A package that asks
// for one still loads, without it: the calls went with it, and nothing is
// granted in its place. Not listed as a capability Atmos has.
const LEGACY_CAPABILITIES = new Set(['files.open', 'overlay.effect', 'settings.bindings']);

// How long a main.cjs activate() may take before Atmos gives up on it and
// carries on starting without it (and without what needs it).
const ACTIVATION_TIMEOUT_MS = 10_000;

function readCompatibleManifest(extensionRoot, options) {
  const manifestPath = manifestFile(extensionRoot);
  if (!fs.existsSync(manifestPath)) return { compatible: true, manifest: null };

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return { compatible: false, reason: `invalid plugin.json: ${error.message}` };
  }
  return checkCompatibility(manifest, options);
}

/**
 * Whether this Core can run an extension with this manifest: { compatible,
 * reason, manifest }. "engines.atmos" against `appVersion` (this Atmos's
 * version), then the older apiVersion and capability requirements.
 */
function checkCompatibility(manifest, { appVersion = null } = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { compatible: false, reason: 'plugin.json root must be an object' };
  }
  if (manifest.apiVersion !== undefined && !Number.isFinite(manifest.apiVersion)) {
    return { compatible: false, reason: 'apiVersion must be a number' };
  }
  if (Number.isFinite(manifest.apiVersion) && manifest.apiVersion > CORE_API_VERSION) {
    return {
      compatible: false,
      reason: `Needs a newer Atmos (plugin API ${manifest.apiVersion}; this one has ${CORE_API_VERSION})`,
    };
  }
  const engines = checkEngines(manifest, appVersion);
  if (!engines.ok) return { compatible: false, reason: engines.reason };

  const requirements = Array.isArray(manifest.requires)
    ? manifest.requires.map(name => [name, 1])
    : manifest.requires && typeof manifest.requires === 'object'
      ? Object.entries(manifest.requires)
        .filter(([, required]) => required !== false)
        .map(([name, version]) => [name, Number.isFinite(version) ? version : 1])
      : [];
  for (const [name, version] of requirements) {
    if (LEGACY_CAPABILITIES.has(name)) continue;
    if ((CORE_CAPABILITIES.get(name) ?? 0) < version) {
      return { compatible: false, reason: `Needs a capability this Atmos doesn't have ('${name}' ${version})` };
    }
  }
  return { compatible: true, manifest };
}

const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Orders extensions of one kind so each one starts after its dependencies
 * of the same kind ("dependencies", see extension-dependencies.cjs) and
 * the ids its manifest lists in the older `after`. Ones that are not
 * present here (not installed, disabled or incompatible) are ignored; the
 * dependency check decides separately whether that stops an extension
 * loading. Ties keep alphabetical order, and a cycle is reported and
 * broken alphabetically rather than blocking startup.
 *
 * @param {{ id: string, kind?: 'plugin'|'service', manifest?: object | null }[]} entries
 * @param {(message: string) => void} [warn]
 */
function orderExtensions(entries, warn = message => console.warn(message)) {
  const byId = new Map([...entries].sort((a, b) => a.id.localeCompare(b.id)).map(entry => [entry.id, entry]));
  const waitingOn = new Map();
  for (const [id, entry] of byId) {
    const after = Array.isArray(entry.manifest?.after) ? entry.manifest.after : [];
    const needs = normalizeDependencies(entry.manifest).list
      .filter(dep => dep.kind === (entry.kind || 'service') || !entry.kind)
      .map(dep => dep.id);
    waitingOn.set(id, new Set([...after, ...needs].filter(dep => typeof dep === 'string' && VALID_ID.test(dep) && dep !== id && byId.has(dep))));
  }
  const ordered = [];
  while (waitingOn.size) {
    let ready = [...waitingOn].find(([, deps]) => deps.size === 0)?.[0];
    if (!ready) {
      const stuck = [...waitingOn.keys()];
      warn(`[extensions] circular "after" ordering between ${stuck.join(', ')}; starting '${stuck[0]}' first`);
      ready = stuck[0];
    }
    ordered.push(byId.get(ready));
    waitingOn.delete(ready);
    for (const deps of waitingOn.values()) deps.delete(ready);
  }
  return ordered;
}

function createExtensionHost(dependencies) {
  const ipcChannels = new Set();
  // What each extension registered, so a failed one can be withdrawn:
  // ref → { channels, revoked }.
  const registrations = new Map();
  const registrationsOf = (kind, id) => {
    const ref = `${kind}:${id}`;
    if (!registrations.has(ref)) registrations.set(ref, { channels: new Set(), revoked: false });
    return registrations.get(ref);
  };

  // main.cjs files running in a process of their own ("backend": "process";
  // extension-process.cjs): ref → { stop(), tell(name) }.
  const processes = new Map();

  // The extension frames that called a main.cjs (R17): every call comes
  // through the Atmos page, so event.sender is the page, which outlives
  // them. "senderId frameId" -> { sender, emitter, destroyed, view }.
  const callerFrames = new Map();
  const watchedSenders = new WeakSet();

  /** What a handler sees as event.callerFrame: { id, isDestroyed(), on/once/removeListener('destroyed', fn) }. */
  function callerFrame(sender, id) {
    const key = `${sender.id} ${id}`;
    const known = callerFrames.get(key);
    if (known) return known.view;
    const entry = { sender, emitter: new EventEmitter(), destroyed: false };
    entry.emitter.setMaxListeners(0); // one per subscription it holds, say
    // A frame already gone still says so to a listener added late.
    const listen = method => (name, fn) => {
      if (!entry.destroyed) entry.emitter[method](name, fn);
      else if (name === 'destroyed' && typeof fn === 'function') queueMicrotask(fn);
      return entry.view;
    };
    entry.view = Object.freeze({
      id,
      isDestroyed: () => entry.destroyed,
      on: listen('on'),
      once: listen('once'),
      removeListener(name, fn) { entry.emitter.removeListener(name, fn); return entry.view; },
      off(name, fn) { entry.emitter.removeListener(name, fn); return entry.view; },
    });
    callerFrames.set(key, entry);
    if (!watchedSenders.has(sender)) {
      watchedSenders.add(sender);
      // The page going, or loading again, takes its frames with it.
      const closeAll = () => { for (const [other, known] of callerFrames) if (known.sender === sender) closeFrame(other, known); };
      sender.once?.('destroyed', closeAll);
      sender.on?.('did-navigate', closeAll);
    }
    return entry.view;
  }

  function closeFrame(key, entry) {
    callerFrames.delete(key);
    entry.destroyed = true;
    for (const fn of entry.emitter.listeners('destroyed')) {
      try { fn(); } catch (error) { console.error('[extensions] a frame\'s "destroyed" listener failed:', error); }
    }
    entry.emitter.removeAllListeners();
  }

  /** The Atmos page says one of its extension frames went. */
  function frameClosed(sender, id) {
    const key = `${sender?.id} ${id}`;
    const entry = callerFrames.get(key);
    if (entry) closeFrame(key, entry);
  }

  function scopedChannel(kind, id, name) {
    if (!['plugin', 'service'].includes(kind) || !VALID_ID.test(id) || !/^[a-z0-9][a-z0-9:-]*$/.test(name)) {
      throw new Error('Invalid plugin IPC channel');
    }
    return `atmos-extension:${kind}:${id}:${name}`;
  }

  /**
   * The context handed to a main.cjs. It only carries what the extension's
   * `permissions` declare: the listed Electron objects (never ipcMain or
   * protocol) and IPC when "ipc" is true.
   * Anything else throws, so undeclared use fails loudly.
   */
  function context(kind, id, root, manifest = null) {
    const permissions = normalizePermissions(manifest?.permissions);
    const label = `${kind} '${id}'`;
    const deny = what => { throw new Error(`[extensions] ${label} is not permitted to ${what}; declare it in plugin.json "permissions"`); };
    const own = registrationsOf(kind, id);
    // After a failed or timed-out activate(), late registrations are refused.
    const live = () => { if (own.revoked) throw new Error(`[extensions] ${label} failed to start; it can't register anything now`); };
    const granted = Object.fromEntries(CONTEXT_ELECTRON
      .filter(name => permissions.electron.includes(name) && dependencies[name] !== undefined)
      .map(name => [name, dependencies[name]]));
    return {
      ...granted,
      kind,
      id,
      root,
      permissions,
      handle(name, handler) {
        live();
        if (!permissions.ipc) deny('register IPC handlers ("ipc": true)');
        if (typeof handler !== 'function') throw new Error('Plugin IPC handler must be a function');
        const channel = scopedChannel(kind, id, name);
        if (ipcChannels.has(channel)) throw new Error(`Plugin IPC handler already registered: ${name}`);
        // Every call arrives with the extension making it ("plugin:<id>",
        // stamped by Core's frame bridge, or null for the Atmos page
        // itself) and its frame ({ caller, frame }) ahead of its arguments.
        // Another extension gets through only if this one shares the
        // handler with it ("exports.ipc"). The handler's event says which
        // frame called (callerFrame, null for the page): event.sender is
        // the page, whichever frame it was.
        dependencies.ipcMain.handle(channel, (event, stamp, ...args) => {
          const caller = stamp && typeof stamp === 'object' ? stamp.caller : stamp;
          const refusal = dependencies.authorizeInvoke
            ? dependencies.authorizeInvoke(event, caller ?? null, { kind, id, name })
            : null;
          if (refusal) throw new Error(refusal);
          if (event && typeof event === 'object') {
            const frame = stamp && typeof stamp === 'object' && typeof stamp.frame === 'string' && event.sender ? stamp.frame : null;
            event.callerFrame = frame ? callerFrame(event.sender, frame) : null;
          }
          return handler(event, ...args);
        });
        ipcChannels.add(channel);
        own.channels.add(channel);
        return channel;
      },
      send(webContents, name, ...args) {
        if (!permissions.ipc) deny('send IPC events ("ipc": true)');
        if (!webContents || typeof webContents.send !== 'function') throw new Error('Plugin IPC target is unavailable');
        webContents.send(scopedChannel(kind, id, name), ...args);
      },
      // Main-process capabilities went with SDK 1.0 (nothing used one).
      // Packages made before it still call provide() for what they
      // declare, so it stays, and does nothing.
      provide(name) {
        if (!permissions.provides.includes(name)) deny(`provide capability '${name}' ("provides")`);
        live();
      },
    };
  }

  function _foldersIn(root) {
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => ({ id: entry.name, path: path.join(root, entry.name) }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Activate every folder in `root` (kept for tests and simple setups). */
  async function activateRoot(kind, root, options = {}) {
    return activateEntries(kind, _foldersIn(root), options);
  }

  /** Withdraw what a failed extension registered, and refuse anything later. */
  function withdraw(kind, id) {
    const own = registrationsOf(kind, id);
    own.revoked = true;
    for (const channel of own.channels) {
      try { dependencies.ipcMain?.removeHandler?.(channel); } catch { /* already gone */ }
      ipcChannels.delete(channel);
    }
    own.channels.clear();
    processes.get(`${kind}:${id}`)?.stop();
    processes.delete(`${kind}:${id}`);
  }

  const RESTARTS = 3, RESTARTS_MS = 10 * 60_000, RESTART_MS = 1000;
  const ends = new Map(); // ref → when its process ended, lately
  let stopping = false;   // Atmos is quitting

  /**
   * A main.cjs in a process of its own ("backend": "process"): forked, its
   * activate() awaited there. If the process ends later, what it registered
   * is withdrawn (calls to it then fail at once, saying so) and it's started
   * again (RESTARTS times in RESTARTS_MS at most: one that keeps ending is
   * left, and `onStopped(kind, id, code)` told).
   */
  async function activateInProcess(kind, id, extensionRoot, manifest, entryPath, onStopped) {
    const own = context(kind, id, extensionRoot, manifest);
    const refusal = processRefusal(own.permissions);
    if (refusal) throw new Error(`can't run in a process of its own: ${refusal}`);
    if (typeof dependencies.forkBackend !== 'function') throw new Error('this Atmos can\'t start a process for it');
    const ref = `${kind}:${id}`;
    const control = startProcessBackend({
      fork: () => dependencies.forkBackend({ kind, id }),
      context: own,
      entryPath,
      electron: { app: dependencies.app, safeStorage: dependencies.safeStorage, dialog: dependencies.dialog, shell: dependencies.shell, webContents: dependencies.webContents },
      onStopped: code => {
        console.error(`[extensions] ${kind} '${id}' stopped: its process ended (code ${code})`);
        processes.delete(ref);
        withdraw(kind, id);
        const gone = () => { try { onStopped(kind, id, code); } catch (error) { console.error('[extensions] onStopped:', error); } };
        const recent = (ends.get(ref) || []).filter(at => Date.now() - at < RESTARTS_MS);
        ends.set(ref, [...recent, Date.now()]);
        if (stopping || recent.length >= RESTARTS) { gone(); return; }
        setTimeout(() => {
          if (stopping) return;
          registrations.delete(ref); // a clean slate: what the ended one registered was withdrawn
          withTimeout(activateInProcess(kind, id, extensionRoot, manifest, entryPath, onStopped), ACTIVATION_TIMEOUT_MS)
            .then(() => console.log(`[extensions] ${kind} '${id}' started again in a process of its own`), error => {
              console.error(`[extensions] ${kind} '${id}' didn't start again:`, error?.message || error);
              withdraw(kind, id);
              gone();
            });
        }, dependencies.restartMs ?? RESTART_MS);
      },
    });
    // Known before it has started: one that fails or runs out of time is ended with what it registered (withdraw).
    processes.set(ref, control);
    await control.ready;
  }

  /** Atmos is quitting: told to each process ('before-quit'), then ended (stopProcesses). */
  function tellProcesses(name) { for (const control of processes.values()) control.tell(name); }
  function stopProcesses() { stopping = true; for (const control of processes.values()) control.stop(); processes.clear(); }

  /** activate(), or a rejection once `timeoutMs` passes without it settling. */
  function withTimeout(promise, timeoutMs) {
    if (!(timeoutMs > 0) || !Number.isFinite(timeoutMs)) return promise;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(`didn't finish starting within ${Math.round(timeoutMs / 1000)} s`);
        error.code = 'ATMOS_ACTIVATION_TIMEOUT';
        reject(error);
      }, timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  /**
   * Activate the main.cjs of each `{ id, path }` entry, in dependency and
   * "after" order. Each activate() has `timeoutMs` (10 s) to finish; one
   * that throws or runs out of time is failed: what it registered is
   * withdrawn, `onFailed(kind, id, error)` is told, and startup carries on.
   * `skip(kind, id)` is asked just before each one (so the caller can skip
   * whatever depends on something that just failed) and returns a reason,
   * or nothing to go ahead.
   *
   * Resolves to [{ kind, id, result: 'activated'|'failed'|'timed-out'|'skipped', error? }].
   */
  async function activateEntries(kind, entries, {
    exclude = new Set(), timeoutMs = ACTIVATION_TIMEOUT_MS, skip = () => null, onFailed = () => {}, onStopped = () => {},
  } = {}) {
    const candidates = [];
    for (const { id, path: extensionRoot } of entries) {
      if (exclude.has(id)) continue;
      const entryPath = path.join(extensionRoot, 'main.cjs');
      if (!fs.existsSync(entryPath)) continue;
      const compatibility = readCompatibleManifest(extensionRoot, { appVersion: dependencies.appVersion });
      if (!compatibility.compatible) {
        console.warn(`[extensions] ${kind} '${id}' skipped: ${compatibility.reason}`);
        continue;
      }
      candidates.push({ id, kind, manifest: compatibility.manifest, extensionRoot, entryPath });
    }

    const results = [];
    for (const { id, manifest, extensionRoot, entryPath } of orderExtensions(candidates)) {
      const reason = skip(kind, id);
      if (reason) {
        console.warn(`[extensions] not starting ${kind} '${id}': ${reason}`);
        results.push({ kind, id, result: 'skipped', error: String(reason) });
        continue;
      }
      const started = Date.now();
      try {
        if (wantsProcess(manifest)) {
          await withTimeout(activateInProcess(kind, id, extensionRoot, manifest, entryPath, onStopped), timeoutMs);
          console.log(`[extensions] activated ${kind} '${id}' in a process of its own in ${Date.now() - started}ms`);
          results.push({ kind, id, result: 'activated' });
          continue;
        }
        const entry = require(entryPath);
        const activate = typeof entry === 'function' ? entry : entry.activate;
        if (typeof activate !== 'function') {
          console.warn(`[extensions] ${kind} '${id}' has main.cjs without an activate function`);
          continue;
        }
        await withTimeout(Promise.resolve().then(() => activate(context(kind, id, extensionRoot, manifest))), timeoutMs);
        console.log(`[extensions] activated ${kind} '${id}' in ${Date.now() - started}ms`);
        results.push({ kind, id, result: 'activated' });
      } catch (error) {
        const timedOut = error?.code === 'ATMOS_ACTIVATION_TIMEOUT';
        console.error(`[extensions] failed to activate ${kind} '${id}':`, timedOut ? error.message : error);
        withdraw(kind, id);
        results.push({ kind, id, result: timedOut ? 'timed-out' : 'failed', error: error?.message || String(error) });
        try { onFailed(kind, id, error); } catch (callbackError) { console.error('[extensions] onFailed:', callbackError); }
      }
    }
    return results;
  }

  /** Service ids replaced by plugins; accepts a plugin root or `{ id, path }` entries. */
  function supersededServices(plugins, { exclude = new Set() } = {}) {
    const result = new Set();
    const entries = typeof plugins === 'string' ? _foldersIn(plugins) : plugins;
    for (const { id: pluginId, path: extensionRoot } of entries) {
      if (exclude.has(pluginId)) continue;
      const compatibility = readCompatibleManifest(extensionRoot, { appVersion: dependencies.appVersion });
      if (!compatibility.compatible) {
        console.warn(`[extensions] plugin '${pluginId}' cannot supersede services: ${compatibility.reason}`);
        continue;
      }
      for (const id of compatibility.manifest?.supersedesServices || []) {
        if (VALID_ID.test(id)) result.add(id);
      }
    }
    return result;
  }

  return {
    activateRoot, activateEntries, scopedChannel, supersededServices, frameClosed,
    tellProcesses, stopProcesses,
  };
}

module.exports = { createExtensionHost, orderExtensions, checkCompatibility, CORE_API_VERSION, ACTIVATION_TIMEOUT_MS };
