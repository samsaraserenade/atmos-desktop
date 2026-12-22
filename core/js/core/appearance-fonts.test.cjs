'use strict';
// Appearance's imported fonts (appearance.js): a font's name is its file's,
// so the stack Atmos applies (and the font picker puts in a style attribute)
// must hold it as one CSS string, whatever is in it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** appearance.js with its real font-list.js and escape-html.js; saving, colours and the picker stood in for. */
function loadAppearance(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-appearance-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'core'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const file of ['appearance.js', 'font-list.js', 'escape-html.js', 'surfaces.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  fs.writeFileSync(path.join(dir, 'persist.js'), [
    'export const registerCoreStateNamespace = (id, { defaults }) => structuredClone(defaults);',
    'export const scheduleSave = () => {};',
    'export const save = () => {};',
    'export const onStateLoaded = () => {};',
    'export const saveAsset = async () => false;',
    'export const loadAsset = async (key, fallback = null) => fallback;',
    'export const deleteAsset = async () => true;',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'core', 'semantic-colors.js'), 'export const getSemanticColors = () => ({}); export const setSemanticColor = () => {}; export const onSemanticColorChange = () => () => {}; export const provideSemanticColors = () => {}; export const semanticColorsChanged = () => {};');
  fs.writeFileSync(path.join(dir, 'core', 'font-picker.js'), 'export const mountFontPicker = () => ({ render() {} });');
  fs.writeFileSync(path.join(dir, 'core', 'colour-picker.js'), 'export const mountColourPicker = () => {};');
  const props = new Map();
  globalThis.window = {};
  globalThis.document = { documentElement: { style: { setProperty: (name, value) => props.set(name, value) }, dataset: {} }, fonts: { add() {} } };
  globalThis.FontFace = class { constructor(family) { this.family = family; } load() { return Promise.resolve(this); } };
  t.after(() => { delete globalThis.window; delete globalThis.document; delete globalThis.FontFace; });
  return import(pathToFileURL(path.join(dir, 'core', 'appearance.js')).href).then(module => ({ ...module, props }));
}

/** A CSS string at the start of `css`, read as CSS reads one: { value, rest }, or null for a bad string. */
function readCssString(css) {
  const quote = css[0];
  let value = '';
  for (let i = 1; i < css.length; i++) {
    const char = css[i];
    if (char === quote) return { value, rest: css.slice(i + 1) };
    if (char === '\n' || char === '\r' || char === '\f') return null;
    if (char !== '\\') { value += char; continue; }
    const hex = /^[0-9a-fA-F]{1,6}[ \t\n]?/.exec(css.slice(i + 1));
    if (hex) {
      value += String.fromCodePoint(parseInt(hex[0], 16));
      i += hex[0].length;
    } else {
      value += css[++i];
    }
  }
  return null;
}

test('an imported font\'s name is one CSS string, whatever its file was called', async t => {
  const { appearanceState, applyAppearance, setAppFont, props } = await loadAppearance(t);
  const names = [
    "Hershey's",
    'Roboto Flex[wght]',
    'C:\\fonts\\x',
    // V27: the backslash ate the escape of the quote after it, and what followed was CSS.
    "x\\'; } * { color: red } .y { a: 'z",
    // A line end ends a CSS string: what follows it would be read as CSS too.
    'a\n; color: red; x: \'',
    'tab\there\x7f',
  ];
  for (const label of names) {
    appearanceState.customFonts = [{ id: 'custom-x', label, dataUrl: 'data:font/ttf;base64,AA==' }];
    // The theme's font (27 Oct): the first time, a copy of Atmos Dark with it; then drawn again under its new name.
    setAppFont('custom-x');
    applyAppearance();
    const stack = props.get('--app-font-family');
    assert.deepEqual(readCssString(stack), { value: label, rest: ",'Segoe UI',sans-serif" }, JSON.stringify(label));
  }
  assert.equal(props.get('--app-font-family'), "'tab\\9 here\\7f ','Segoe UI',sans-serif");
});

