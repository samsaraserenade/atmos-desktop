'use strict';
/**
 * What crosses between Atmos's page windows for extension frames, in the
 * Atmos session with the shell's windows:
 * the desktop window, with the panels, and the hidden background window,
 * with the boot frames and the hubs. A frame's request for something
 * another window holds (a service it calls, a hub) goes through the main
 * process as { kind, caller, target, payload }:
 *
 *   - only the kinds listed here, each payload checked for its shape and
 *     size;
 *   - `caller` is an extension the sending window's role may speak for
 *     (window-roles.cjs actsFor), never just what the page says;
 *   - what it asks of another extension is what that window's bridge
 *     checks for its frames (a method shared with it, a service it
 *     declares, its own old namespaces), checked again here: a window taken
 *     over skips its bridge;
 *   - `target` (an extension, or one of Core's hubs) goes to the one window
 *     that holds it, and the reply is taken from that window only;
 *   - an unanswered request fails after a while, and one whose window has
 *     gone fails at once.
 *
 * 4c moves the boot frames of some extensions to the background window
 * (main.js _bootFrameHome): their service calls, commands and keys go there;
 * every extension's state stays in the desktop window (its one working
 * copy), and the background window's frames read and write it through here.
 * What one window tells the others (frames:push) is checked the same way:
 * only its topics, each from the roles that may say it, in its shape.
 *
 * Pure: main.js passes the roles, where each target lives (`homeOf`: an
 * extension, a hub, or for a ping a window by role) and a way to send; frame-relay.test.cjs drives it with fakes.
 */
const { EXTENSION_REF } = require('./window-roles.cjs');

const HUBS = Object.freeze(['hub:location', 'hub:wallpaper']);
// JSON characters, each way: an extension's whole state (1 MB, extension-state.cjs) and a little.
const MAX_PAYLOAD = 1024 * 1024 + 64 * 1024;
// A service call's arguments and answer, and an event, can be much more: Finance's snapshot
// (your portfolio's whole history) is several MB (8 October: past 1 MB, refused, the charts empty).
const MAX_LARGE = 32 * 1024 * 1024;
const MAX_BY_KIND = Object.freeze({ call: MAX_LARGE });
// …and an image set as the wallpaper from another window (20 MB as base64, and a little).
const MAX_BY_TARGET = Object.freeze({ 'hub:wallpaper': MAX_LARGE });
const TIMEOUT_MS = 15000;
// A service call may wait for its boot frame to start and then do its work (Finance's first snapshot).
const TIMEOUT_BY_KIND = Object.freeze({ call: 120000, command: 20000 });

// A hub's requests (kind "hub", 4b): each hub's operations, the arguments
// each takes, and who may ask: `callers`, only those; `invokes`, only an
// extension that declares that service, or the service itself (the main
// process checks, as the bridge does).
const plainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const shortString = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const onlyKeys = (value, keys) => plainObject(value) && Object.keys(value).every(key => keys.includes(key));
const HUB_OPS = Object.freeze({
  'hub:location': Object.freeze({
    // What the Location service last said; `running`: whether it's there to say (the asking window knows).
    get: { args: args => plainObject(args) && typeof args.running === 'boolean' && Object.keys(args).length === 1, invokes: 'service:location' },
    // The Location service saying where you are (null: nowhere set). Checked again in the hub (cleanLocation).
    publish: { args: args => plainObject(args) && Object.keys(args).length === 1 && (args.value === null || plainObject(args.value)), callers: ['service:location'] },
    // The Location service stopped.
    forget: { args: args => args === null, callers: ['service:location'] },
  }),
  // Step 6b: an app in its own window (Matrix Chat's "set as wallpaper")
  // setting an image, as base64, through the desktop window's Wallpaper
  // service (which checks the image; the desktop window, that the
  // extension invokes the service); and putting back what it replaced.
  'hub:wallpaper': Object.freeze({
    set: {
      args: args => onlyKeys(args, ['name', 'type', 'data']) && shortString(args.name, 200) && typeof args.type === 'string' && /^image\/[a-z0-9.+-]{1,60}$/i.test(args.type)
        && typeof args.data === 'string' && args.data.length > 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(args.data),
      invokes: 'service:wallpaper',
    },
    restore: { args: args => args === null, invokes: 'service:wallpaper' },
    // What the wallpaper is (an app in its own window reading its colours), as Wallpaper's get() says it.
    get: { args: args => args === null, invokes: 'service:wallpaper' },
  }),
});

