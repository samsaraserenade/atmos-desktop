'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cursorThemeDirs, listCursorThemes, createCursorTheme } = require('./cursor-theme.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function themes() {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-cursors-'));
  const mine = path.join(root, 'local'), system = path.join(root, 'usr');
  for (const [dir, name] of [[mine, 'BreezeX-Dark'], [system, 'Adwaita'], [system, 'BreezeX-Dark']]) fs.mkdirSync(path.join(dir, name, 'cursors'), { recursive: true });
  fs.mkdirSync(path.join(system, 'hicolor', 'scalable'), { recursive: true }); // icons, not cursors
  fs.mkdirSync(path.join(system, '.hidden', 'cursors'), { recursive: true });
  return { root, dirs: [mine, path.join(root, 'none'), system], file: path.join(root, 'atmos', 'display.conf') };
}

test('cursor themes: yours, ~/.icons and the system\'s, each once, and XCursor\'s "default"; icon themes and odd names left out', () => {
  const { dirs } = themes();
  assert.deepEqual(listCursorThemes(dirs), ['Adwaita', 'BreezeX-Dark', 'default']);
  assert.deepEqual(cursorThemeDirs({ HOME: '/home/a' }), ['/home/a/.local/share/icons', '/home/a/.icons', '/usr/share/icons']);
  assert.deepEqual(cursorThemeDirs({ HOME: '/home/a', XDG_DATA_HOME: '/d' })[0], '/d/icons');
});

test('chosen: Hyprland told (its own arguments, no Lua), GTK told, the apps Atmos starts after, saved for the next login', async () => {
  const { dirs, file } = themes();
  const ran = [];
  const env = { XCURSOR_THEME: 'Adwaita', XCURSOR_SIZE: '24' };
  const cursor = createCursorTheme({ dirs, file, env, run: async (program, args) => { ran.push([path.basename(program), ...args]); return { code: 0, stdout: 'ok', stderr: '' }; } });
  assert.deepEqual(cursor.get(), { themes: ['Adwaita', 'BreezeX-Dark', 'default'], theme: 'Adwaita', size: 24, sizes: [24, 32, 40, 48], range: { min: 16, max: 128 } }, 'as the session started');
  const done = await cursor.set({ theme: 'BreezeX-Dark', size: 32 });
  assert.deepEqual(done, { theme: 'BreezeX-Dark', size: 32, applied: { hyprland: true, gtk: true } });
  assert.deepEqual(ran, [
    ['hyprctl', 'setcursor', 'BreezeX-Dark', '32'],
    ['gsettings', 'set', 'org.gnome.desktop.interface', 'cursor-theme', 'BreezeX-Dark'],
    ['gsettings', 'set', 'org.gnome.desktop.interface', 'cursor-size', '32'],
  ]);
  assert.deepEqual([env.XCURSOR_THEME, env.XCURSOR_SIZE], ['BreezeX-Dark', '32']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'cursor-theme BreezeX-Dark\ncursor-size 32\n');
  assert.equal(cursor.get().theme, 'BreezeX-Dark', 'as saved');
  await cursor.set({ size: 24 });
  assert.deepEqual(ran.at(-3), ['hyprctl', 'setcursor', 'BreezeX-Dark', '24'], 'the size alone: the theme kept');
});

test('nothing chosen yet (XCursor\'s default in use): the size alone can still be changed', async () => {
  const { dirs, file } = themes();
  const ran = [];
  const cursor = createCursorTheme({ dirs, file, env: {}, run: async (program, args) => { ran.push([path.basename(program), ...args]); return { code: 0, stdout: 'ok' }; } });
  assert.equal(cursor.get().theme, 'default');
  assert.deepEqual((await cursor.set({ size: 32 })).theme, 'default');
  assert.deepEqual(ran[0], ['hyprctl', 'setcursor', 'default', '32']);
});

test('a theme that isn\'t there, a name with a path, or a size out of range: refused, nothing run', async () => {
  const { dirs, file } = themes();
  const ran = [];
  const cursor = createCursorTheme({ dirs, file, env: {}, run: async (...args) => { ran.push(args); return { code: 0, stdout: 'ok' }; } });
  for (const theme of ['Nope', '../usr/Adwaita', 'hicolor', '.hidden', 'x\'; rm -rf']) await assert.rejects(cursor.set({ theme, size: 24 }), /No such cursor theme/, theme);
  for (const size of [15, 129, 24.5, NaN]) await assert.rejects(cursor.set({ theme: 'Adwaita', size }), /A cursor size is 16 to 128/, String(size));
  assert.deepEqual(ran, []);
  assert.equal(fs.existsSync(file), false);
});
