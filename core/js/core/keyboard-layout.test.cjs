'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readXkbList, createKeyboardLayout } = require('./keyboard-layout.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

// A few lines of xkeyboard-config's evdev.lst, as written there.
const EVDEV = `! model
  pc105           Generic 105-key PC
! layout
  us              English (US)
  gb              English (UK)
  de              German
  ru              Russian
  custom          A user-defined custom Layout
  Bad"Name        Not a layout
! variant
  dvorak          us: English (Dvorak)
  alt-intl        us: English (US, intl., with dead keys)
  extd            gb: English (UK, extended, with Win keys)
  nodeadkeys      de: German (no dead keys)
  x"y             de: Not a variant
! option
  grp                  Switching to another layout
  grp:alt_shift_toggle Alt+Shift
`;

function setup({ display = null, env = {} } = {}) {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-keyboard-'));
  const rules = path.join(root, 'evdev.lst');
  fs.writeFileSync(rules, EVDEV);
  const file = path.join(root, 'atmos', 'display.conf');
  if (display !== null) { fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, display); }
  const ran = [];
  const keyboard = createKeyboardLayout({ rules, file, env, run: async (program, args) => { ran.push([path.basename(program), ...args]); return { code: 0, stdout: 'ok', stderr: '' }; } });
  return { keyboard, ran, file, env };
}

test('xkeyboard-config\'s list: the layouts by description, each layout\'s variants; odd names left out', () => {
  const { layouts, variants } = readXkbList(EVDEV);
  assert.deepEqual(layouts.map(item => item.name), ['gb', 'us', 'de', 'ru'], '"custom" left out');
  assert.deepEqual(layouts[0], { name: 'gb', description: 'English (UK)' });
  assert.deepEqual(variants.us.map(item => item.name), ['dvorak', 'alt-intl']);
  assert.deepEqual(variants.de, [{ name: 'nodeadkeys', description: 'German (no dead keys)' }]);
  assert.equal(variants.pc105, undefined, 'models aren\'t variants');
});

test('nothing chosen: what the session started with (the system\'s), else us', () => {
  assert.deepEqual((({ layout, variant, chosen }) => ({ layout, variant, chosen }))(setup({ env: { XKB_DEFAULT_LAYOUT: 'gb' } }).keyboard.get()), { layout: 'gb', variant: '', chosen: false });
  assert.equal(setup({ env: { XKB_DEFAULT_LAYOUT: 'ru,us', XKB_DEFAULT_VARIANT: ',' } }).keyboard.get().layout, 'ru,us', 'two layouts, as the system has them');
  assert.equal(setup({ env: {} }).keyboard.get().layout, 'us');
  assert.equal(setup({ env: { XKB_DEFAULT_LAYOUT: 'gb"' } }).keyboard.get().layout, 'us');
  const { keyboard } = setup({ display: 'scale 1.25\nkeyboard-layout de\nkeyboard-variant nodeadkeys\n', env: { XKB_DEFAULT_LAYOUT: 'gb' } });
  assert.deepEqual((({ layout, variant, chosen }) => ({ layout, variant, chosen }))(keyboard.get()), { layout: 'de', variant: 'nodeadkeys', chosen: true }, 'as Settings saved');
});

test('chosen: Hyprland told, the apps Atmos starts after, saved for the next login with the rest', async () => {
  const { keyboard, ran, file, env } = setup({ display: 'scale 1.25\n', env: { XKB_DEFAULT_LAYOUT: 'gb', XKB_DEFAULT_VARIANT: 'extd', XKB_DEFAULT_OPTIONS: 'grp:alt_shift_toggle' } });
  assert.deepEqual(await keyboard.set({ layout: 'us', variant: 'dvorak' }), { layout: 'us', variant: 'dvorak', applied: { hyprland: true } });
  assert.deepEqual(ran, [['hyprctl', 'eval', 'hl.config({ input = { kb_layout = "us", kb_variant = "dvorak" } })']]);
  assert.deepEqual([env.XKB_DEFAULT_LAYOUT, env.XKB_DEFAULT_VARIANT, env.XKB_DEFAULT_OPTIONS], ['us', 'dvorak', 'grp:alt_shift_toggle'], 'the options stay the system\'s');
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.25\nkeyboard-layout us\nkeyboard-variant dvorak\n');
  await keyboard.set({ layout: 'gb' });
  assert.equal(env.XKB_DEFAULT_VARIANT, undefined, 'the layout\'s own: no variant');
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.25\nkeyboard-layout gb\n');
  assert.equal(keyboard.get().layout, 'gb');
});

test('Hyprland not taking it now: still saved for the next login, and said', async () => {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-keyboard-'));
  fs.writeFileSync(path.join(root, 'evdev.lst'), EVDEV);
  const keyboard = createKeyboardLayout({ rules: path.join(root, 'evdev.lst'), file: path.join(root, 'display.conf'), env: {}, run: async () => ({ code: 1, stdout: '', stderr: 'no' }) });
  assert.deepEqual((await keyboard.set({ layout: 'de' })).applied, { hyprland: false });
  assert.equal(fs.readFileSync(path.join(root, 'display.conf'), 'utf8'), 'keyboard-layout de\n');
});

test('a layout or variant not on xkeyboard-config\'s list, or another layout\'s variant: refused, nothing run or saved', async () => {
  const { keyboard, ran, file } = setup();
  for (const layout of ['xx', 'Bad"Name', 'ru,us', '', null, 42, '"; os.exit() --']) await assert.rejects(keyboard.set({ layout }), /No such keyboard layout/, String(layout));
  for (const variant of ['dvorak', 'x"y', 'nope', null]) await assert.rejects(keyboard.set({ layout: 'de', variant }), /No such variant/, String(variant));
  assert.deepEqual(ran, []);
  assert.equal(fs.existsSync(file), false);
});
