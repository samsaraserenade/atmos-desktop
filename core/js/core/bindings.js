/**
 * js/core/bindings.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — what's wired to what, and the values that go along the wires (19
 * Oct: "if you could control basically your entire pc in the canvas that
 * would be cool"; 22 Oct: "no one else could create a variable of their own
 * and apply it to anything", "some settings don't wire up to anything… it
 * could be only an appearance thing but also they could in the future
 * perhaps be more than that"). As context-menu-registry.js is for menu items:
 *
 *   types      what a value is (registerType): number, colour, toggle,
 *              choice and shadow here, glass (appearance.js); each says
 *              which values it takes (normalize), what one is with nothing
 *              set (empty), how CSS has it (css) and, if a wire into one can
 *              be turned down, how two mix (mix; rest: what it is with
 *              nothing at all, a glass's solid).
 *   sources    what gives a value of a type (registerSource): Backdrop
 *              Shadow, an extension's output (extension.json
 *              "contributes.outputs"), and your variables.
 *   targets    what takes values (registerTarget): named inputs, each of a
 *              type, each with a value of its own -- the setting's control,
 *              kept by its owner (get, set) or here -- that a wire replaces
 *              while it's there. Any setting can be one: the taskbar's glass
 *              and position, the wallpaper's blur, the theme, a panel's
 *              glass, an app's shadow, an extension's input
 *              ("contributes.inputs").
 *   links      the wires, { source, target, input, level }: a source into an
 *              input of its type, one wire an input. `level` (0–100, 100
 *              unsaid; 22 Oct: "the wire has something like fl studio
 *              patcher… determining how much… applies… the connection itself
 *              just determines whether it does it at all"): how much of the
 *              source's value the input takes, mixed with what it'd be
 *              unwired -- a glass at 40% on the taskbar is 40% of the way
 *              from solid to that glass. Only a type that mixes has one.
 *   variables  sources of your own (addVariable): a value of a type and a
 *              name, wired to as many inputs as you like; one made from a
 *              setting takes its kind of value (made on Settings' board
 *              until 27 Oct; the Glass is one).
 *
 * What an input is now is valueOf(target, input): the wired source's value
 * (as that input takes it: a number within its range) at the wire's level,
 * else its own, else its `base` (what it is unwired that isn't yours to set:
 * a surface's tint, the theme's colour). Nothing is had from another input
 * unseen (22 Oct: "the browser is an override for the panel, but if you
 * don't select it then it still applies? It feels jank ux"): an input that
 * says where it's wired `from` is wired so the first time it's seen (a new
 * panel, as the others are), a wire you see and can take out, and never
 * again after. watchInput() follows one. The links, the variables, the
 * inputs seen and their own values where their owner keeps none are saved
 * (core state 'bindings'). A target that isn't there (an app that's closed,
 * an extension stopped) keeps its links, for when it is. Wiring and making or
 * removing a variable can be undone and redone this session (undo, redo); a
 * value set, or a wire's level, is not a step.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { registerCoreStateNamespace, scheduleSave, save, onStateLoaded } from '../persist.js';

// Atmos's own sources and your variables (plain ids), or an extension's output ('plugin:<id>/<output>').
const SOURCE_ID = /^(?:[a-z0-9][a-z0-9-]{0,63}|(?:plugin|service):[a-z0-9][a-z0-9-]{0,63}\/[a-z][a-z0-9-]{0,39})$/;
// Atmos's own surfaces, a panel by its id, an app by its window class (as Hyprland gives it, plain characters
// only: the class reaches hyprland.lua, hypr.cjs shadow), or an extension ('plugin:<id>': its inputs).
const TARGET_ID = /^(?:[a-z0-9][a-z0-9-]{0,63}|panel:[a-z0-9][a-z0-9-]{0,63}|app:[A-Za-z0-9][A-Za-z0-9._-]{0,99}|(?:plugin|service):[a-z0-9][a-z0-9-]{0,63})$/;
const INPUT_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const TYPE_ID = /^[a-z][a-z0-9-]{0,31}$/;
// A variable's id: a plain one (Atmos's 'glass-interface', yours 'number-2').
const VARIABLE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_LINKS = 256;
const MAX_VARIABLES = 32;
const MAX_VALUES = 512;
const MAX_KEPT = 64;
// What an output gives is saved at most this often (a meter giving a value a frame never puts off saving the rest).
const KEPT_SAVE_MS = 5000;
const HISTORY = 50;

export const isTargetId = id => typeof id === 'string' && TARGET_ID.test(id);
const isSourceId = id => typeof id === 'string' && SOURCE_ID.test(id);
const isInputName = name => typeof name === 'string' && INPUT_NAME.test(name);

/** An input's address, 'target#input' (Settings marks its rows with it, data-input). */
const portOf = (target, input) => `${target}#${input}`;
/** [target, input] of 'target#input', or [target, null] for a target alone. */
export function parsePort(ref) {
  const text = String(ref ?? '');
  const at = text.lastIndexOf('#');
  return at === -1 ? [text, null] : [text.slice(0, at), text.slice(at + 1)];
}

const _types = new Map();   // id -> { label, spec, normalize, empty, read, fits, css, variable }
const _sources = new Map(); // id -> { label, type, order, group, owner, spec, value: () => any, variable }
const _targets = new Map(); // id -> { label, order, group, icon, owner, inputs: Map(name -> input) }
const _variableSources = new Set(); // ids registered as sources for a variable
const _listeners = new Set();
const _valueListeners = new Set();
const _watchers = new Set(); // { target, input, fn, last }
const _past = [];
const _future = [];
// Values are told synchronously (a slider's every step draws at once); a listener that changes a value in turn is
// told again after the round that's going, not inside it.
let _telling = false;
let _again = false;

function _changed() {
  for (const listener of [..._listeners]) {
    try { listener(); } catch (error) { console.warn('[bindings] a listener failed:', error?.message); }
  }
  _valuesChanged();
}

function _valuesChanged() {
  if (_telling) { _again = true; return; }
  _telling = true;
  try {
    let rounds = 0;
    do {
      _again = false;
      for (const watcher of [..._watchers]) {
        if (!_watchers.has(watcher)) continue;
        const value = valueOf(watcher.target, watcher.input);
        const text = JSON.stringify(value);
        if (text === watcher.last) continue;
        watcher.last = text;
        try { watcher.fn(value); } catch (error) { console.warn('[bindings] a watcher failed:', error?.message); }
      }
      for (const listener of [..._valueListeners]) {
        try { listener(); } catch (error) { console.warn('[bindings] a value listener failed:', error?.message); }
      }
    } while (_again && ++rounds < 8);
  } finally {
    _telling = false;
  }
}