const COMMAND_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEY_CODE = /^[A-Za-z0-9]{1,30}$/;
const NAMESPACE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
// What a frame does with its extension's own state (atmos.state), and the
// Location service's with the location Atmos kept before it (location-legacy.js).
// `legacy`: only an extension with full access, for a namespace it declares (the main process checks).
const STATE_OPS = Object.freeze({
  get: payload => onlyKeys(payload, ['op']),
  set: payload => onlyKeys(payload, ['op', 'value', 'tag']) && plainObject(payload.value) && (payload.tag == null || shortString(payload.tag, 40)),
  update: payload => onlyKeys(payload, ['op', 'patch', 'tag']) && plainObject(payload.patch) && (payload.tag == null || shortString(payload.tag, 40)),
  // What Atmos's page saved under a namespace before the extension had state of its own (atmos.legacy.readState).
  legacy: payload => onlyKeys(payload, ['op', 'namespace']) && typeof payload.namespace === 'string' && NAMESPACE.test(payload.namespace),
  'take-earlier': (payload, caller) => onlyKeys(payload, ['op']) && caller === 'service:location',
  'forget-earlier': (payload, caller) => onlyKeys(payload, ['op']) && caller === 'service:location',
});

// An extension's inputs and outputs (atmos.bindings, SDK 1.13; bindings.js), which the desktop window keeps:
// its inputs as they are now, or one of its outputs given a value (a number, a colour or a choice as text, on or
// off, a glass's opacity and tint, or none). Its extension.json says which; the desktop window checks.
const BINDING_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const bindingValue = value => value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
  // A glass: its opacity and blur (22 Oct; a tint of its own until then, which an older frame may still say).
  || shortString(value, 64) || (onlyKeys(value, ['opacity', 'blur', 'tint']) && Number.isFinite(value.opacity)
    && (value.blur == null || Number.isFinite(value.blur)) && (value.tint == null || shortString(value.tint, 7)));
const BINDING_OPS = Object.freeze({
  inputs: payload => onlyKeys(payload, ['op']),
  set: payload => onlyKeys(payload, ['op', 'output', 'value']) && typeof payload.output === 'string' && BINDING_NAME.test(payload.output) && bindingValue(payload.value),
});

