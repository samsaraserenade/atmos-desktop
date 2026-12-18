/**
 * A stand-in for the Atmos SDK, for testing an extension's code in Node
 * without Atmos. It has the SDK's shape (the same calls, the same
 * refusals for undeclared hosts and targets), keeps everything in memory,
 * and lets the test see and steer what happens through `atmos.fake`.
 *
 *   // tests/stars.test.js — run with:
 *   //   node --import ./.atmos-sdk/testing/register.mjs --test tests/
 *   import { test } from 'node:test';
 *   import assert from 'node:assert/strict';
 *   import { installFakeAtmos } from '../.atmos-sdk/testing/fake-atmos.mjs';
 *
 *   test('shows the count', async () => {
 *     const atmos = installFakeAtmos({
 *       permissions: { network: ['api.github.com'] },
 *       fetch: { 'https://api.github.com/repos/o/r': { json: { stargazers_count: 42 } } },
 *     });
 *     const { loadStars } = await import('../src/stars.js'); // imports 'atmos-sdk'
 *     assert.equal(await loadStars(), 42);
 *     assert.equal(atmos.fake.requests.length, 1);
 *   });
 *
 * installFakeAtmos() makes the fake what `import atmos from 'atmos-sdk'`
 * gives (through register.mjs); createFakeAtmos() only makes one.
 *
 * MIT licence, like the SDK.
 */

import { channelMessage } from '../midi-filter.mjs';

const clone = value => (value === undefined ? undefined : structuredClone(value));

class AtmosPermissionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AtmosPermissionError';
  }
}

function hostAllowed(host, network) {
  const name = String(host || '').toLowerCase().replace(/\.$/, '');
  return !!name && (network || []).some(entry => entry === '*' || entry === name || (entry.startsWith('*.') && name.endsWith(entry.slice(1))));
}

/** A route's answer as a Response: a Response, or { status, headers, json | text | body }. */
function toResponse(answer) {
  if (answer instanceof Response) return answer;
  const { status = 200, statusText = '', headers = {}, json, text, body } = answer || {};
  if (json !== undefined) return new Response(JSON.stringify(json), { status, statusText, headers: { 'content-type': 'application/json', ...headers } });
  return new Response(text ?? body ?? null, { status, statusText, headers });
}

/**
 * @param {object} [options]
 * @param {{ id?: string, kind?: string, access?: string, version?: string }} [options.extension]
 * @param {{ type?: string, id?: string, presentation?: string|null }} [options.surface]
 * @param {object} [options.permissions]    as in extension.json: network, invokes, browser (and web: full access)
 * @param {object} [options.state]          the saved state to start from
 * @param {object|Function} [options.fetch] URL → answer, or (request) => answer
 * @param {object|null} [options.location]  { lat, lon, label, mode } or null
 * @param {object|null} [options.wallpaper] { thumbnail } to start from (a data URL thumbnail, say); a `mode` or
 *                                          `opacity` given is taken and ignored, as Atmos does since SDK 1.7
 * @param {object} [options.appearance]
 * @param {Array<{ name: string }>} [options.commands]  as in extension.json "contributes.commands" (SDK 1.3)
 * @param {Array<object>} [options.shortcuts]  what atmos.shortcuts.list() gives (SDK 1.8): [{ group, title, rows }]; none by default
 * @param {Array<object>} [options.inputs]    as in extension.json "contributes.inputs" (SDK 1.13): each starts at its value
 * @param {Array<object>} [options.outputs]   as in extension.json "contributes.outputs" (SDK 1.13)
 * @param {object} [options.files]           SDK 1.20: the files on the fake computer, by absolute path: text or bytes.
 *                                          atmos.folders reaches those inside folders picked (fake.click({ folder })) or
 *                                          given at the start (options.givenFolders, a list of paths)
 * @param {string[]} [options.givenFolders]
 * @param {Function} [options.ai]            SDK 1.21: the fake local model, (messages, { think }) => its answer (text, or
 *                                          a list of pieces, streamed to onToken in turn); none: atmos.ai.chat refuses
 * @param {Function} [options.aiSearch]      SDK 1.21: query => the web's results as text (atmos.ai.search)
 * @param {Function} [options.aiRead]        SDK 1.21: url => a page's text (atmos.ai.read)
 */
