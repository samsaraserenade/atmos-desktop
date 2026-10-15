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
  for (const file of ['appearance.js', 'font-list.js', 'escape-html.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  fs.writeFileSync(path.join(dir, 'persist.js'), [
    'export const registerCoreStateNamespace = (id, { defaults }) => structuredClone(defaults);',
    'export const scheduleSave = () => {};',
    'export const onStateLoaded = () => {};',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'core', 'semantic-colors.js'), 'export const getSemanticColors = () => ({}); export const setSemanticColor = () => {}; export const onSemanticColorChange = () => () => {};');
  fs.writeFileSync(path.join(dir, 'core', 'font-picker.js'), 'export const mountFontPicker = () => ({ render() {} });');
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
  const { appearanceState, applyAppearance, props } = await loadAppearance(t);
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
    appearanceState.fontFamily = 'custom-x';
    applyAppearance();
    const stack = props.get('--app-font-family');
    assert.deepEqual(readCssString(stack), { value: label, rest: ",'Segoe UI',sans-serif" }, JSON.stringify(label));
  }
  assert.equal(props.get('--app-font-family'), "'tab\\9 here\\7f ','Segoe UI',sans-serif");
});