/** Each kind and the payload it takes (with its target and caller). */
const KINDS = Object.freeze({
  // A round trip and nothing else: the relay's own check, and the tests'.
  // The one kind Core itself sends (caller "core") and the one addressed to
  // a window ("window:background"), since it carries nothing and does nothing.
  ping: payload => payload === null || (typeof payload === 'string' && payload.length <= 64),
  // A hub's operation: { op, args }, only those it has, from those who may.
  hub: (payload, target, caller) => {
    const ops = HUB_OPS[target];
    if (!ops || !plainObject(payload) || Object.keys(payload).some(key => key !== 'op' && key !== 'args')) return false;
    const op = typeof payload.op === 'string' && Object.prototype.hasOwnProperty.call(ops, payload.op) ? ops[payload.op] : null;
    return !!op && op.args(payload.args ?? null) && (!op.callers || op.callers.includes(caller));
  },
  // A method an extension exposed (atmos.call): { method, args }. Another
  // extension's only if it shares it with the caller (the main process checks).
  call: (payload, target) => EXTENSION_REF.test(target) && onlyKeys(payload, ['method', 'args'])
    && shortString(payload.method, 100) && Array.isArray(payload.args),
  // The calling extension's own state, which the desktop window keeps.
  state: (payload, target, caller) => target === caller && plainObject(payload) && typeof payload.op === 'string'
    && Object.prototype.hasOwnProperty.call(STATE_OPS, payload.op) && STATE_OPS[payload.op](payload, caller),
  // The calling extension's own inputs and outputs, which the desktop window keeps.
  bindings: (payload, target, caller) => target === caller && plainObject(payload) && typeof payload.op === 'string'
    && Object.prototype.hasOwnProperty.call(BINDING_OPS, payload.op) && BINDING_OPS[payload.op](payload),
  // One of an extension's rev/ commands, from Atmos's command bar (caller "core").
  command: (payload, target, caller) => caller === 'core' && EXTENSION_REF.test(target) && onlyKeys(payload, ['action', 'name', 'input'])
    && (payload.action === 'run' || payload.action === 'suggest') && typeof payload.name === 'string' && COMMAND_NAME.test(payload.name),
  // A key its boot frame declared ("keys": ["Space"]), pressed in Atmos (caller "core").
  key: (payload, target, caller) => caller === 'core' && EXTENSION_REF.test(target) && onlyKeys(payload, ['code']) && typeof payload.code === 'string' && KEY_CODE.test(payload.code),
  // Its own panel shown (atmos.panel.show() from a boot frame elsewhere).
  panel: (payload, target, caller) => target === caller && onlyKeys(payload, ['op']) && payload.op === 'show',
});

// What the window holding the hubs tells the others (frames:push): a hub's
// value changed, or it (re)started and wants what it should know again.
// `roles`: who may say it; `refs`: the extensions it's about, so it goes
// only to windows that speak for one of them (`own`: and the window saying
// it must speak for one too); `readers`: a service, so it goes only to
// windows that speak for the service or an extension that declares it.
const EVENT_NAME = /^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9:._-]*$/i;
const PUSH_TOPICS = Object.freeze({
  'hub:location': { roles: ['background'], check: payload => payload === null || plainObject(payload), readers: 'service:location' },
  'host:ready': { roles: ['background'], check: payload => payload === null },
  // The wallpaper changed (the Wallpaper service is the desktop window's): read it again.
  'hub:wallpaper': { roles: ['desktop'], check: payload => payload === null },
  // An extension's inputs changed (the desktop window keeps them, bindings.js): { ref, inputs, vars }, to its
  // frames in the other windows: each input's value, and the custom properties they make in its frames.
  inputs: {
    roles: ['desktop'],
    check: payload => onlyKeys(payload, ['ref', 'inputs', 'vars']) && EXTENSION_REF.test(payload.ref)
      && plainObject(payload.inputs) && Object.keys(payload.inputs).length <= 16
      && Object.entries(payload.inputs).every(([name, value]) => BINDING_NAME.test(name) && bindingValue(value))
      && plainObject(payload.vars) && Object.keys(payload.vars).length <= 48
      && Object.entries(payload.vars).every(([name, value]) => /^--atmos-input-[a-z0-9-]{1,60}$/.test(name) && shortString(value, 120)),
    refs: payload => [payload.ref],
  },
  // An extension's state changed (the desktop window keeps it): { ref, value, tag }.
  state: {
    roles: ['desktop'],
    check: payload => onlyKeys(payload, ['ref', 'value', 'tag']) && EXTENSION_REF.test(payload.ref) && plainObject(payload.value)
      && (payload.tag == null || shortString(payload.tag, 40)),
    refs: payload => [payload.ref],
  },
  // An extension's event (atmos.events.emit), heard by its frames in the
  // other windows: { name, payload }. Its owner is the name's first part (an
  // extension's id, either kind); a frame emits only its own, so the window
  // saying it speaks for the owner.
  event: {
    roles: ['desktop', 'background', 'panel'],
    max: MAX_LARGE,
    check: payload => onlyKeys(payload, ['name', 'payload']) && typeof payload.name === 'string' && payload.name.length <= 120 && EVENT_NAME.test(payload.name),
    refs: payload => { const owner = payload.name.split(':')[0].toLowerCase(); return [`plugin:${owner}`, `service:${owner}`]; },
    own: true,
  },
});
// The kinds Core itself sends (caller "core"), and from which windows: its
// own ping, from either; the command bar's commands and the keyboard's keys,
// from the desktop window only.
const CORE_KINDS = Object.freeze({ ping: null, command: ['desktop'], key: ['desktop'] });
const WINDOW_TARGET = /^window:(desktop|background)$/;