// ── Types ───────────────────────────────────────────────────────────────────

/**
 * A kind of value. `spec(raw)` cleans what an input or a variable says about its values (a number's range);
 * `normalize(value, spec)` is the value as one of them takes it, or undefined when it isn't one; `empty(spec)` a
 * value to start from; `read(stored, { id, spec })` a variable's value from what's kept (a glass's, as this theme
 * has it); `fits(fromSpec, toSpec)` whether one's values can go into the other's; `css(value, names, spec)` the
 * custom properties it makes ({ '--x': '12px' }); `mix(from, to, t, spec)` a value `t` (0–1) of the way from one
 * to the other, for a wire's level (none: a wire's all or nothing); `rest(spec)` what it is with nothing wired and
 * nothing of its own (a glass: solid), to mix from. `variable: false`: you can't make one of it (a shadow is a
 * source with nothing to set).
 */
export function registerType(id, definition = {}) {
  if (!TYPE_ID.test(String(id))) throw new Error(`bindings: '${id}' is not a type id`);
  if (_types.has(id)) throw new Error(`bindings: type '${id}' is already registered`);
  if (typeof definition.normalize !== 'function') throw new Error(`bindings: type '${id}' needs normalize()`);
  _types.set(id, {
    label: String(definition.label || id),
    spec: typeof definition.spec === 'function' ? definition.spec : () => ({}),
    normalize: definition.normalize,
    empty: typeof definition.empty === 'function' ? definition.empty : () => null,
    read: typeof definition.read === 'function' ? definition.read : null,
    fits: typeof definition.fits === 'function' ? definition.fits : () => true,
    css: typeof definition.css === 'function' ? definition.css : null,
    mix: typeof definition.mix === 'function' ? definition.mix : null,
    rest: typeof definition.rest === 'function' ? definition.rest : null,
    variable: definition.variable !== false,
  });
  // Sources and variables of it registered before it was have their kind of value cleaned now.
  for (const source of _sources.values()) if (source.type === id) source.spec = _cleanSpec(id, source.raw);
  _changed();
  return () => { _types.delete(id); _changed(); };
}
export const getType = id => (_types.has(id) ? { id, label: _types.get(id).label, variable: _types.get(id).variable, levels: !!_types.get(id).mix } : null);
/**
 * How a variable of `type` reads from what's kept (`read(stored, { id, spec })`), for a type registered elsewhere:
 * appearance.js has a colour of yours read as the theme showing has it, as a glass is. Null: as kept.
 */
export function readVariablesWith(type, read) {
  const definition = _types.get(type);
  if (!definition) return;
  definition.read = typeof read === 'function' ? read : null;
  _valuesChanged();
}

const HEX = /^#[0-9a-f]{6}$/i;
const UNITS = new Set(['', 'px', '%', 'deg', 's', 'ms', 'x']);
const OPTION_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
/** '#rrggbb' as CSS's 'r,g,b'. */
export const tripletOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(',');

function _numberSpec(raw) {
  const min = Math.max(-1e6, Math.min(1e6, finite(raw?.min, 0)));
  const max = Math.max(min + 1e-6, Math.min(1e6, finite(raw?.max, 100)));
  const step = Math.min(max - min, Math.max(1e-6, finite(raw?.step, 1)));
  return { min, max, step, unit: UNITS.has(raw?.unit) ? raw.unit : '' };
}
/** A choice's options: [{ value, label }] (given, or a function that lists them now: the themes). */
function _optionsOf(spec) {
  const list = typeof spec?.options === 'function' ? spec.options() : spec?.options;
  return Array.isArray(list) ? list : [];
}

registerType('number', {
  label: 'Number',
  spec: _numberSpec,
  normalize(value, spec) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const { min, max, step } = Number.isFinite(spec?.min) && Number.isFinite(spec?.max) && spec?.step > 0 ? spec : _numberSpec(spec);
    const stepped = min + Math.round((Math.max(min, Math.min(max, value)) - min) / step) * step;
    // A step of 0.1 adds up to 0.30000000000000004: as many decimals as the step has.
    const decimals = Math.min(6, (String(step).split('.')[1] || '').length);
    return Number(Math.max(min, Math.min(max, stepped)).toFixed(decimals));
  },
  empty: spec => Math.max(spec.min, Math.min(spec.max, 0)),
  mix: (from, to, t) => from + (to - from) * t,
  css: (value, name, spec) => (value === null ? {} : { [name]: `${value}${spec?.unit || ''}` }),
});
/** Two '#rrggbb' mixed, `t` of the way from one to the other. */
const mixHex = (from, to, t) => `#${[1, 3, 5].map(at => {
  const a = parseInt(from.slice(at, at + 2), 16), b = parseInt(to.slice(at, at + 2), 16);
  return Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
}).join('')}`;
registerType('colour', {
  label: 'Colour',
  normalize: value => (typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : undefined),
  empty: () => '#ffffff',
  mix: mixHex,
  // A name: '--x' (#rrggbb) and '--x-rgb' (r,g,b); or which of those, { hex, rgb }.
  css(value, names) {
    if (value === null) return {};
    const as = typeof names === 'string' ? { hex: names, rgb: `${names}-rgb` } : names;
    return { ...(as.hex ? { [as.hex]: value } : {}), ...(as.rgb ? { [as.rgb]: tripletOf(value) } : {}) };
  },
});
registerType('toggle', {
  label: 'Switch',
  normalize: value => (typeof value === 'boolean' ? value : undefined),
  empty: () => false,
  css: (value, name) => (value === null ? {} : { [name]: value ? '1' : '0' }),
});
registerType('choice', {
  label: 'Choice',
  spec: raw => ({
    options: typeof raw?.options === 'function' ? raw.options
      : (Array.isArray(raw?.options) ? raw.options : [])
        .filter(option => typeof option?.value === 'string' && OPTION_VALUE.test(option.value))
        .slice(0, 32).map(option => ({ value: option.value, label: String(option.label ?? option.value).slice(0, 60) })),
  }),
  normalize: (value, spec) => (typeof value === 'string' && _optionsOf(spec).some(option => option.value === value) ? value : undefined),
  empty: spec => _optionsOf(spec)[0]?.value ?? null,
  // A choice goes into one that has at least one of its options.
  fits: (from, to) => { const theirs = new Set(_optionsOf(to).map(option => option.value)); return _optionsOf(from).some(option => theirs.has(option.value)); },
  css: (value, name) => (value === null ? {} : { [name]: value }),
});
// Backdrop Shadow's kind: on wherever it's wired, nothing to set.
registerType('shadow', {
  label: 'Shadow',
  normalize: value => (value === true ? true : undefined),
  empty: () => true,
  variable: false,
});

