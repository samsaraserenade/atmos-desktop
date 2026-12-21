'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileChooser, configText, desktopOf, MARK } = require('./files-chooser.cjs');
const { systemBin } = require('../../../js/core/system-bin.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

/** A config home and a system folder of the test's own; execFile recorded, never run. */
function setup({ installed = true, system = '[preferred]\ndefault=hyprland;gtk\norg.freedesktop.impl.portal.Secret=gnome-keyring\n' } = {}) {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-chooser-'));
  const configHome = path.join(root, 'config');
  const systemDir = path.join(root, 'system');
  fs.mkdirSync(systemDir, { recursive: true });
  if (system !== null) fs.writeFileSync(path.join(systemDir, 'hyprland-portals.conf'), system);
  const portalFile = path.join(root, 'atmos.portal');
  if (installed) fs.writeFileSync(portalFile, '[portal]\n');
  const ran = [];
  const execFile = (command, args, options, done) => { ran.push([command, ...args]); done(null); };
  const chooser = createFileChooser({ fs, execFile, configHome, env: { XDG_CURRENT_DESKTOP: 'Hyprland' }, systemDir, portalFile });
  return { chooser, ran, file: path.join(configHome, 'xdg-desktop-portal', 'hyprland-portals.conf'), configHome };
}

test('the config: the system\'s [preferred] kept, the FileChooser Atmos\'s then GTK\'s, marked', () => {
  const text = configText('[preferred]\ndefault=hyprland;gtk\norg.freedesktop.impl.portal.FileChooser=kde\n# comment\n[other]\nx=y\n');
  assert.ok(text.includes(MARK));
  const lines = text.split('\n').filter(line => line && !line.startsWith('#'));
  assert.deepEqual(lines, ['[preferred]', 'default=hyprland;gtk', 'org.freedesktop.impl.portal.FileChooser=atmos;gtk']);
  assert.ok(configText('').includes('default=gtk'), 'no system config: GTK\'s for the rest');
  assert.equal(desktopOf({ XDG_CURRENT_DESKTOP: 'Hyprland:wlroots' }), 'hyprland');
  assert.equal(desktopOf({ XDG_CURRENT_DESKTOP: '../x' }), null);
});

test('on: written (the system\'s lines kept), the portal started again; off: removed', async () => {
  const { chooser, ran, file } = setup();
  assert.deepEqual(await chooser.state(), { installed: true, on: false, foreign: false, desktop: 'hyprland' });
  const on = await chooser.set(true);
  assert.equal(on.on, true);
  assert.equal(on.restarted, true);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^org\.freedesktop\.impl\.portal\.Secret=gnome-keyring$/m);
  assert.match(text, /^org\.freedesktop\.impl\.portal\.FileChooser=atmos;gtk$/m);
  assert.deepEqual(ran, [[systemBin('systemctl'), '--user', 'try-restart', 'xdg-desktop-portal.service']], 'systemctl from the system\'s folders, never PATH');
  const off = await chooser.set(false);
  assert.equal(off.on, false);
  assert.equal(fs.existsSync(file), false);
});

test('a config of yours is left alone; not installed: refused', async () => {
  const { chooser, file } = setup();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '[preferred]\ndefault=kde\n');
  assert.equal((await chooser.state()).foreign, true);
  await assert.rejects(chooser.set(true), { code: 'EEXIST' });
  await chooser.set(false);
  assert.equal(fs.readFileSync(file, 'utf8'), '[preferred]\ndefault=kde\n', 'off never removes yours');
  const bare = setup({ installed: false });
  await assert.rejects(bare.chooser.set(true), { code: 'ENOENT' });
});