const isCoreKind = kind => Object.prototype.hasOwnProperty.call(CORE_KINDS, kind);
const isTarget = (kind, value) => typeof value === 'string'
  && (EXTENSION_REF.test(value) || HUBS.includes(value) || (kind === 'ping' && WINDOW_TARGET.test(value)));
const isCaller = (kind, value) => typeof value === 'string' && (EXTENSION_REF.test(value) || (isCoreKind(kind) && value === 'core'));

/** A copy of `value` as plain JSON no longer than `max`, or undefined. */
function plain(value, max = MAX_PAYLOAD) {
  try {
    const text = JSON.stringify(value === undefined ? null : value);
    if (typeof text !== 'string' || text.length > max) return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

class RelayError extends Error {}

/**
 * `mayUse(caller, service)`: whether the extension declares that service in
 * "invokes" (a hub op that names one, a hub's readers); `authorizeCall(caller,
 * target, method)`: null if the extension may call that method of another's
 * (invoke-authorizer.cjs), else why not; `mayReadLegacy(caller, namespace)`:
 * whether it may read that namespace Atmos's page saved before it had state
 * of its own. All from the main process, never the asking window.
 */
function createFrameRelay({
  roles, homeOf, send, pushTargets = () => [], timeoutMs = null, setTimer = setTimeout, clearTimer = clearTimeout,
  mayUse = () => false, authorizeCall = () => 'Not allowed', mayReadLegacy = () => false,
}) {
  const pending = new Map(); // id -> { contents, resolve, reject, timer }
  let nextId = 1;

  /** A request from a page window (`event`): resolves with the reply, or rejects with why not. */
  function request(event, message) {
    const { kind, caller, target } = message || {};
    if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(KINDS, kind)) return Promise.reject(new RelayError('no such kind'));
    if (!isCaller(kind, caller)) return Promise.reject(new RelayError('no caller'));
    if (!isTarget(kind, target)) return Promise.reject(new RelayError('no such target'));
    const sender = roles.of(event);
    if (!sender) return Promise.reject(new RelayError('not an Atmos window'));
    if (caller === 'core' ? CORE_KINDS[kind] && !CORE_KINDS[kind].includes(sender.role) : !roles.actsFor(event, caller)) {
      return Promise.reject(new RelayError(`this window may not speak for ${caller}`));
    }
    const payload = plain(message.payload, MAX_BY_TARGET[target] ?? MAX_BY_KIND[kind] ?? MAX_PAYLOAD);
    if (payload === undefined || !KINDS[kind](payload, target, caller)) return Promise.reject(new RelayError('payload refused'));
    // What its bridge checks for an honest frame, checked again.
    const needs = kind === 'hub' ? HUB_OPS[target][payload.op].invokes : null;
    if (needs && caller !== needs && !mayUse(caller, needs)) return Promise.reject(new RelayError(`${caller} doesn't invoke ${needs}`));
    if (kind === 'call' && caller !== target) {
      const refused = authorizeCall(caller, target, payload.method);
      if (refused) return Promise.reject(new RelayError(String(refused).slice(0, 300)));
    }
    if (kind === 'state' && payload.op === 'legacy' && !mayReadLegacy(caller, payload.namespace)) {
      return Promise.reject(new RelayError(`${caller} may not read '${payload.namespace}'`));
    }
    const contents = homeOf(target, kind);
    if (!contents || contents.isDestroyed?.()) return Promise.reject(new RelayError(`${target} isn't running`));
    if (contents === event.sender || contents.id === event.sender?.id) return Promise.reject(new RelayError(`${target} is in this window`));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => { pending.delete(id); reject(new RelayError(`${target} didn't answer`)); }, timeoutMs ?? TIMEOUT_BY_KIND[kind] ?? TIMEOUT_MS);
      timer?.unref?.();
      pending.set(id, { contents, resolve, reject, timer, max: MAX_BY_KIND[kind] ?? MAX_PAYLOAD });
      try {
        send(contents, { id, kind, caller, target, payload });
      } catch {
        clearTimer(timer);
        pending.delete(id);
        reject(new RelayError(`${target} isn't running`));
      }
    });
  }

  /** A reply from the window a request went to; any other window's is ignored. Returns whether it was taken. */
  function reply(event, message) {
    const id = message?.id;
    const waiting = Number.isInteger(id) ? pending.get(id) : null;
    if (!waiting || !event?.sender || (event.sender !== waiting.contents && event.sender.id !== waiting.contents.id)) return false;
    pending.delete(id);
    clearTimer(waiting.timer);
    if (message.ok === true) {
      const result = plain(message.result, waiting.max);
      if (result === undefined) waiting.reject(new RelayError('reply refused'));
      else waiting.resolve(result);
    } else {
      // The other side's reason, as a short plain string.
      waiting.reject(new RelayError(typeof message.error === 'string' ? message.error.slice(0, 300) : 'failed'));
    }
    return true;
  }

  /** A window gone: what waited on it fails now. */
  function windowGone(contents) {
    for (const [id, waiting] of pending) {
      if (waiting.contents === contents || waiting.contents.id === contents?.id) {
        pending.delete(id);
        clearTimer(waiting.timer);
        waiting.reject(new RelayError('the window went away'));
      }
    }
  }

  /**
   * A window telling the others something (frames:push): only its topics,
   * each from the roles that may say it, in its shape; one about an
   * extension only to the windows that speak for it; an extension's event
   * only from a window that speaks for it. Returns how many windows it went
   * to.
   */
  function push(event, message) {
    const sender = roles.of(event);
    const topic = message?.topic;
    if (!sender || typeof topic !== 'string' || !Object.prototype.hasOwnProperty.call(PUSH_TOPICS, topic)) return 0;
    const rule = PUSH_TOPICS[topic];
    if (!rule.roles.includes(sender.role)) return 0;
    const payload = plain(message.payload, rule.max ?? MAX_PAYLOAD);
    if (payload === undefined || !rule.check(payload)) return 0;
    const refs = rule.refs?.(payload) ?? null;
    if (rule.own && !refs.some(ref => roles.actsFor(event, ref))) return 0;
    const reads = rule.readers ? ref => ref === rule.readers || mayUse(ref, rule.readers) : null;
    let sent = 0;
    for (const contents of pushTargets()) {
      if (contents === event.sender || contents.id === event.sender?.id || contents.isDestroyed?.()) continue;
      if (refs || reads) {
        const record = roles.ofContents(contents);
        if (!record) continue;
        if (record.extensions !== '*' && refs && !refs.some(ref => record.extensions.has(ref))) continue;
        if (record.extensions !== '*' && reads && ![...record.extensions].some(reads)) continue;
      }
      try { send(contents, { topic, payload }, 'push'); sent += 1; } catch { /* gone */ }
    }
    return sent;
  }

  return { request, reply, push, windowGone, pendingCount: () => pending.size };
}

module.exports = { createFrameRelay, KINDS, HUBS, HUB_OPS, PUSH_TOPICS, CORE_KINDS, MAX_PAYLOAD, MAX_LARGE, RelayError };