/** `value` as a `type` with that kind of value (`spec`) takes it, or undefined (an extension's output, checked as it's set). */
export function normalizeValue(type, value, spec = {}) {
  const definition = _types.get(type);
  return definition ? definition.normalize(value, _cleanSpec(type, spec)) : undefined;
}

/** A spec as its type cleans it (an unknown type's kept as given until it's registered). */
function _cleanSpec(type, raw) {
  const definition = _types.get(type);
  if (!definition) return raw && typeof raw === 'object' ? raw : {};
  try { return definition.spec(raw || {}) || {}; } catch { return {}; }
}
/** A choice's options as they are now, for keeping (a function isn't saved). */
export const optionsOf = spec => _optionsOf(spec).map(option => ({ value: option.value, label: option.label }));

// ── Saved: the links, your variables, the inputs' own values kept here ─────

function _inputOfV2(source) {
  return typeof source === 'string' && source.startsWith('glass-') ? 'glass' : source === 'backdrop-shadow' ? 'shadow' : null;
}

function normalizeLinks(value) {
  const seen = new Set();
  const out = [];
  for (const link of Array.isArray(value) ? value : []) {
    const source = link?.source, target = link?.target;
    const input = link?.input ?? _inputOfV2(source);
    if (!isSourceId(source) || !isTargetId(target) || !isInputName(input)) continue;
    const key = `${source}>${target}#${input}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const level = _level(link.level);
    out.push(level === 100 ? { source, target, input } : { source, target, input, level });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}
/** A wire's level as it's kept: a whole 0–100, 100 for anything else. */
const _level = value => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value))) : 100);
/** A link with `level` (100: none said). */
const _withLevel = (link, level) => {
  const { level: _was, ...rest } = link;
  return _level(level) === 100 ? rest : { ...rest, level: _level(level) };
};

const _plain = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
function normalizeVariables(value) {
  const seen = new Set();
  const out = [];
  for (const variable of Array.isArray(value) ? value : []) {
    if (!variable || !VARIABLE_ID.test(String(variable.id)) || seen.has(variable.id)) continue;
    if (!TYPE_ID.test(String(variable.type)) || variable.type === 'shadow') continue;
    seen.add(variable.id);
    out.push({
      id: variable.id,
      type: variable.type,
      label: (typeof variable.label === 'string' && variable.label.trim() ? variable.label.trim() : 'Variable').slice(0, 40),
      spec: variable.spec && typeof variable.spec === 'object' && !Array.isArray(variable.spec) ? _plain(variable.spec) : {},
      value: _plain(variable.value),
    });
    if (out.length >= MAX_VARIABLES) break;
  }
  return out;
}

function normalizeValues(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [port, own] of Object.entries(value).slice(0, MAX_VALUES)) {
    const [target, input] = parsePort(port);
    if (isTargetId(target) && isInputName(input) && own !== undefined && own !== null) out[port] = _plain(own);
  }
  return out;
}

/**
 * How many of each type's variables have ever been made ({ glass: 4 }): a new one's id is never one a removed
 * one had (a theme keeps a glass's look by its id). Saved before there was this: counted from the ids there are.
 */
function normalizeMade(value, variables) {
  const out = {};
  for (const variable of variables) {
    const number = Number(String(variable.id).match(/-(\d{1,6})$/)?.[1]);
    if (Number.isInteger(number) && String(variable.id) === `${variable.type}-${number}`) out[variable.type] = Math.max(out[variable.type] || 0, number);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [type, count] of Object.entries(value)) {
      if (TYPE_ID.test(type) && Number.isInteger(count) && count >= 0 && count <= 1e6) out[type] = Math.max(out[type] || 0, count);
    }
  }
  return out;
}

/** What sources last gave (an extension's outputs), by their ids: plain values, at most MAX_KEPT. */
function normalizeKept(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [id, kept] of Object.entries(value).slice(-MAX_KEPT)) if (isSourceId(id) && kept !== undefined && kept !== null) out[id] = _plain(kept);
  return out;
}

// The ports seen (an input that says where it's wired `from` is wired so once), at most this many.
const MAX_SEEN = 1024;
function normalizeSeen(value) {
  const out = [];
  for (const port of Array.isArray(value) ? value : []) {
    const [target, input] = parsePort(port);
    if (isTargetId(target) && isInputName(input) && !out.includes(port)) out.push(port);
  }
  return out.slice(-MAX_SEEN);
}
/** What an input that's gone was wired from ({ 'panels#glass': { source, level } or null }): appearance.js. */
function normalizeFormer(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [port, link] of Object.entries(value).slice(0, 16)) {
    const [target, input] = parsePort(port);
    if (!isTargetId(target) || !isInputName(input)) continue;
    out[port] = link && isSourceId(link.source) ? { source: link.source, level: _level(link.level) } : null;
  }
  return out;
}

// Atmos's one glass (22 Oct: "attach 1 blur or 1 glass to anything"), at a level on each surface. Since 28 Oct its
// opacity is 0 and a level is how see-through its surface is (appearance.js _pinGlassOpacity): the taskbar
// and menus at 12, the opacity they've always had (88); Settings at 30 (70), and each panel as it's first
// seen (panel-registry.js). appearance.js has its kind.
export const GLASS_ID = 'glass';
const GLASS_LINKS = Object.freeze([
  { source: GLASS_ID, target: 'taskbar', input: 'glass', level: 12 },
  { source: GLASS_ID, target: 'menus', input: 'glass', level: 12 }, { source: GLASS_ID, target: 'settings', input: 'glass', level: 30 },
]);
const DEFAULT_VARIABLES = Object.freeze([
  Object.freeze({ id: GLASS_ID, type: 'glass', label: 'Glass', spec: {}, value: { opacity: 0, blur: 30 } }),
]);
// Before 22 Oct, the two Atmos started with (appearance.js makes them one as it loads).
const GLASS_LINKS_V2 = Object.freeze([
  { source: 'glass-interface', target: 'sidebar', input: 'glass' }, { source: 'glass-interface', target: 'taskbar', input: 'glass' },
  { source: 'glass-interface', target: 'menus', input: 'glass' }, { source: 'glass-panels', target: 'panels', input: 'glass' },
]);

const bindingsState = registerCoreStateNamespace('bindings', {
  version: 4,
  // The glass where it's always been.
  defaults: {
    links: [...GLASS_LINKS],
    variables: normalizeVariables(DEFAULT_VARIABLES),
    values: {},
    kept: {},
    made: {},
    seen: [],
    former: {},
  },
  // Version 1 (19 Oct, before glasses were wired): the glasses on what they were. Version 2: a link went into a
  // target's input of its source's type; now it names the input (a target has as many of a type as it likes).
  // Before 3 the glasses were Appearance's own (appearance.js brings them here as it loads). Before 4 there was
  // no level and nothing seen; Atmos's glasses become one as appearance.js loads (it knows their looks).
  migrate(data, from) {
    if (from < 2) data.links = [...(Array.isArray(data.links) ? data.links : []), ...GLASS_LINKS_V2];
    if (from < 3) {
      data.links = (Array.isArray(data.links) ? data.links : []).map(link => ({ ...link, input: link?.input ?? _inputOfV2(link?.source) }));
      data.variables = Array.isArray(data.variables) ? data.variables : [];
    }
    if (from < 4) {
      data.seen = [];
      data.former = {};
    }
    return data;
  },
  // Before 19 Oct: the sidebar's shadow on or off (appearance's sidebarShadowVisible), or for a day its
  // surfaces (appearance's shadowTargets).
  migrateLegacy(defaults, blob) {
    const appearance = blob?.coreState?.appearance?.data;
    if (!appearance) return undefined;
    const targets = Array.isArray(appearance.shadowTargets) ? appearance.shadowTargets
      : appearance.sidebarShadowVisible === false ? [] : ['sidebar'];
    return { links: targets.map(target => ({ source: 'backdrop-shadow', target, input: 'shadow' })), variables: [] };
  },
  hydrate(state, saved) {
    state.links = normalizeLinks(saved.links);
    state.variables = normalizeVariables(Array.isArray(saved.variables) ? saved.variables : DEFAULT_VARIABLES);
    state.values = normalizeValues(saved.values);
    state.kept = normalizeKept(saved.kept);
    state.made = normalizeMade(saved.made, state.variables);
    state.seen = normalizeSeen(saved.seen);
    state.former = normalizeFormer(saved.former);
    _syncVariableSources(state);
    _past.length = 0;
    _future.length = 0;
  },
});

// ── Wired from the first time it's seen ────────────────────────────────────

// The saved state is in (onStateLoaded), and nothing holds the wiring back (appearance.js, making Atmos's
// glasses one first): an input that says `from` is wired as it's first seen.
let _loaded = false;
let _held = 0;
/**
 * Hold back wiring inputs that are seen for the first time until the returned release() is called (once the state's
 * in, something that rewires what was saved first: appearance.js).
 */
export function holdDefaults() {
  _held++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--_held === 0) _applyDefaults();
  };
}
onStateLoaded(() => {
  _loaded = true;
  _applyDefaults();
});

/** What `from` says now: { source, level } or null. */
function _fromOf(raw, targetId, input) {
  let from = raw;
  if (typeof from === 'function') { try { from = from({ target: targetId, input }); } catch { from = null; } }
  if (typeof from === 'string') from = { source: from };
  return from && isSourceId(from.source) ? { source: from.source, level: _level(from.level) } : null;
}

/** Each input of `only` (else every target) that says `from` and hasn't been seen: seen, and wired if nothing is. */
function _applyDefaults(only = null) {
  if (!_loaded || _held) return;
  const seen = new Set(bindingsState.seen || []);
  const added = [];
  let saw = false;
  for (const [targetId, target] of only ? [[only, _targets.get(only)]] : _targets) {
    if (!target) continue;
    for (const input of target.inputs.values()) {
      if (input.from === null) continue;
      const port = portOf(targetId, input.name);
      if (seen.has(port)) continue;
      seen.add(port);
      saw = true;
      if (bindingsState.links.some(link => link.target === targetId && link.input === input.name)) continue;
      const from = _fromOf(input.from, targetId, input.name);
      if (from) added.push(_withLevel({ source: from.source, target: targetId, input: input.name }, from.level));
    }
  }
  if (!saw) return;
  bindingsState.seen = normalizeSeen([...seen]);
  if (added.length) bindingsState.links = normalizeLinks([...bindingsState.links, ...added]);
  scheduleSave();
  if (added.length) _changed();
}
/** The ports seen, of targets whose id starts `prefix` ('panel:'). */
export const seenPorts = (prefix = '') => (bindingsState.seen || []).filter(port => port.startsWith(prefix));
/**
 * What an input that's gone was wired from (appearance.js: the panels' glass, before each panel had its own):
 * { source, level }, null (nothing), or undefined (never said).
 */
export const formerOf = port => (bindingsState.former && Object.hasOwn(bindingsState.former, port) ? bindingsState.former[port] : undefined);

// ── Sources and targets ─────────────────────────────────────────────────────

/**
 * A source of a type: `value()` what it gives now (told again with sourceChanged); `spec` its kind of value (a
 * number's range). Returns its unregistration. Throws on a bad or repeated id.
 */
export function registerSource(id, { label, type, order = 0, group = 'atmos', owner = null, spec = null, value = null } = {}) {
  if (!isSourceId(id)) throw new Error(`bindings: '${id}' is not a source id`);
  if (_sources.has(id)) throw new Error(`bindings: source '${id}' is already registered`);
  const record = {
    label: String(label || id), type: String(type), order, group, owner, raw: spec, spec: _cleanSpec(String(type), spec),
    value: typeof value === 'function' ? value : () => (_types.get(String(type))?.empty({}) ?? null), variable: false,
  };
  _sources.set(id, record);
  _changed();
  return () => { if (_sources.get(id) === record) { _sources.delete(id); _changed(); } };
}
/** A source's value changed: everything wired from it follows. */
export const sourceChanged = () => _valuesChanged();

/**
 * What a source last gave, kept (an extension's output): what it's wired to doesn't jump back to the output's
 * start when Atmos starts again, until it gives another. keptValue(id): that, or undefined.
 */
let _keptSave = null;
export function keepValue(id, value) {
  if (!isSourceId(id) || value === undefined) return;
  if (JSON.stringify(bindingsState.kept?.[id]) === JSON.stringify(value)) return;
  const { [id]: _was, ...rest } = bindingsState.kept || {};
  bindingsState.kept = normalizeKept({ ...rest, [id]: value });
  if (_keptSave) return;
  _keptSave = setTimeout(() => { _keptSave = null; scheduleSave(); }, KEPT_SAVE_MS);
  _keptSave?.unref?.();
}
// Leaving with one waiting: saved now.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    if (!_keptSave) return;
    clearTimeout(_keptSave);
    _keptSave = null;
    save();
  });
}
export const keptValue = id => (bindingsState.kept && Object.hasOwn(bindingsState.kept, id) ? _plain(bindingsState.kept[id]) : undefined);

/** An input, as its target declares it: its type, its name for people, its kind of value, its own value. */
function _input(name, raw, index) {
  const type = String(raw?.type ?? name);
  return {
    name, type, order: index,
    label: String(raw?.label || _types.get(type)?.label || name).slice(0, 60),
    raw,
    spec: _cleanSpec(type, raw),
    // Its own value: the owner's (get, set), else kept here, from `value`; none (null) for an input that's
    // nothing unwired (a surface's glass: solid).
    get: typeof raw?.get === 'function' ? raw.get : null,
    set: typeof raw?.set === 'function' ? raw.set : null,
    initial: raw?.value === undefined ? undefined : raw.value,
    own: typeof raw?.get === 'function' || raw?.value !== undefined,
    // Unwired, with no value of its own, what it is all the same and isn't yours to set (a surface's tint: the
    // theme's colour): a value, or a function giving it now.
    base: raw?.base === undefined ? null : raw.base,
    // Wired from this the first time it's seen: a source's id, { source, level }, or a function giving one (or
    // null) as it's seen ({ target, input }).
    from: raw?.from === undefined || raw.from === null ? null : raw.from,
    // CSS: true ('--<target>-<input>'), a property's name, or (a glass) { opacity, rgb }.
    css: raw?.css ?? null,
    // Its CSS goes to extensions' frames too (Atmos's menus' and panels' glass).
    frames: raw?.frames === true,
  };
}

/**
 * A target and its inputs: [types] (each input named after its type: the taskbar's ['shadow', 'glass']) or
 * { name: { type, label, …its kind of value (min, max, step, unit; options), value, get, set, base, from, css } }.
 * `owner`: the extension it's of ('plugin:<id>').
 * Returns its unregistration.
 */
export function registerTarget(id, { label, order = 0, group = 'atmos', icon = null, owner = null, inputs = [] } = {}) {
  if (!isTargetId(id)) throw new Error(`bindings: '${id}' is not a target id`);
  if (_targets.has(id)) throw new Error(`bindings: target '${id}' is already registered`);
  const entries = Array.isArray(inputs) ? inputs.map(type => [String(type), { type: String(type) }]) : Object.entries(inputs || {});
  const map = new Map();
  entries.forEach(([name, raw], index) => {
    if (!isInputName(name)) throw new Error(`bindings: '${name}' is not an input name`);
    map.set(name, _input(name, raw, index));
  });
  const record = { label: String(label || id), order, group, icon, owner, inputs: map };
  _targets.set(id, record);
  _changed();
  _applyDefaults(id);
  return () => { if (_targets.get(id) === record) { _targets.delete(id); _changed(); } };
}

export function getSource(id) {
  const source = _sources.get(id);
  return source ? { id, label: source.label, type: source.type, group: source.group, owner: source.owner, spec: source.spec, variable: source.variable } : null;
}

const _inputInfo = (target, input) => ({
  name: input.name, port: portOf(target, input.name), type: input.type, label: input.label, spec: input.spec, own: input.own,
  levels: !!_types.get(input.type)?.mix,
});
export function getTarget(id) {
  const target = _targets.get(id);
  return target ? { id, label: target.label, group: target.group, icon: target.icon, owner: target.owner,
    inputs: [...target.inputs.values()].map(input => _inputInfo(id, input)) } : null;
}
const _groupRank = group => ({ atmos: 0, panels: 1, extensions: 2, apps: 3 }[group] ?? 2);
/** Every target, Atmos's own first, then the panels, extensions and apps. */
export function listTargets() {
  return [..._targets.entries()]
    .sort(([a, x], [b, y]) => _groupRank(x.group) - _groupRank(y.group) || x.order - y.order || x.label.localeCompare(y.label) || a.localeCompare(b))
    .map(([id]) => getTarget(id));
}
/**
 * The input `ref` names that `source` fits: 'target#input' itself, or a target's first input of the source's type
 * (a wire dropped on the taskbar in Settings' picture of the desktop). Null when there's none.
 */
export function portFor(source, ref) {
  const from = _sources.get(source);
  const [targetId, name] = parsePort(ref);
  const target = _targets.get(targetId);
  if (!from || !target) return null;
  const fits = input => input.type === from.type && _types.get(from.type)?.fits(from.spec, input.spec) !== false;
  if (name !== null) {
    const input = target.inputs.get(name);
    return input && fits(input) ? portOf(targetId, name) : null;
  }
  const input = [...target.inputs.values()].find(fits);
  return input ? portOf(targetId, input.name) : null;
}

export const links = () => bindingsState.links.map(link => ({ ...link }));
/** The inputs `source` is wired to ('target#input'), whether they're there now or not. */
export const linksFrom = source => bindingsState.links.filter(link => link.source === source).map(link => portOf(link.target, link.input));
/** The targets `source` is wired to (each once). */
export const targetsOf = source => [...new Set(bindingsState.links.filter(link => link.source === source).map(link => link.target))];
/** What's wired into an input: its source's id (there now or not), or null. */
export const sourceOf = (target, input) => bindingsState.links.find(link => link.target === target && link.input === input)?.source ?? null;
/** How much of the wire into an input it takes (0–100), or null with none in it. */
export function levelOf(target, input) {
  const link = bindingsState.links.find(item => item.target === target && item.input === input);
  return link ? link.level ?? 100 : null;
}

// ── Values ─────────────────────────────────────────────────────────────────

/** A source's value now, as its type takes it; undefined when it isn't there or gives none. */
function _sourceValue(id) {
  const source = _sources.get(id);
  const type = source && _types.get(source.type);
  if (!type) return undefined;
  let value;
  try { value = source.value(); } catch { return undefined; }
  if (value === null || value === undefined) return undefined;
  return type.normalize(value, source.spec);
}
export const sourceValue = id => _sourceValue(id) ?? null;

function _ownValue(targetId, input) {
  const type = _types.get(input.type);
  if (!type) return undefined;
  let value;
  if (input.get) { try { value = input.get(); } catch { value = undefined; } }
  else {
    const port = portOf(targetId, input.name);
    value = Object.hasOwn(bindingsState.values, port) ? bindingsState.values[port] : input.initial;
  }
  if (value === undefined || value === null) return undefined;
  return type.normalize(value, input.spec);
}

/** An input's base (what it is unwired that isn't yours to set), as its type takes it, or undefined. */
function _baseValue(input) {
  if (input.base === null) return undefined;
  let value = input.base;
  if (typeof value === 'function') { try { value = value(); } catch { return undefined; } }
  if (value === undefined || value === null) return undefined;
  return _types.get(input.type)?.normalize(value, input.spec);
}
/** What an input is with nothing wired into it: its own value, else its base; undefined for neither. */
const _unwired = (targetId, input) => _ownValue(targetId, input) ?? _baseValue(input);

/** A wire's value at its level: that much of the way from what the input is unwired (or its type at rest). */
function _atLevel(targetId, input, value, level) {
  const type = _types.get(input.type);
  if (level >= 100 || !type?.mix) return value;
  let from = _unwired(targetId, input);
  if (from === undefined && type.rest) { try { from = type.normalize(type.rest(input.spec), input.spec); } catch { from = undefined; } }
  if (from === undefined || from === null) return value;
  try { return type.normalize(type.mix(from, value, level / 100, input.spec), input.spec) ?? value; } catch { return value; }
}

function _resolve(targetId, name) {
  const input = _targets.get(targetId)?.inputs.get(name) || null;
  const link = bindingsState.links.find(item => item.target === targetId && item.input === name);
  if (link) {
    const value = _sourceValue(link.source);
    if (value !== undefined) {
      // A target not here now (a panel not loaded): the wire's level from its kind's rest, as one that's here would
      // be (since 28 Oct a glass's level is the whole of its surface's opacity).
      if (!input) return _atLevel(targetId, { name, type: _sources.get(link.source)?.type, spec: undefined }, value, link.level ?? 100);
      if (_sources.get(link.source)?.type === input.type) {
        const fitted = _types.get(input.type)?.normalize(value, input.spec);
        if (fitted !== undefined) return _atLevel(targetId, input, fitted, link.level ?? 100);
      }
    }
  }
  if (!input) return null;
  return _unwired(targetId, input) ?? null;
}

/** What `input` of `target` is now: the wired source's value at the wire's level, else its own, else its base; null for none. */
export const valueOf = (target, input) => _resolve(target, input);

/** Whether a wire's value is what `input` is now (a source there, of a value the input takes). */
export function isDriven(target, input) {
  const source = sourceOf(target, input);
  if (!source || _sourceValue(source) === undefined) return false;
  const record = _targets.get(target)?.inputs.get(input);
  return !record || (_sources.get(source).type === record.type && _types.get(record.type)?.normalize(_sourceValue(source), record.spec) !== undefined);
}

/** Its own value set (the setting's control): its owner's set(), else kept here. Returns the value taken, or null. */
export function setOwnValue(target, input, value) {
  const record = _targets.get(target)?.inputs.get(input);
  const type = record && _types.get(record.type);
  if (!type) return null;
  const clean = type.normalize(value, record.spec);
  if (clean === undefined) return null;
  if (record.set) record.set(clean);
  else {
    const port = portOf(target, input);
    if (JSON.stringify(bindingsState.values[port]) !== JSON.stringify(clean)) {
      if (!Object.hasOwn(bindingsState.values, port) && Object.keys(bindingsState.values).length >= MAX_VALUES) return null;
      bindingsState.values = { ...bindingsState.values, [port]: clean };
      scheduleSave();
    }
  }
  _valuesChanged();
  return clean;
}
/** An owner's own value changed (one it keeps: get, set): what follows it hears. */
export const inputChanged = () => _valuesChanged();

/** `fn(value)` as what `input` of `target` is changes (`immediate`: now too). Returns its stop. */
export function watchInput(target, input, fn, { immediate = false } = {}) {
  const value = valueOf(target, input);
  const watcher = { target, input, fn, last: JSON.stringify(value) };
  _watchers.add(watcher);
  if (immediate) { try { fn(value); } catch (error) { console.warn('[bindings] a watcher failed:', error?.message); } }
  return () => _watchers.delete(watcher);
}
/** Called as any value may have changed (a source's, an input's own, a wire). Returns its stop. */
export function onValuesChange(listener) {
  _valueListeners.add(listener);
  return () => _valueListeners.delete(listener);
}

/** CSS's name for a target's input: 'panel:notes', 'glass' → '--panel-notes-glass'. */
export const cssName = (target, input) => `--${`${target}-${input}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;
/**
 * The custom properties an input's value makes, by its type ({ '--wallpaper-blur': '12px' }): its `css` names them
 * (true: '--<target>-<input>'), or `names` does. {} for none.
 */
export function cssOfInput(target, input, names = null) {
  const record = _targets.get(target)?.inputs.get(input);
  const type = record && _types.get(record.type);
  const as = names ?? (record?.css === true ? cssName(target, input) : record?.css);
  if (!type?.css || !as) return {};
  try { return type.css(valueOf(target, input), as, record.spec, { target, input }) || {}; } catch { return {}; }
}
/** Every registered input's CSS that declares some: what Atmos's page sets on <html> (`frames`: only those frames get too). */
export function cssOfTargets({ frames = false } = {}) {
  const out = {};
  for (const [id, target] of _targets) {
    for (const input of target.inputs.values()) if (input.css && (!frames || input.frames)) Object.assign(out, cssOfInput(id, input.name));
  }
  return out;
}

// ── Wiring ─────────────────────────────────────────────────────────────────

const _snapshot = () => ({ links: bindingsState.links, variables: bindingsState.variables });
const _linkKey = link => `${link.source}>${portOf(link.target, link.input)}`;
/**
 * A step back or forward: its wires and which variables there are; a variable's value is what it is now, and so is
 * a wire's level (a value too), where the wire's there either way.
 */
function _restore(snapshot) {
  const now = new Map(bindingsState.variables.map(variable => [variable.id, variable]));
  const levels = new Map(bindingsState.links.map(link => [_linkKey(link), link.level ?? 100]));
  bindingsState.links = snapshot.links.map(link => (levels.has(_linkKey(link)) ? _withLevel(link, levels.get(_linkKey(link))) : link));
  bindingsState.variables = snapshot.variables.map(variable => now.get(variable.id) ?? variable);
  _syncVariableSources();
}

function _commit({ links: nextLinks = bindingsState.links, variables: nextVariables = bindingsState.variables } = {}) {
  const normal = { links: normalizeLinks(nextLinks), variables: normalizeVariables(nextVariables) };
  if (JSON.stringify(normal) === JSON.stringify(_snapshot())) return false;
  _past.push(_snapshot());
  if (_past.length > HISTORY) _past.shift();
  _future.length = 0;
  bindingsState.links = normal.links;
  bindingsState.variables = normal.variables;
  _syncVariableSources();
  scheduleSave();
  _changed();
  return true;
}

/**
 * Wire `source` to `ref` (a target, or 'target#input'): only where it fits, at `level` (its own if it's wired there
 * already, else all of it). The input lets go of any other wire.
 */
export function bind(source, ref, { level } = {}) {
  const port = portFor(source, ref);
  if (!port) return false;
  const [target, input] = parsePort(port);
  const was = bindingsState.links.find(link => link.source === source && link.target === target && link.input === input);
  const link = _withLevel({ source, target, input }, level ?? was?.level ?? 100);
  return _commit({ links: [...bindingsState.links.filter(item => !(item.target === target && item.input === input)), link] });
}

/**
 * The wires into these inputs ('target#input') at `level` (0–100): a surface's glass on its inspector (look-inspector.js), one wire's or several at once.
 * A value, not a step to undo. Returns whether any changed.
 */
export function setLevel(ports, level) {
  if (typeof level !== 'number' || !Number.isFinite(level)) return false;
  const want = new Set((Array.isArray(ports) ? ports : [ports]).map(String));
  let changed = false;
  const next = bindingsState.links.map(link => {
    if (!want.has(portOf(link.target, link.input)) || !_types.get(_sources.get(link.source)?.type)?.mix) return link;
    if ((link.level ?? 100) === _level(level)) return link;
    changed = true;
    return _withLevel(link, level);
  });
  if (!changed) return false;
  bindingsState.links = next;
  scheduleSave();
  _valuesChanged();
  return true;
}

/** Whatever's wired into an input, taken off: it's its own again. */
export function unbindInput(target, input) {
  return _commit({ links: bindingsState.links.filter(link => !(link.target === target && link.input === input)) });
}

/**
 * `source` wired to exactly these (targets or 'target#input'), its other wires taken away: one change to undo.
 * Each must fit (portFor), or be one it's wired to already that isn't there now (a closed app's: kept while it's
 * listed). An input it goes into lets go of another wire.
 */
export function setLinksFrom(source, refs) {
  if (!_sources.has(source)) return false;
  const now = bindingsState.links.filter(link => link.source === source);
  const wanted = [];
  for (const ref of new Set(Array.isArray(refs) ? refs : [])) {
    const port = portFor(source, ref);
    if (port) { wanted.push(parsePort(port)); continue; }
    // Kept: one of its own to a target that isn't here now, named either way.
    const [target, input] = parsePort(ref);
    if (_targets.has(target)) continue;
    for (const link of now) if (link.target === target && (input === null || link.input === input)) wanted.push([link.target, link.input]);
  }
  const taken = new Set(wanted.map(([target, input]) => portOf(target, input)));
  const others = bindingsState.links.filter(link => link.source !== source && !taken.has(portOf(link.target, link.input)));
  // A wire it keeps keeps its level; a new one is all of it.
  const levels = new Map(now.map(link => [portOf(link.target, link.input), link.level ?? 100]));
  return _commit({ links: [...others, ...wanted.map(([target, input]) => _withLevel({ source, target, input }, levels.get(portOf(target, input)) ?? 100))] });
}

/**
 * Links kept as they come, without asking whether they fit (no target may be registered yet) and without a step
 * to undo: what was set before there were links for it (appearance.js, a panel's own opacity from before 19 Oct).
 */
export function adoptLinks(list) {
  const next = normalizeLinks([...bindingsState.links, ...(Array.isArray(list) ? list : [])]);
  if (next.length === bindingsState.links.length) return;
  bindingsState.links = next;
  scheduleSave();
  _changed();
}

/**
 * The wires and the variables replaced as they come, without a step to undo, and what inputs that are gone were
 * wired from (`former`): what was saved made into what is now (appearance.js, Atmos's glasses made one, 22 Oct).
 */
export function replaceWiring({ links: nextLinks = bindingsState.links, variables: nextVariables = bindingsState.variables, former } = {}) {
  bindingsState.links = normalizeLinks(nextLinks);
  bindingsState.variables = normalizeVariables(nextVariables);
  if (former !== undefined) bindingsState.former = normalizeFormer({ ...bindingsState.former, ...former });
  bindingsState.made = normalizeMade(bindingsState.made, bindingsState.variables);
  _syncVariableSources();
  scheduleSave();
  _changed();
}

export const canUndo = () => _past.length > 0;
export function undo() {
  if (!_past.length) return false;
  _future.push(_snapshot());
  _restore(_past.pop());
  scheduleSave();
  _changed();
  return true;
}
export function redo() {
  if (!_future.length) return false;
  _past.push(_snapshot());
  _restore(_future.pop());
  scheduleSave();
  _changed();
  return true;
}

/** Called as types, sources, targets, links or variables come and go. Returns its stop. */
export function onBindingsChange(listener) {
  _listeners.add(listener);
  return () => _listeners.delete(listener);
}

// ── Your variables ─────────────────────────────────────────────────────────

function _variableValue(variable) {
  const type = _types.get(variable.type);
  if (!type) return null;
  const spec = _cleanSpec(variable.type, variable.spec);
  let stored = variable.value;
  if (type.read) { try { stored = type.read(variable.value, { id: variable.id, spec }); } catch { stored = undefined; } }
  return type.normalize(stored, spec) ?? type.empty(spec);
}
function _syncVariableSources(state = bindingsState) {
  const wanted = new Map((state.variables || []).map(variable => [variable.id, variable]));
  for (const id of [..._variableSources]) {
    if (wanted.has(id)) continue;
    if (_sources.get(id)?.variable) _sources.delete(id);
    _variableSources.delete(id);
  }
  for (const [id, variable] of wanted) {
    if (_sources.has(id) && !_sources.get(id).variable) continue; // an id Atmos took for a source of its own
    const record = _sources.get(id) || {};
    Object.assign(record, {
      label: variable.label, type: variable.type, order: 0, group: 'variables', owner: null,
      raw: variable.spec, spec: _cleanSpec(variable.type, variable.spec), variable: true,
      value: () => {
        const now = bindingsState.variables.find(item => item.id === id);
        return now ? _variableValue(now) : null;
      },
    });
    _sources.set(id, record);
    _variableSources.add(id);
  }
}

function _variableView(variable) {
  return { id: variable.id, type: variable.type, label: variable.label, spec: _cleanSpec(variable.type, variable.spec),
    value: _variableValue(variable), stored: _plain(variable.value), targets: linksFrom(variable.id) };
}
/** Your variables (of `type`): [{ id, type, label, spec, value (as it reads now), stored, targets (inputs) }]. */
export const listVariables = (type = null) => bindingsState.variables.filter(variable => !type || variable.type === type).map(_variableView);
export function getVariable(id) {
  const variable = bindingsState.variables.find(item => item.id === id);
  return variable ? _variableView(variable) : null;
}

/** The next id for a variable of `type`: one more than any made before (bindingsState.made), never one in use. */
function _freeId(type) {
  let n = Math.max(bindingsState.made?.[type] || 0, bindingsState.variables.filter(variable => variable.type === type).length) + 1;
  while (bindingsState.variables.some(variable => variable.id === `${type}-${n}`) || _sources.has(`${type}-${n}`)) n++;
  return `${type}-${n}`;
}

/**
 * A variable of your own: of `type`, with its `value` and kind of value (`spec`), or `from` a setting (an input,
 * 'target#input': its kind of value and what it is now, and wired to it) or another variable (a copy). Returns
 * its id, or null (at the most there can be, or nothing of that type). A step to undo.
 */
export function addVariable(type, { label = null, value, spec, from = null } = {}) {
  if (bindingsState.variables.length >= MAX_VARIABLES) return null;
  let kind = type, own = spec ?? {}, start = value, name = label, wire = null;
  const original = from ? bindingsState.variables.find(variable => variable.id === from) : null;
  if (original) {
    kind = original.type; own = original.spec; start = original.value;
    name ??= `${original.label} (copy)`;
  } else if (from) {
    const [target, input] = parsePort(from);
    const record = _targets.get(target)?.inputs.get(input);
    if (!record) return null;
    kind = record.type;
    // A choice's options as they are now (a function isn't kept).
    own = kind === 'choice' ? { options: optionsOf(record.spec) } : { ...record.spec };
    start = valueOf(target, input);
    name ??= `${_targets.get(target).label} ${record.label.toLowerCase()}`;
    wire = { target, input };
  }
  const definition = _types.get(kind);
  if (!definition || !definition.variable) return null;
  const clean = _cleanSpec(kind, own);
  const id = _freeId(kind);
  const variable = {
    id, type: kind, label: (name || `${definition.label} ${id.split('-').pop()}`).slice(0, 40),
    spec: kind === 'choice' ? { options: optionsOf(clean) } : clean,
    value: start === undefined || start === null ? definition.empty(clean) : start,
  };
  const nextLinks = wire
    ? [...bindingsState.links.filter(link => !(link.target === wire.target && link.input === wire.input)), { source: id, ...wire }]
    : bindingsState.links;
  if (!_commit({ links: nextLinks, variables: [...bindingsState.variables, variable] })) return null;
  // Counted made (undone or removed, its id isn't given again).
  bindingsState.made = normalizeMade({ ...bindingsState.made, [kind]: Number(id.split('-').pop()) }, []);
  return id;
}

/** A variable changed: its name, its value (as it's kept: its type's), its kind of value. Not a step to undo. */
export function setVariable(id, { label, value, spec } = {}) {
  const index = bindingsState.variables.findIndex(variable => variable.id === id);
  if (index === -1) return false;
  const now = bindingsState.variables[index];
  const next = { ...now };
  if (typeof label === 'string' && label.trim()) next.label = label.trim().slice(0, 40);
  if (spec !== undefined) next.spec = now.type === 'choice' ? { options: optionsOf(_cleanSpec('choice', spec)) } : _cleanSpec(now.type, spec);
  if (value !== undefined) next.value = value;
  const [clean] = normalizeVariables([next]);
  if (!clean || JSON.stringify(clean) === JSON.stringify(now)) return false;
  bindingsState.variables = bindingsState.variables.map((variable, at) => (at === index ? clean : variable));
  scheduleSave();
  _syncVariableSources();
  if (clean.label !== now.label || JSON.stringify(clean.spec) !== JSON.stringify(now.spec)) _changed();
  else _valuesChanged();
  return true;
}

/** A variable gone, and its wires: what it went into is its own again. A step to undo. */
export function removeVariable(id) {
  if (!bindingsState.variables.some(variable => variable.id === id)) return false;
  return _commit({ links: bindingsState.links.filter(link => link.source !== id), variables: bindingsState.variables.filter(variable => variable.id !== id) });
}

/**
 * Variables kept as they come, without a step to undo: what Atmos had before there were variables for it
 * (appearance.js, the glasses it kept itself until 22 Oct). One whose id is taken is left out.
 */
export function adoptVariables(list) {
  const fresh = normalizeVariables(list).filter(variable => !bindingsState.variables.some(item => item.id === variable.id));
  if (!fresh.length) return;
  bindingsState.variables = normalizeVariables([...bindingsState.variables, ...fresh]);
  _syncVariableSources();
  scheduleSave();
  _changed();
}

_syncVariableSources();
