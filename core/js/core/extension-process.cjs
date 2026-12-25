'use strict';
/**
 * An extension's main.cjs in a process of its own ("backend": "process" in
 * its extension.json), instead of inside Atmos's main process: what it does
 * on its thread (a long synchronous read, a loop that never ends, a crash)
 * stops there, and the desktop carries on.
 *
 * Two halves over one message channel:
 *   startProcessBackend   here, in the main process: forks the child, hands
 *                         it its context, registers the handlers it asks for
 *                         through the ordinary context (extension-host.cjs:
 *                         the same channels, the same authorisation), and
 *                         answers what only the main process can do.
 *   extension-process-child.cjs   the child: loads main.cjs and gives its
 *                         activate() a context of the same shape.
 *
 * What the context has there, and how it differs:
 *   kind, id, root, permissions, handle, send, provide    as in the main process
 *   event.sender        { id, isDestroyed() }: which page asked, never the page itself
 *   event.callerFrame   { id, isDestroyed(), on/once/off('destroyed') }, or null
 *   event.senderFrame   { url }: the calling page's address (from the main process), or null
 *   app                 getPath(name), getVersion(), on('before-quit', fn) (told, can't stop it)
 *   safeStorage         isEncryptionAvailable(), getSelectedStorageBackend() (Linux; 'basic_text' encrypts nothing); encryptString and decryptString
 *                       return promises (the main process does them)
 *   dialog              showOpenDialog, showSaveDialog, showMessageBox (promises)
 *   shell               showItemInFolder, openExternal (promises)
 * Each only as the manifest's "permissions.electron" lists it, as before.
 * Not there: BrowserWindow (it hands over objects that can't leave the
 * main process); a main.cjs that needs it stays in the main process.
 *
 * Messages are plain data (structured clone): { t, ... }.
 *   main → child   init, call, gone, answer, event
 *   child → main   handle, ready, failed, result, send, ask
 */

const PATH_NAMES = ['userData', 'home', 'temp', 'appData', 'downloads', 'documents', 'music', 'pictures', 'videos', 'desktop', 'logs'];
// What a child may ask the main process to do, by the Electron object its manifest must list.
const ASKS = {
  'safeStorage.encryptString': 'safeStorage',
  'safeStorage.decryptString': 'safeStorage',
  'dialog.showOpenDialog': 'dialog',
  'dialog.showSaveDialog': 'dialog',
  'dialog.showMessageBox': 'dialog',
  'shell.showItemInFolder': 'shell',
  'shell.openExternal': 'shell',
};
// Electron objects a process backend may be granted (permissions.electron).
const PROCESS_ELECTRON = ['app', 'safeStorage', 'dialog', 'shell'];

/** Whether a manifest asks for a process of its own. */
const wantsProcess = manifest => manifest?.backend === 'process';

/** Why a manifest can't run in a process of its own, or null. */
function processRefusal(permissions) {
  const unknown = permissions.electron.filter(name => !PROCESS_ELECTRON.includes(name));
  if (unknown.length) return `it asks for ${unknown.join(', ')}, which can't leave the main process`;
  return null;
}

const errorText = error => (error && typeof error.message === 'string' ? error.message : String(error));

/**
 * Start `entryPath` in a process of its own. `ready` resolves once its
 * activate() has finished (rejects if it throws, or the process ends first);
 * stop() ends it at any time, started or not.
 *
 * @param {object} options
 * @param {() => { post(message): void, onMessage(fn): void, onExit(fn): void, kill(): void }} options.fork
 * @param {object} options.context   the extension's ordinary context (extension-host.cjs context())
 * @param {string} options.entryPath its main.cjs
 * @param {object} options.electron  { app, safeStorage, dialog, shell, webContents }: the main process's own
 * @param {(code: number) => void} [options.onStopped]  the process ended after it had started
 * @returns {{ ready: Promise<void>, stop(): void, tell(name: string): void }}
 */