/** appearance.js over a stand-in persist.js that keeps assets in a Map and lets the test hydrate and settle. */
async function loadWithAssets(t, { assets = new Map(), refuse = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-appearance-assets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'core'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const file of ['appearance.js', 'font-list.js', 'escape-html.js', 'surfaces.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  fs.writeFileSync(path.join(dir, 'persist.js'), [
    'export const hooks = { saves: 0, loaded: [] };',
    'export const registerCoreStateNamespace = (id, options) => { hooks.options = options; return structuredClone(options.defaults); };',
    'export const scheduleSave = () => { hooks.saves++; };',
    'export const save = () => { hooks.saves++; };',
    'export const onStateLoaded = fn => { hooks.loaded.push(fn); };',
    'export const saveAsset = async (key, value) => { if (globalThis.__refuse) return false; globalThis.__assets.set(key, value); return true; };',
    'export const loadAsset = async (key, fallback = null) => globalThis.__assets.get(key) ?? fallback;',
    'export const deleteAsset = async key => globalThis.__assets.delete(key);',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'core', 'semantic-colors.js'), 'export const getSemanticColors = () => ({}); export const setSemanticColor = () => {}; export const onSemanticColorChange = () => () => {}; export const provideSemanticColors = () => {}; export const semanticColorsChanged = () => {};');
  fs.writeFileSync(path.join(dir, 'core', 'font-picker.js'), 'export const mountFontPicker = () => ({ render() {} });');
  fs.writeFileSync(path.join(dir, 'core', 'colour-picker.js'), 'export const mountColourPicker = () => {};');
  const faces = [];
  globalThis.__assets = assets;
  globalThis.__refuse = refuse;
  globalThis.window = {};
  globalThis.document = { documentElement: { style: { setProperty() {} }, dataset: {} }, fonts: { add: face => faces.push(face), delete() {} } };
  globalThis.FontFace = class { constructor(family, source) { this.family = family; this.source = source; } load() { return Promise.resolve(this); } };
  globalThis.FileReader = class { readAsDataURL(file) { this.result = `data:font/ttf;base64,${file.base64}`; queueMicrotask(() => this.onload()); } };
  t.after(() => { for (const key of ['__assets', '__refuse', 'window', 'document', 'FontFace', 'FileReader']) delete globalThis[key]; });
  const appearance = await import(pathToFileURL(path.join(dir, 'core', 'appearance.js')).href);
  const { hooks } = await import(pathToFileURL(path.join(dir, 'persist.js')).href);
  const settle = async () => { for (const fn of hooks.loaded) fn(); await new Promise(resolve => setTimeout(resolve, 0)); };
  return { ...appearance, hooks, faces, settle, assets };
}

const FONT_URL = 'data:font/ttf;base64,AAAA';

test('a font saved in the shell state (before 21 Oct) moves to IndexedDB, and the state keeps only its id', async t => {
  const { appearanceState, hooks, settle, assets, faces, importedFontData } = await loadWithAssets(t);
  hooks.options.hydrate(appearanceState, { customFonts: [{ id: 'custom-a', label: 'A', dataUrl: FONT_URL }] });
  await settle();
  assert.equal(assets.get('app-font:custom-a'), FONT_URL);
  assert.deepEqual(appearanceState.customFonts, [{ id: 'custom-a', label: 'A', bytes: 3 }]);
  assert.ok(hooks.saves > 0, 'saved without the file');
  assert.ok(faces.some(face => face.source === `url(${FONT_URL})`), 'still drawn');
  assert.equal(await importedFontData('custom-a'), FONT_URL, 'frames still get it');
});

test('a font kept in IndexedDB is read back and drawn after a restart', async t => {
  const { appearanceState, hooks, settle, faces, importedFontData } = await loadWithAssets(t, { assets: new Map([['app-font:custom-b', FONT_URL]]) });
  hooks.options.hydrate(appearanceState, { customFonts: [{ id: 'custom-b', label: 'B', bytes: 3 }] });
  assert.equal(await importedFontData('custom-b'), FONT_URL);
  await settle();
  assert.ok(faces.some(face => face.family === 'B' && face.source === `url(${FONT_URL})`));
});

test('IndexedDB refusing the file keeps it in the state, as before', async t => {
  const { appearanceState, hooks, settle, assets } = await loadWithAssets(t, { refuse: true });
  hooks.options.hydrate(appearanceState, { customFonts: [{ id: 'custom-c', label: 'C', dataUrl: FONT_URL }] });
  await settle();
  assert.equal(assets.size, 0);
  assert.equal(appearanceState.customFonts[0].dataUrl, FONT_URL, 'nothing lost');
});

test('an imported font goes to IndexedDB, not the state', async t => {
  const { appearanceState, assets, importAppFont } = await loadWithAssets(t);
  const { id } = await importAppFont({ name: 'Mine.ttf', size: 3, base64: 'AAAA' });
  assert.equal(assets.get(`app-font:${id}`), FONT_URL);
  assert.deepEqual(appearanceState.customFonts, [{ id, label: 'Mine', bytes: 3 }]);
});
