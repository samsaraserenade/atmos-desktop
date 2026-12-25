'use strict';
/**
 * The other half of extension-process.cjs: this file is what the process of
 * an extension's own runs. It waits for `init`, loads the extension's
 * main.cjs and calls its activate() with a context of the same shape the
 * main process gives (see extension-process.cjs for what differs).
 *
 * runChild(port) is the whole of it, with the channel passed in, so the
 * tests run both halves in one process.
 */

const { EventEmitter } = require('events');

const errorText = error => (error && typeof error.message === 'string' ? error.message : String(error));

/**
 * @param {{ post(message): void, onMessage(fn): void }} port
 * @param {{ load?: (file: string) => any }} [options]  how main.cjs is loaded (the tests' own)
 */
function runChild(port, { load = file => require(file) } = {}) {
  const handlers = new Map();   // name → handler
  const asks = new Map();       // n → { resolve, reject }
  const senders = new Map();    // id → { id, isDestroyed() } and whether it went
  const frames = new Map();     // "sender frame" → { view, emitter, destroyed }
  const appEvents = new EventEmitter();
  let next = 0;

  const ask = (what, ...args) => new Promise((resolve, reject) => {
    const n = ++next;
    asks.set(n, { resolve, reject });
    port.post({ t: 'ask', n, what, args });
  });

  function senderOf(id) {
    if (id === null || id === undefined) return null;
    let known = senders.get(id);
    if (!known) {
      known = { destroyed: false };
      known.view = Object.freeze({ id, isDestroyed: () => known.destroyed });
      senders.set(id, known);
    }
    return known.view;
  }

  function frameOf(sender, id) {
    if (id === null || id === undefined) return null;
    const key = `${sender} ${id}`;
    let known = frames.get(key);
    if (!known) {
      known = { destroyed: false, emitter: new EventEmitter() };
      known.emitter.setMaxListeners(0);
      // A frame already gone still says so to a listener added late (as in the main process).
      const listen = method => (name, fn) => {
        if (!known.destroyed) known.emitter[method](name, fn);
        else if (name === 'destroyed' && typeof fn === 'function') queueMicrotask(fn);
        return known.view;
      };
      known.view = Object.freeze({
        id,
        isDestroyed: () => known.destroyed,
        on: listen('on'),
        once: listen('once'),
        removeListener(name, fn) { known.emitter.removeListener(name, fn); return known.view; },
        off(name, fn) { known.emitter.removeListener(name, fn); return known.view; },
      });
      frames.set(key, known);
    }
    return known.view;
  }

  function endFrame(key) {
    const known = frames.get(key);
    if (!known || known.destroyed) return;
    known.destroyed = true;
    for (const fn of known.emitter.listeners('destroyed')) {
      try { fn(); } catch (error) { console.error('[extension] a frame\'s "destroyed" listener failed:', error); }
    }
    known.emitter.removeAllListeners();
    frames.delete(key);
  }

  function contextFrom(init) {
    const { kind, id, root, permissions } = init;
    const label = `${kind} '${id}'`;
    const deny = what => { throw new Error(`[extensions] ${label} is not permitted to ${what}; declare it in extension.json "permissions"`); };
    const context = {
      kind, id, root, permissions,
      handle(name, handler) {
        if (!permissions.ipc) deny('register IPC handlers ("ipc": true)');
        if (typeof handler !== 'function') throw new Error('Extension IPC handler must be a function');
        if (handlers.has(name)) throw new Error(`Extension IPC handler already registered: ${name}`);
        handlers.set(name, handler);
        port.post({ t: 'handle', name });
      },
      send(target, name, ...args) {
        if (!permissions.ipc) deny('send IPC events ("ipc": true)');
        const sender = target && typeof target === 'object' ? target.id : target;
        if (!Number.isInteger(sender)) throw new Error('Extension IPC target is unavailable');
        port.post({ t: 'send', sender, name, args });
      },
      provide(name) {
        if (!permissions.provides.includes(name)) deny(`provide capability '${name}' ("provides")`);
      },
    };
    if (init.app) {
      context.app = Object.freeze({
        getPath(name) {
          if (typeof init.app.paths[name] !== 'string') throw new Error(`Failed to get '${name}' path`);
          return init.app.paths[name];
        },
        getVersion: () => init.app.version,
        // Told as Atmos quits ('before-quit', 'will-quit'): it can't hold the quit back from here.
        on(name, fn) { appEvents.on(name, fn); return context.app; },
        once(name, fn) { appEvents.once(name, fn); return context.app; },
        off(name, fn) { appEvents.removeListener(name, fn); return context.app; },
        removeListener(name, fn) { appEvents.removeListener(name, fn); return context.app; },
      });
    }
    if (init.safeStorage) {
      context.safeStorage = Object.freeze({
        isEncryptionAvailable: () => init.safeStorage.available,
        getSelectedStorageBackend: () => init.safeStorage.backend ?? 'unknown',
        encryptString: text => ask('safeStorage.encryptString', String(text)).then(bytes => Buffer.from(bytes)),
        decryptString: sealed => ask('safeStorage.decryptString', new Uint8Array(sealed)),
      });
    }
    if (init.dialog) {
      context.dialog = Object.freeze({
        showOpenDialog: options => ask('dialog.showOpenDialog', options),
        showSaveDialog: options => ask('dialog.showSaveDialog', options),
        showMessageBox: options => ask('dialog.showMessageBox', options),
      });
    }
    if (init.shell) {
      context.shell = Object.freeze({
        showItemInFolder: file => ask('shell.showItemInFolder', file),
        openExternal: url => ask('shell.openExternal', url),
      });
    }
    return context;
  }

  async function start(init) {
    try {
      const entry = load(init.entryPath);
      const activate = typeof entry === 'function' ? entry : entry?.activate;
      if (typeof activate !== 'function') throw new Error('main.cjs has no activate function');
      await activate(contextFrom(init));
      port.post({ t: 'ready' });
    } catch (error) {
      port.post({ t: 'failed', error: errorText(error) });
    }
  }

  async function call(message) {
    const handler = handlers.get(message.name);
    try {
      if (!handler) throw new Error(`No handler registered for '${message.name}'`);
      const event = {
        sender: senderOf(message.sender), callerFrame: frameOf(message.sender, message.frame),
        senderFrame: typeof message.url === 'string' && message.url ? Object.freeze({ url: message.url.slice(0, 2048) }) : null,
      };
      const value = await handler(event, ...(Array.isArray(message.args) ? message.args : []));
      port.post({ t: 'result', n: message.n, ok: true, value });
    } catch (error) {
      port.post({ t: 'result', n: message.n, ok: false, error: errorText(error) });
    }
  }

  port.onMessage(message => {
    if (!message || typeof message !== 'object') return;
    switch (message.t) {
      case 'init': void start(message); break;
      case 'call': void call(message); break;
      case 'gone':
        if (message.frame !== null && message.frame !== undefined) { endFrame(`${message.sender} ${message.frame}`); break; }
        // The page went: its frames with it.
        for (const key of [...frames.keys()]) if (key.startsWith(`${message.sender} `)) endFrame(key);
        if (senders.has(message.sender)) { senders.get(message.sender).destroyed = true; senders.delete(message.sender); }
        break;
      case 'answer': {
        const waiting = asks.get(message.n);
        if (!waiting) break;
        asks.delete(message.n);
        if (message.ok) waiting.resolve(message.value); else waiting.reject(new Error(String(message.error)));
        break;
      }
      case 'refused':
        console.error(`[extension] handler '${message.name}' wasn't registered: ${message.error}`);
        break;
      case 'event':
        try { appEvents.emit(String(message.name)); } catch (error) { console.error(`[extension] a '${message.name}' listener failed:`, error); }
        break;
      default:
    }
  });
}

// Run as the process itself (Electron's utilityProcess): its parent's port.
if (process.parentPort) {
  runChild({
    post: message => process.parentPort.postMessage(message),
    onMessage: fn => process.parentPort.on('message', event => fn(event.data)),
  });
}

module.exports = { runChild };