export function createFakeAtmos(options = {}) {
  // standIn: as Atmos says it (false unless a developer folder stands in for the plugin, 21 Oct).
  const extension = Object.freeze({ id: 'example', kind: 'plugin', access: 'sandboxed', version: '0.0.0', standIn: false, ...options.extension });
  const self = `${extension.kind}:${extension.id}`;
  const permissions = { network: [], invokes: [], browser: [], ...options.permissions };
  const declared = target => target === self || (permissions.invokes || []).includes(target);
  const refuse = message => Promise.reject(new AtmosPermissionError(message));
  const listeners = new Map(); // topic -> Set<fn>
  const on = (topic, fn) => {
    if (typeof fn !== 'function') throw new TypeError('atmos: listener must be a function');
    if (!listeners.has(topic)) listeners.set(topic, new Set());
    listeners.get(topic).add(fn);
    return () => listeners.get(topic)?.delete(fn);
  };
  const deliver = (topic, payload) => { for (const fn of [...(listeners.get(topic) || [])]) fn(clone(payload)); };

  let saved = clone(options.state) || {};
  // Its inputs and outputs (SDK 1.13): each input at its own value until the test wires something in (fake.setInput).
  const inputDefs = new Map((options.inputs || []).map(def => [String(def.id), { ...def, type: def.type === 'color' ? 'colour' : def.type }]));
  const outputDefs = new Map((options.outputs || []).map(def => [String(def.id), { ...def, type: def.type === 'color' ? 'colour' : def.type }]));
  const inputsNow = Object.fromEntries([...inputDefs].map(([id, def]) => [id, def.type === 'glass' ? null : clone(def.value ?? null)]));
  const outputsNow = {};
  /** A value as Atmos takes it for `def` (a number within its range, a colour in lower case), or undefined. */
  const bindingValue = (def, value) => {
    if (value === null) return null;
    if (def.type === 'number') return typeof value === 'number' && Number.isFinite(value) ? Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, value)) : undefined;
    if (def.type === 'colour') return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
    if (def.type === 'toggle') return typeof value === 'boolean' ? value : undefined;
    if (def.type === 'choice') return (def.options || []).some(option => option.value === value) ? value : undefined;
    if (def.type === 'glass') return value && Number.isFinite(value.opacity) ? { opacity: Math.max(0, Math.min(100, Math.round(value.opacity))), blur: Number.isFinite(value.blur) ? Math.max(0, Math.min(60, value.blur)) : 30 } : undefined;
    return undefined;
  };
  let location = options.location === undefined ? null : clone(options.location);
  // What a system service call needs declared, refused as Atmos refuses it.
  const needs = (target, what) => (declared(target) ? null
    : new AtmosPermissionError(`${self} is not permitted to ${what} ${target}; declare it in extension.json "permissions.invokes"`));
  // A subscription Atmos refuses doesn't throw: the SDK logs it.
  const follow = (topic, target, what, label, fn) => {
    const off = on(topic, fn);
    const refused = needs(target, what);
    if (refused) { off(); console.error(`[atmos-sdk] cannot follow ${label}:`, refused.message); }
    return off;
  };

  const isLocationService = () => extension.kind === 'service' && extension.id === 'location' && extension.access !== 'sandboxed';
  const notLocationService = () => new AtmosPermissionError("only Atmos's Location service sets the location");

  // The wallpaper as a frame sees it; `mine` is whether this extension set it.
  // Its mode and opacity are always 'wallpaper' and 100 (SDK 1.7: no
  // see-through window); 'transparent' is taken and changes nothing.
  const asSeen = next => ({ thumbnail: null, ...clone(next || {}), mode: 'wallpaper', opacity: 100 });
  let wallpaperNow = options.wallpaper === null ? null : asSeen(options.wallpaper);
  let wallpaperMine = false;
  let wallpaperBefore = null;
  const wallpaperSummary = () => (wallpaperNow ? { ...wallpaperNow, canRestore: wallpaperMine } : null);
  let exposed = {};
  const handlers = new Map(); // "target channel" -> fn
  const menuChoices = [];
  // rev/ commands (SDK 1.3): those declared, and the handlers registered for them.
  const declaredCommands = new Set((options.commands || []).map(command => String(command?.name || '').toLowerCase()).filter(Boolean));
  const commandHandlers = new Map(); // name -> { run, suggest }
  const cleanups = new Set();
  const timers = new Set();
  const controller = new AbortController();

  // Web pages (full access, SDK 1.2): refused as Atmos refuses them; for an
  // extension with full access declaring "web": true, recorded in fake.web.
  const webPages = new Map(); // tabId -> { url, title, private, zoom, muted, back: [], forward: [], blocked }
  const webRecord = { calls: [], surface: null, shown: null, options: { openLinks: false, askWhereToSave: true, blockAds: true }, adsAllowed: [] };
  const webAllowed = () => extension.access !== 'sandboxed' && permissions.web === true;
  const webRefusal = () => refuse(`${self} may not show web pages; that takes "web": true in its permissions, for extensions with full access`);
  const siteOfUrl = url => { try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed.origin : ''; } catch { return ''; } };
  const shieldOf = page => {
    const origin = siteOfUrl(page.url);
    if (!origin) return 'none';
    if (webRecord.options.blockAds === false) return 'disabled';
    return webRecord.adsAllowed.includes(origin) ? 'off' : 'on';
  };
  const webState = (tabId, page) => ({
    tabId, private: page.private, url: page.url, title: page.title, loading: false, canGoBack: page.back.length > 0,
    canGoForward: page.forward.length > 0, audible: false, muted: page.muted, zoom: page.zoom, secure: page.url.startsWith('https:'),
    blocked: page.blocked || 0, shield: shieldOf(page),
  });
  function fakeWeb() {
    const guard = (name, run) => (...args) => {
      if (!webAllowed()) return webRefusal();
      webRecord.calls.push({ name, args: clone(args) });
      return Promise.resolve().then(() => run(...args));
    };
    const page = tabId => { if (!webPages.has(tabId)) throw new Error(`no tab ${tabId}`); return webPages.get(tabId); };
    const go = (tabId, url, type = 'navigated') => {
      const current = page(tabId);
      current.url = url;
      current.title = url;
      current.blocked = 0;
      deliver('web', { type, tabId, url, title: current.title, inPage: false });
      deliver('web', { type: 'state', tabId, ...webState(tabId, current) });
    };
    return {
      open: guard('open', (tabId, { url = 'about:blank', private: isPrivate = false } = {}) => {
        if (webPages.has(tabId)) throw new Error(`tab ${tabId} is already open`);
        webPages.set(tabId, { url: 'about:blank', title: '', private: isPrivate === true, zoom: 1, muted: false, back: [], forward: [] });
        if (url !== 'about:blank') go(tabId, url);
        return webState(tabId, page(tabId));
      }),
      close: guard('close', async (tabId, { sleep = false } = {}) => {
        // Put to sleep, a page that objects to being left stays (Atmos asks it without a dialog).
        if (sleep === true) {
          const held = webPages.get(tabId)?.held;
          if (held) await held;
          if (webPages.get(tabId)?.unsaved) return false;
        }
        const had = webPages.delete(tabId);
        if (webRecord.shown === tabId) webRecord.shown = null;
        return had;
      }),
      show: guard('show', tabId => { if (tabId !== null) page(tabId); webRecord.shown = tabId ?? null; return true; }),
      list: guard('list', () => [...webPages].map(([tabId, value]) => webState(tabId, value))),
      navigate: guard('navigate', (tabId, url) => {
        const current = page(tabId);
        if (!/^https?:\/\//i.test(url) && url !== 'about:blank') throw new Error(`${url} isn't opened in Atmos Browser`);
        current.back.push(current.url);
        current.forward = [];
        go(tabId, url);
        return 'loading';
      }),
      back: guard('back', tabId => { const current = page(tabId); if (current.back.length) { current.forward.push(current.url); go(tabId, current.back.pop()); } }),
      forward: guard('forward', tabId => { const current = page(tabId); if (current.forward.length) { current.back.push(current.url); go(tabId, current.forward.pop()); } }),
      reload: guard('reload', tabId => { page(tabId); }),
      stop: guard('stop', tabId => { page(tabId); }),
      zoom: guard('zoom', (tabId, direction) => {
        const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
        const current = page(tabId);
        const at = steps.indexOf(current.zoom);
        current.zoom = direction === 'reset' ? 1 : steps[Math.max(0, Math.min(steps.length - 1, at + (direction === 'in' ? 1 : -1)))];
        return current.zoom;
      }),
      find: guard('find', (tabId, text) => { page(tabId); return text ? webRecord.calls.length : null; }),
      stopFind: guard('stopFind', tabId => { page(tabId); }),
      print: guard('print', tabId => { page(tabId); return true; }),
      mute: guard('mute', (tabId, muted) => { page(tabId).muted = muted === true; return muted === true; }),
      edit: guard('edit', tabId => { page(tabId); }),
      download: guard('download', tabId => { page(tabId); }),
      copyImage: guard('copyImage', tabId => { page(tabId); }),
      wallpaper: guard('wallpaper', tabId => { page(tabId); return true; }),
      focus: guard('focus', tabId => { page(tabId); }),
      media: guard('media', (tabId, action, value) => {
        page(tabId);
        if (!['toggle', 'next', 'previous', 'seek'].includes(action)) throw new TypeError('web.media(tabId, action): toggle, next, previous or seek');
        if (action === 'seek' && !(Number.isFinite(value) && value >= 0)) throw new TypeError("web.media(tabId, 'seek', seconds)");
      }),
      state: guard('state', tabId => webState(tabId, page(tabId))),
      shield: guard('shield', (tabId, on) => {
        const current = page(tabId);
        const origin = siteOfUrl(current.url);
        if (!origin) throw new Error('This isn’t a web page');
        webRecord.adsAllowed = webRecord.adsAllowed.filter(item => item !== origin);
        if (on === false) webRecord.adsAllowed.push(origin);
        deliver('web', { type: 'state', tabId, ...webState(tabId, current) });
        return shieldOf(current);
      }),
      blocked: guard('blocked', tabId => ({ count: page(tabId).blocked || 0, hosts: [] })),
      setSurface: guard('setSurface', rect => { webRecord.surface = clone(rect); }),
      onEvent(fn) {
        const off = on('web', fn);
        if (!webAllowed()) { off(); console.error('[atmos-sdk] cannot follow web pages:', `${self} may not show web pages`); }
        return off;
      },
      downloads: Object.fromEntries(['list', 'open', 'show', 'cancel', 'pause', 'resume', 'remove']
        .map(name => [name, guard(`downloads.${name}`, () => (name === 'list' ? [] : true))])),
      permissions: {
        respond: guard('permissions.respond', () => true),
        list: guard('permissions.list', () => []),
        set: guard('permissions.set', () => []),
      },
      external: { respond: guard('external.respond', () => true) },
      adblock: {
        status: guard('adblock.status', () => ({
          enabled: webRecord.options.blockAds !== false, state: 'ready', error: null, updatedAt: 0, rules: 0, total: 0, lists: [],
        })),
        update: guard('adblock.update', () => ({
          enabled: webRecord.options.blockAds !== false, state: 'ready', error: null, updatedAt: 0, rules: 0, total: 0, lists: [],
        })),
      },
      options: guard('options', () => ({ ...webRecord.options })),
      setOptions: guard('setOptions', patch => { Object.assign(webRecord.options, clone(patch)); return { ...webRecord.options }; }),
      clearData: guard('clearData', () => true),
    };
  }

  let lastClick = 0;        // fake.click(): atmos.files.save needs one just before (SDK 1.10)
  let usedAt = 0;           // fake.click(), or a choice from contextMenu.open: the clipboard is written only within 5 s (SDK 1.11)
  let commandRunAt = 0;     // fake.runCommand(): its text is copied within 5 s too, from any frame (SDK 1.11)
  let midiListening = false; // atmos.midi.onMessage called (SDK 1.10)
  let midiInputs = [];
  let saveAnswer;           // what the save dialog gives back (undefined: the name suggested)
  let folderAnswer;         // what the folder dialog gives back (SDK 1.20; undefined or null: Cancel)
  let openAnswer;           // what the open dialog gives back (SDK 1.20): a path in options.files, or null
  // The fake computer's files (SDK 1.20), by absolute path, as bytes; and the folders this extension was given.
  const disk = new Map(Object.entries(options.files || {}).map(([file, data]) => [file, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)]));
  const given = new Set(options.givenFolders || []);
  const foldersLevel = () => permissions.folders ?? null;
  const notAllowed = message => Object.assign(new Error(message), { name: 'NotAllowedError' });
  const insideGiven = file => {
    if (typeof file !== 'string' || !file.startsWith('/')) throw new TypeError('a path from atmos.folders');
    const root = [...given].find(folder => file === folder || file.startsWith(`${folder}/`));
    if (!root) throw notAllowed('that isn’t in a folder you were given');
    if (file.slice(root.length).split('/').some(part => part.startsWith('.'))) throw notAllowed('hidden files can’t be reached');
    return file;
  };
  const needFolders = (write = false) => {
    const level = foldersLevel();
    if (level !== 'read' && level !== 'write') throw new AtmosPermissionError(`${self} may not reach folders; declare it in extension.json "permissions" ("folders": "read" or "write")`);
    if (write && level !== 'write') throw new AtmosPermissionError(`${self} may only read its folders; changing files takes "folders": "write"`);
  };
  const folderOf = file => ({ path: file, name: file.split('/').filter(Boolean).pop() || file });
  const mayWriteClipboard = ({ image = false } = {}) => {
    // Just after you ran one of its commands: text, from any frame.
    if (Date.now() - commandRunAt < 5000) {
      if (image) throw Object.assign(new Error('a command copies text only'), { name: 'NotAllowedError' });
      return;
    }
    if (atmos.surface.type === 'boot') {
      throw Object.assign(new Error('a background frame can’t write the clipboard: copy from a panel, widget or settings page'), { name: 'NotAllowedError' });
    }
    if (!(Date.now() - usedAt < 5000)) {
      throw Object.assign(new Error(`the clipboard is written only after you click or type in ${extension.id}`), { name: 'NotAllowedError' });
    }
  };
  let windowsNow = null; // what an effect was last told of the windows (setWindows)
  const fake = {
    /** What its outputs were last given (atmos.bindings.set, SDK 1.13): { id: value }. */
    get outputs() { return clone(outputsNow); },
    /** Something wired into one of its inputs (or taken out: its own value again): its frames hear it. */
    setInput(id, value) {
      const def = inputDefs.get(id);
      if (!def) throw new Error(`no input '${id}' ("contributes.inputs")`);
      const clean = value === undefined ? (def.type === 'glass' ? null : clone(def.value ?? null)) : bindingValue(def, value);
      if (clean === undefined) throw new TypeError(`'${id}' takes a ${def.type}`);
      inputsNow[id] = clean;
      deliver('inputs', { inputs: inputsNow, changed: [id] });
    },
    /** The saved state now. */
    get state() { return clone(saved); },
    /** Web pages (full access): { pages, surface, shown, calls, options, adsAllowed }. */
    get web() { return { ...clone(webRecord), pages: Object.fromEntries([...webPages].map(([tabId, value]) => [tabId, webState(tabId, value)])) }; },
    /** What Atmos would tell the extension's frames about its pages (atmos.web.onEvent listeners hear it). */
    webEvent(event) { deliver('web', event); },
    /** Putting a tab's page to sleep takes until the returned function is called (its page unloading). */
    webHoldSleep(tabId) {
      const current = webPages.get(tabId);
      if (!current) throw new Error(`no tab ${tabId}`);
      let release;
      current.held = new Promise(resolve => { release = resolve; }).then(() => { current.held = null; });
      return release;
    },
    /** A tab's page objects to being left (its beforeunload: unsaved changes), or no longer does. */
    webUnsaved(tabId, unsaved) {
      const current = webPages.get(tabId);
      if (!current) throw new Error(`no tab ${tabId}`);
      current.unsaved = unsaved === true;
    },
    /** `count` ads and trackers blocked on a tab's page, as Atmos would report it. */
    webBlocked(tabId, count) {
      const current = webPages.get(tabId);
      if (!current) throw new Error(`no tab ${tabId}`);
      current.blocked = count;
      deliver('web', { type: 'state', tabId, ...webState(tabId, current) });
    },
    /** Events emitted: [{ name, payload }]. */
    emitted: [],
    /** atmos.fetch() requests made: Request objects. */
    requests: [],
    /** Menus opened: [{ x, y, items }]. */
    menus: [],
    /** Notifications shown. */
    notifications: [],
    /** What the clipboard was given. */
    clipboard: [],
    /**
     * A MIDI keyboard playing (atmos.midi, SDK 1.10): `data` [status, data1,
     * data2?] reaches atmos.midi.onMessage, through the same filter as Atmos's
     * (channel messages only). Returns whether it passed.
     */
    playMidi(data, input = 'Fake keyboard') {
      const passed = channelMessage(data);
      if (passed && midiListening) deliver('midi', { data: passed, input: String(input), at: Date.now() });
      return !!passed;
    },
    /** The MIDI devices atmos.midi.inputs() lists (and onInputsChange hears when set). */
    get midiInputs() { return clone(midiInputs); },
    set midiInputs(list) { midiInputs = clone(list); if (midiListening) deliver('midiInputs', clone(midiInputs)); },
    /** Files saved through atmos.files.save (SDK 1.10): [{ name, type, data: Blob }]. */
    saved: [],
    /**
     * A click or key in the frame, as the user's (atmos.files.save opens its
     * dialog, and the clipboard is written, only just after one). `answer`:
     * the name the save dialog gives back, or null for Cancel (default: the
     * name suggested).
     */
    click({ answer, folder, open } = {}) { lastClick = usedAt = Date.now(); saveAnswer = answer; folderAnswer = folder; openAnswer = open; },
    /** SDK 1.20: the fake computer's files now (written ones too), by path, as bytes. */
    get files() { return new Map([...disk].map(([file, bytes]) => [file, bytes.slice()])); },
    /** SDK 1.20: the folders this extension was given. */
    get givenFolders() { return [...given]; },
    /** Times atmos.panel.show() was called. */
    panelShown: 0,
    /** rev/ commands (SDK 1.3): the element atmos.commands.bar() was given (null after stop()). */
    commandBar: null,
    /** Each atmos.commands.open(), and each rev/ typed into an atmos.commands.field(): { text, options }. */
    commandBarOpened: [],
    /** Times atmos.commands.refresh() was called. */
    commandRefreshes: 0,
    /** The commands handled now, by name. */
    get commandsHandled() { return [...commandHandlers.keys()]; },
    /** Run a handled command as the bar would: input { args, value, options }. Resolves what it returned. */
    async runCommand(name, input = {}) {
      const handler = commandHandlers.get(name);
      if (!handler) throw new Error(`rev/${name} isn't handled (atmos.commands.handle())`);
      commandRunAt = Date.now();
      return clone(await handler.run({ args: '', value: null, options: {}, ...clone(input) }));
    },
    /** What a handled command lists for input { args, options }, as the bar would ask. */
    async suggestCommand(name, input = {}) {
      const handler = commandHandlers.get(name);
      if (typeof handler?.suggest !== 'function') throw new Error(`rev/${name} lists nothing (atmos.commands.handle(name, run, { suggest }))`);
      return clone(await handler.suggest({ args: '', options: {}, ...clone(input) }));
    },
    /** The last image atmos.wallpaper.set() was given (null after restore()). */
    wallpaper: null,
    /** Change the wallpaper as the user would in Settings (onChange listeners hear it; restore() then does nothing). */
    setWallpaper(next) {
      wallpaperNow = next ? asSeen(next) : null;
      wallpaperMine = false;
      deliver('wallpaper', wallpaperSummary());
    },
    /** Change the state as another frame would (onChange listeners hear it). */
    setState(next) { saved = clone(next); deliver('state', saved); },
    /** A key a background frame declared ("keys": ["Space"]), pressed in Atmos: surface.onKey hears { code }. */
    pressKey(code) { deliver('key', { code }); },
    /** An effect (SDK 1.12): where the windows are now, as Atmos tells it: surface.onWindows hears { shown, floor, workspace, windows }. */
    setWindows(next) {
      windowsNow = { shown: next?.shown !== false, floor: Number.isFinite(next?.floor) ? next.floor : null, workspace: Number.isFinite(next?.workspace) ? next.workspace : null, windows: clone(next?.windows || []) };
      deliver('windows', clone(windowsNow));
    },
    /** Deliver an event, as another frame (or extension) emitting it would. */
    emit(name, payload) { deliver(`event:${name}`, payload); },
    /** Change the location as the user would in Settings. */
    setLocation(next) { location = clone(next); deliver('location', location); },
    /** As the Location service: what it published, in order. */
    locationPublished: [],
    /** The location Atmos kept before 0.21, for the Location service to take (once). */
    earlierLocation: options.earlierLocation === undefined ? null : clone(options.earlierLocation),
    /** Deliver a main-process event (listen()). */
    send(target, channel, ...args) { for (const fn of [...(listeners.get(`main:${target} ${channel}`) || [])]) fn(...clone(args)); },
    /** What the next contextMenu.open() resolves with (an id, { id, value }, or null). */
    chooseFromMenu(choice) { menuChoices.push(choice); },
    /** A handler for invoke(target, channel, ...args). */
    handle(target, channel, fn) { handlers.set(`${target} ${channel}`, fn); },
    /** Methods of another extension's boot frame, for call(). */
    exposeFor(target, methods) { handlers.set(`call:${target}`, methods); },
    /** The methods this extension's boot.js exposed. */
    get exposed() { return exposed; },
    /** The frame goes away: lifecycle cleanups run and its signal aborts. */
    unload() {
      if (controller.signal.aborted) return;
      controller.abort(new DOMException('The frame is going away.', 'AbortError'));
      for (const handle of timers) { clearTimeout(handle); clearInterval(handle); }
      timers.clear();
      for (const fn of [...cleanups].reverse()) fn();
      cleanups.clear();
    },
  };

  const onCleanup = fn => {
    if (controller.signal.aborted) { fn(); return () => {}; }
    const entry = () => fn();
    cleanups.add(entry);
    return () => cleanups.delete(entry);
  };

  async function fakeFetch(input, init) {
    const request = new Request(input, init);
    if (request.signal.aborted) throw request.signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    const url = new URL(request.url);
    if (url.protocol !== 'https:') throw new TypeError(`atmos.fetch() only reaches https:// addresses (${url.protocol}//${url.host})`);
    if (!hostAllowed(url.hostname, permissions.network)) throw new AtmosPermissionError(`${self} may not connect to ${url.hostname}; declare it in extension.json "permissions.network"`);
    fake.requests.push(request.clone());
    const routes = options.fetch;
    const answer = typeof routes === 'function' ? await routes(request) : routes?.[request.url] ?? routes?.[`${request.method} ${request.url}`];
    if (answer === undefined) throw new TypeError(`no fake response for ${request.method} ${request.url}`);
    if (answer instanceof Error) throw answer;
    return toResponse(answer);
  }

  const atmos = {
    SDK_VERSION: '1.22.0',
    ready: Promise.resolve({ extension }),
    extension,
    surface: {
      type: 'panel', id: extension.id, presentation: 'full', glass: false, titlebar: true, ...options.surface,
      setGlass: async regions => { fake.glass = regions; },
      trackGlass: () => () => {},
      onKey: fn => on('key', fn),
      onWindows: fn => {
        if (typeof fn !== 'function') throw new TypeError('atmos: listener must be a function');
        const off = on('windows', fn);
        if (windowsNow) queueMicrotask(() => fn(clone(windowsNow)));
        return off;
      },
      // What the effect last put on the windows (fake.windowArt); drawn unless options.windowArt is false.
      setWindowArt: async art => {
        if (!Array.isArray(art)) throw new TypeError('setWindowArt: a list of art');
        fake.windowArt = art.map(one => ({ ...one, palette: [...one.palette], pixels: Uint8Array.from(one.pixels) }));
        return options.windowArt !== false;
      },
    },
    state: {
      get: async () => clone(saved),
      set: async value => { saved = clone(value); },
      update: async patch => { saved = { ...saved, ...clone(patch) }; },
      onChange: fn => on('state', fn),
    },
    events: {
      emit: async (name, payload) => {
        if (typeof name !== 'string' || name.includes(':')) throw new TypeError('extensions emit only their own events (no "<id>:" prefix)');
        fake.emitted.push({ name, payload: clone(payload) });
        deliver(`event:${name}`, payload);
      },
      on: (name, fn) => on(`event:${name}`, fn),
    },
    appearance: {
      get: async () => clone({ theme: null, colorScheme: 'dark', vars: {}, font: null, ...options.appearance }),
      onChange: fn => on('appearance', fn),
    },
    contextMenu: {
      async open(x, y, items) {
        fake.menus.push({ x, y, items });
        const choice = menuChoices.length ? menuChoices.shift() : null;
        const id = choice && typeof choice === 'object' ? choice.id : choice;
        const item = (items || []).find(candidate => candidate.id === id);
        if (choice != null) usedAt = Date.now();
        if (item?.run) choice && typeof choice === 'object' ? item.run(choice.value) : item.run();
        return choice;
      },
      close: async () => {},
    },
    // SDK 1.11: only within 5 s of a click (fake.click()) or a choice from a menu (fake.chooseFromMenu()), as Atmos, and never from a background frame.
    clipboard: {
      writeText: async text => { mayWriteClipboard(); fake.clipboard.push({ text: String(text) }); },
      writeImage: async (png, text) => { mayWriteClipboard({ image: Date.now() - usedAt >= 5000 }); fake.clipboard.push({ image: png, text }); },
    },
    panel: { show: async () => { fake.panelShown += 1; } },
    commands: {
      handle(name, run, { suggest } = {}) {
        if (typeof name !== 'string' || !name) throw new TypeError('atmos.commands.handle(name, run): name is a command declared in extension.json');
        if (typeof run !== 'function') throw new TypeError('atmos.commands.handle(name, run): run must be a function');
        if (suggest !== undefined && typeof suggest !== 'function') throw new TypeError('atmos.commands.handle(name, run, { suggest }): suggest must be a function');
        if (!declaredCommands.has(name)) {
          // Atmos refuses it after the call: the SDK logs why.
          console.error(`[atmos-sdk] cannot handle rev/${name}:`, `rev/${name} isn't a command ${self} declares ("contributes.commands" in its extension.json)`);
          return () => {};
        }
        const handler = { run, suggest };
        commandHandlers.set(name, handler);
        return () => { if (commandHandlers.get(name) === handler) commandHandlers.delete(name); };
      },
      bar(element) {
        if (!element?.getBoundingClientRect) throw new TypeError('atmos.commands.bar(element): an element of this frame');
        fake.commandBar = element;
        return () => { if (fake.commandBar === element) fake.commandBar = null; };
      },
      field(element, { options: preset } = {}) {
        if (!element || typeof element.addEventListener !== 'function' || !('value' in element)) throw new TypeError('atmos.commands.field(input): a text field of this frame');
        // rev/ typed into it opens the bar (fake.commandBarOpened), and the field empties.
        const onInput = () => {
          const value = String(element.value ?? '');
          if (!/^\s*rev\//i.test(value)) return;
          element.value = '';
          fake.commandBarOpened.push({ text: value.trimStart(), options: clone(preset ?? null) });
        };
        element.addEventListener('input', onInput);
        return () => element.removeEventListener('input', onInput);
      },
      open: async (text = '', openOptions = undefined) => { fake.commandBarOpened.push({ text: String(text ?? ''), options: clone(openOptions ?? null) }); },
      refresh: () => { fake.commandRefreshes += 1; },
    },
    invoke: async (target, channel, ...args) => {
      if (!declared(target)) return refuse(`${self} is not permitted to invoke ${target}; declare it in extension.json "permissions.invokes"`);
      const fn = handlers.get(`${target} ${channel}`);
      if (!fn) throw new Error(`no fake handler for ${target} '${channel}' (atmos.fake.handle())`);
      return clone(await fn(...clone(args)));
    },
    listen: (target, channel, fn) => on(`main:${target} ${channel}`, (...args) => fn(...args)),
    call: async (target, method, ...args) => {
      if (!declared(target)) return refuse(`${self} is not permitted to call ${target}; declare it in extension.json "permissions.invokes"`);
      const methods = target === self ? exposed : handlers.get(`call:${target}`);
      if (typeof methods?.[method] !== 'function') throw new Error(`${target} does not expose '${method}'`);
      return clone(await methods[method](...clone(args)));
    },
    expose: async methods => { exposed = methods; },
    library: async (target, file) => {
      if (!declared(target)) return refuse(`${self} is not permitted to import ${target}; declare it in extension.json "permissions.invokes"`);
      return `atmos-library://${target.split(':')[1]}/${file}`;
    },
    wallpaper: {
      async set(file) {
        const refused = needs('service:wallpaper', 'set the wallpaper through');
        if (refused) throw refused;
        if (!(file instanceof Blob) || !/^image\//.test(file.type || '')) throw new TypeError('wallpaper.set(file) needs an image File or Blob');
        if (!wallpaperMine) wallpaperBefore = wallpaperNow;
        fake.wallpaper = file;
        wallpaperNow = asSeen();
        wallpaperMine = true;
        deliver('wallpaper', wallpaperSummary());
      },
      async restore() {
        const refused = needs('service:wallpaper', 'restore the wallpaper through');
        if (refused) throw refused;
        if (!wallpaperMine) return false;
        wallpaperNow = wallpaperBefore;
        wallpaperMine = false;
        fake.wallpaper = null;
        deliver('wallpaper', wallpaperSummary());
        return true;
      },
      async get() {
        const refused = needs('service:wallpaper', 'read the wallpaper of');
        if (refused) throw refused;
        return clone(wallpaperSummary());
      },
      onChange: fn => follow('wallpaper', 'service:wallpaper', 'follow the wallpaper of', 'the wallpaper', fn),
    },
    files: {
      // SDK 1.10: only just after a click (fake.click()), as Atmos, and never from a background frame; the answer is fake.click's.
      async save(options = {}) {
        if (atmos.surface.type === 'boot') {
          throw Object.assign(new Error('a background frame can’t open a save dialog: save from a panel, widget or settings page'), { name: 'NotAllowedError' });
        }
        const { name, type, data } = options && typeof options === 'object' ? options : {};
        if (name != null && typeof name !== 'string') throw new TypeError('files.save({ name }): name must be text');
        if (type != null && typeof type !== 'string') throw new TypeError('files.save({ type }): type must be a MIME type');
        const toBlob = content => {
          if (content instanceof Blob) return content;
          if (typeof content === 'string') return new Blob([content], { type: type || 'text/plain' });
          if (content instanceof ArrayBuffer || ArrayBuffer.isView(content)) return new Blob([content], { type: type || 'application/octet-stream' });
          throw new TypeError('write(data): data must be a Blob, an ArrayBuffer, a typed array or text');
        };
        const blob = data === undefined ? null : toBlob(data);
        if (!(Date.now() - lastClick < 5000)) {
          throw Object.assign(new Error('atmos.files.save() needs a click or a key in your frame just before'), { name: 'NotAllowedError' });
        }
        lastClick = 0;
        const chosen = saveAnswer === undefined ? (String(name ?? '').trim() || 'Untitled') : saveAnswer;
        if (chosen == null) return null;
        let written = false;
        const write = async content => {
          if (written) throw new Error('This file was written already: save another');
          written = true;
          fake.saved.push({ name: chosen, type: type || null, data: toBlob(content) });
          return Object.freeze({ name: chosen });
        };
        if (blob) { await write(blob); return Object.freeze({ name: chosen }); }
        return Object.freeze({ name: chosen, write });
      },
      // SDK 1.20: the file fake.click({ open }) named, after that click; null for none.
      async open(options = {}) {
        if (atmos.surface.type === 'boot') throw notAllowed('only a panel, widget or settings page can open a file dialog');
        if (!(Date.now() - lastClick < 5000)) throw notAllowed('atmos.files.open() needs a click or a key in your frame just before');
        lastClick = 0;
        if (openAnswer == null || !disk.has(openAnswer)) return null;
        return Object.freeze({ name: openAnswer.split('/').pop(), type: '', bytes: disk.get(openAnswer).slice() });
      },
    },
    // SDK 1.20: folders you choose, on the fake computer (options.files), as Atmos checks them.
    folders: {
      async pick() {
        needFolders();
        if (atmos.surface.type === 'boot') throw notAllowed('only a panel, widget or settings page can ask for a folder');
        if (!(Date.now() - lastClick < 5000)) throw notAllowed('atmos.folders.pick() needs a click or a key in your frame just before');
        lastClick = 0;
        if (folderAnswer == null) return null;
        given.add(folderAnswer);
        return folderOf(folderAnswer);
      },
      async list() { needFolders(); return [...given].map(folderOf); },
      async forget(folder) { needFolders(); return given.delete(folder); },
      async walk(folder, { extensions } = {}) {
        needFolders();
        insideGiven(folder);
        const wanted = extensions ? new Set(extensions.map(e => String(e).toLowerCase().replace(/^\./, ''))) : null;
        return [...disk].filter(([file]) => file.startsWith(`${folder}/`) && !file.slice(folder.length).split('/').some(part => part.startsWith('.')))
          .filter(([file]) => !wanted || wanted.has(file.split('.').pop().toLowerCase()))
          .map(([file, bytes]) => ({ path: file, size: bytes.length, modified: 0 }))
          .sort((a, b) => (a.path < b.path ? -1 : 1));
      },
      async readWithSize(file, { offset = 0, length = null } = {}) {
        needFolders();
        const bytes = disk.get(insideGiven(file));
        if (!bytes) throw Object.assign(new Error('that file can’t be found'), { name: 'NotFoundError' });
        let start = offset < 0 ? Math.max(0, bytes.length + offset) : Math.min(offset || 0, bytes.length);
        const end = length == null ? bytes.length : Math.min(bytes.length, start + length);
        return Object.freeze({ bytes: bytes.slice(start, end), size: bytes.length });
      },
      async read(file, options) { return (await atmos.folders.readWithSize(file, options)).bytes; },
      async stat(file) {
        needFolders();
        const bytes = disk.get(insideGiven(file));
        if (!bytes) throw Object.assign(new Error('that file can’t be found'), { name: 'NotFoundError' });
        return { size: bytes.length, modified: 0 };
      },
      async write(file, data) {
        needFolders(true);
        insideGiven(file);
        const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
        disk.set(file, bytes);
        return { size: bytes.length };
      },
      async reveal(file) { needFolders(); insideGiven(file); return true; },
    },
    // SDK 1.22: the launcher's harmless commands, as options.control answers ({ ok: true, text } by default).
    control: {
      async run(text) {
        if (permissions.control !== true) throw new AtmosPermissionError(`${self} may not change Atmos for you; declare it in extension.json "permissions" ("control": true)`);
        return options.control?.run ? options.control.run(String(text)) : { ok: true, text: String(text) };
      },
      async wallpaper(file) {
        if (permissions.control !== true) throw new AtmosPermissionError(`${self} may not change Atmos for you; declare it in extension.json "permissions" ("control": true)`);
        return options.control?.wallpaper ? options.control.wallpaper(String(file)) : { ok: true, text: 'Wallpaper set' };
      },
    },
    // SDK 1.21: the local AI model, as options.ai answers.
    ai: {
      async status() {
        if (permissions.ai !== true) throw new AtmosPermissionError(`${self} may not use the local AI model; declare it in extension.json "permissions" ("ai": true)`);
        return { ready: typeof options.ai === 'function' };
      },
      async chat(messages, chatOptions = {}) {
        if (permissions.ai !== true) throw new AtmosPermissionError(`${self} may not use the local AI model; declare it in extension.json "permissions" ("ai": true)`);
        if (!Array.isArray(messages) || !messages.every(m => ['system', 'user', 'assistant'].includes(m?.role) && typeof m?.content === 'string')) {
          throw new TypeError('ai.chat(messages): each { role: "system" | "user" | "assistant", content: text }');
        }
        if (typeof options.ai !== 'function') throw new Error('The local model: no local AI model is running');
        const answer = await options.ai(clone(messages), { think: chatOptions.think === true });
        const pieces = Array.isArray(answer) ? answer.map(String) : [String(answer ?? '')];
        for (const piece of pieces) {
          if (chatOptions.signal?.aborted) break;
          chatOptions.onToken?.(piece);
        }
        return { text: pieces.join(''), stats: null, stopped: !!chatOptions.signal?.aborted };
      },
      async search(query) {
        if (permissions.ai !== true) throw new AtmosPermissionError(`${self} may not use the local AI model; declare it in extension.json "permissions" ("ai": true)`);
        return typeof options.aiSearch === 'function' ? String(await options.aiSearch(query)) : '';
      },
      async read(url) {
        if (permissions.ai !== true) throw new AtmosPermissionError(`${self} may not use the local AI model; declare it in extension.json "permissions" ("ai": true)`);
        return typeof options.aiRead === 'function' ? String(await options.aiRead(url)) : '';
      },
      async voices() { return []; },
      async speak() { throw new Error('the voice: no voice is running'); },
    },
    shortcuts: {
      list(group) {
        if (group !== undefined && typeof group !== 'string') throw new TypeError('atmos.shortcuts.list(group?)');
        return clone((options.shortcuts || []).filter(section => group === undefined || section.group === group));
      },
    },
    fetch: fakeFetch,
    location: {
      get: async () => (declared('service:location') ? clone(location) : refuse(`${self} is not permitted to read the location from service:location; declare it in extension.json "permissions.invokes"`)),
      onChange: fn => follow('location', 'service:location', 'follow the location from', 'the location', fn),
      // The Location service's own: what it publishes reaches readers (fake.location).
      async publish(next) {
        if (!isLocationService()) throw notLocationService();
        location = next == null ? null : clone(next);
        fake.locationPublished.push(clone(location));
        deliver('location', location);
      },
      // What Atmos kept before 0.21 (fake.earlierLocation): it stays until forgotten.
      async takeEarlier() {
        if (!isLocationService()) throw notLocationService();
        return clone(fake.earlierLocation);
      },
      async forgetEarlier() {
        if (!isLocationService()) throw notLocationService();
        fake.earlierLocation = null;
      },
      async allowDetect() {
        if (!isLocationService()) throw notLocationService();
        return true;
      },
    },
    lifecycle: {
      signal: controller.signal,
      onCleanup,
      listen(target, type, fn, listenerOptions = {}) {
        const base = typeof listenerOptions === 'boolean' ? { capture: listenerOptions } : { ...listenerOptions };
        target.addEventListener(type, fn, base);
        const remove = onCleanup(() => target.removeEventListener(type, fn, base));
        return () => { remove(); target.removeEventListener(type, fn, base); };
      },
      setTimeout(fn, delay, ...args) {
        const handle = setTimeout((...values) => { timers.delete(handle); fn(...values); }, delay, ...args);
        timers.add(handle);
        return handle;
      },
      setInterval(fn, delay, ...args) {
        const handle = setInterval(fn, delay, ...args);
        timers.add(handle);
        return handle;
      },
    },
    midi: {
      onMessage(fn) {
        if (typeof fn !== 'function') throw new TypeError('atmos.midi.onMessage(fn): fn must be a function');
        if (!(permissions.browser || []).includes('midi')) {
          console.error('[atmos-sdk] cannot hear MIDI:', `${self} may not hear MIDI devices; declare it in extension.json "permissions.browser" ("midi")`);
          return () => {};
        }
        midiListening = true;
        return on('midi', fn);
      },
      inputs: async () => ((permissions.browser || []).includes('midi')
        ? clone(midiInputs)
        : refuse(`${self} may not hear MIDI devices; declare it in extension.json "permissions.browser" ("midi")`)),
      onInputsChange(fn) {
        if (typeof fn !== 'function') throw new TypeError('atmos.midi.onInputsChange(fn): fn must be a function');
        if (!(permissions.browser || []).includes('midi')) return () => {};
        midiListening = true;
        return on('midiInputs', fn);
      },
    },
    bindings: {
      inputs: async () => clone(inputsNow),
      onInputs: fn => on('inputs', ({ inputs, changed }) => fn(inputs, changed)),
      async set(output, value) {
        const def = outputDefs.get(output);
        if (!def) throw new Error(`'${output}' isn't one of ${self}'s outputs; declare it in extension.json "contributes.outputs"`);
        const clean = bindingValue(def, value);
        if (clean === undefined) throw new TypeError(`${output} gives a ${def.type}; not ${JSON.stringify(value)}`);
        outputsNow[output] = clean;
      },
    },
    notifications: {
      show: async notification => {
        if (!(permissions.browser || []).includes('notifications')) return refuse(`${self} may not show notifications; declare "notifications" in extension.json "permissions.browser"`);
        fake.notifications.push(clone(notification));
        return true;
      },
      onClick: fn => on('notificationClick', fn),
    },
    legacy: { readIndexedDB: async () => null, readState: async () => null, readLocalStorage: async () => ({}), deleteIndexedDB: async () => [] },
    background: async () => { throw new Error('background() is for extensions with full access'); },
    web: fakeWeb(),
    fake,
  };
  return atmos;
}

/** Make a fake the one `import atmos from 'atmos-sdk'` gives (see register.mjs), and return it. */
export function installFakeAtmos(options) {
  const atmos = createFakeAtmos(options);
  globalThis.__atmosFake = atmos;
  return atmos;
}

export { AtmosPermissionError };