function startProcessBackend({ fork, context, entryPath, electron, onStopped = () => {}, warn = (...args) => console.warn(...args) }) {
  const { kind, id, root, permissions } = context;
  const label = `${kind} '${id}'`;
  const granted = name => permissions.electron.includes(name);
  const child = fork();
  const calls = new Map();   // n → { resolve, reject }
  const watched = new Set(); // "sender" and "sender frame" keys whose end the child is told
  let next = 0;
  let started = false;
  let ended = false;
  let settle = null;
  const ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });

  const post = message => { if (!ended) { try { child.post(message); } catch (error) { warn(`[extensions] ${label}: its process didn't take a message:`, errorText(error)); } } };

  /** A call to one of its handlers, from a page or another extension, answered by the child. */
  function forward(name, event, args) {
    if (ended) return Promise.reject(new Error(`${label} isn't running`));
    const sender = event?.sender?.id ?? null;
    const frame = event?.callerFrame?.id ?? null;
    if (sender !== null && !watched.has(`${sender}`)) {
      watched.add(`${sender}`);
      event.sender.once?.('destroyed', () => { watched.delete(`${sender}`); post({ t: 'gone', sender }); });
    }
    if (frame !== null && !watched.has(`${sender} ${frame}`)) {
      watched.add(`${sender} ${frame}`);
      event.callerFrame.once('destroyed', () => { watched.delete(`${sender} ${frame}`); post({ t: 'gone', sender, frame }); });
    }
    // The calling page's address, as Electron knows it here (a child can't learn or forge it otherwise):
    // what an extension checks to tell Atmos's own pages from a web page (event.senderFrame.url).
    let url = null;
    try { url = String(event?.senderFrame?.url || event?.sender?.getURL?.() || '') || null; } catch { url = null; }
    const n = ++next;
    return new Promise((resolve, reject) => {
      calls.set(n, { resolve, reject });
      post({ t: 'call', n, name, args, sender, frame, url });
    });
  }

  /** What only the main process can do, asked by the child (ASKS). */
  async function answer(what, args) {
    const owner = ASKS[what];
    if (!owner) throw new Error(`unknown request '${what}'`);
    if (!granted(owner)) throw new Error(`[extensions] ${label} is not permitted to use ${owner}; declare it in extension.json "permissions.electron"`);
    switch (what) {
      case 'safeStorage.encryptString': return new Uint8Array(electron.safeStorage.encryptString(String(args[0])));
      case 'safeStorage.decryptString': return electron.safeStorage.decryptString(Buffer.from(args[0]));
      case 'dialog.showOpenDialog': return electron.dialog.showOpenDialog(args[0] || {});
      case 'dialog.showSaveDialog': return electron.dialog.showSaveDialog(args[0] || {});
      case 'dialog.showMessageBox': return electron.dialog.showMessageBox(args[0] || {});
      case 'shell.showItemInFolder': electron.shell.showItemInFolder(String(args[0])); return true;
      case 'shell.openExternal': await electron.shell.openExternal(String(args[0])); return true;
      default: throw new Error(`unknown request '${what}'`);
    }
  }

  child.onMessage(message => {
    if (!message || typeof message !== 'object') return;
    switch (message.t) {
      case 'handle':
        // Registered through the ordinary context: the same channel, the same checks of who may call.
        try { context.handle(String(message.name), (event, ...args) => forward(String(message.name), event, args)); }
        catch (error) { post({ t: 'refused', name: message.name, error: errorText(error) }); }
        break;
      case 'ready':
        started = true;
        settle.resolve();
        break;
      case 'failed':
        settle.reject(new Error(String(message.error || 'its activate() failed')));
        break;
      case 'result': {
        const call = calls.get(message.n);
        if (!call) break;
        calls.delete(message.n);
        if (message.ok) call.resolve(message.value); else call.reject(new Error(String(message.error)));
        break;
      }
      case 'send': {
        const target = electron.webContents?.fromId?.(Number(message.sender));
        if (target && !target.isDestroyed?.()) {
          try { context.send(target, String(message.name), ...(Array.isArray(message.args) ? message.args : [])); }
          catch (error) { warn(`[extensions] ${label}: an event wasn't sent:`, errorText(error)); }
        }
        break;
      }
      case 'ask':
        answer(String(message.what), Array.isArray(message.args) ? message.args : [])
          .then(value => post({ t: 'answer', n: message.n, ok: true, value }), error => post({ t: 'answer', n: message.n, ok: false, error: errorText(error) }));
        break;
      default:
    }
  });

  child.onExit(code => {
    if (ended) return;
    ended = true;
    for (const call of calls.values()) call.reject(new Error(`${label} stopped before it answered`));
    calls.clear();
    if (started) onStopped(code);
    else settle.reject(new Error(`its process ended before it started (code ${code})`));
  });

  const control = {
    ready,
    /** End it (Atmos is quitting, or it failed or took too long to start). */
    stop() {
      if (ended) return;
      ended = true;
      for (const call of calls.values()) call.reject(new Error(`${label} was stopped`));
      calls.clear();
      settle.reject(new Error('it was stopped before it started'));
      try { child.kill(); } catch { /* already gone */ }
    },
    /** Tell it something happened in Atmos ('before-quit'). */
    tell(name) { post({ t: 'event', name: String(name) }); },
  };

  const paths = {};
  if (granted('app')) {
    for (const name of PATH_NAMES) { try { paths[name] = electron.app.getPath(name); } catch { /* no such folder here */ } }
  }
  post({
    t: 'init', entryPath, kind, id, root, permissions,
    app: granted('app') ? { paths, version: electron.app.getVersion() } : null,
    safeStorage: granted('safeStorage') ? { available: !!electron.safeStorage?.isEncryptionAvailable?.(), backend: electron.safeStorage?.getSelectedStorageBackend?.() ?? null } : null,
    dialog: granted('dialog'), shell: granted('shell'),
  });

  // A failed start leaves no process behind.
  ready.catch(() => control.stop());
  return control;
}

module.exports = { startProcessBackend, wantsProcess, processRefusal, PROCESS_ELECTRON, ASKS, PATH_NAMES };
