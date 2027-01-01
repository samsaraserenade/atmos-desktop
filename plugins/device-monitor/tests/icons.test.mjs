import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { createIcons, parseEntry } = createRequire(import.meta.url)('../icons.cjs');

test('what a .desktop file starts, and its icon: its own entry, not an action\u2019s', () => {
  assert.deepEqual(parseEntry('[Desktop Entry]\nExec=env A=1 "/opt/my app/paint" %U\nIcon=paint\n[Desktop Action new]\nExec=other\nIcon=other\n'), { program: 'paint', icon: 'paint' });
  assert.deepEqual(parseEntry(''), { program: '', icon: '' });
});

test('an app\u2019s from its .desktop file, a plugin\u2019s its own, and none for the rest', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-icons-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true }); fs.writeFileSync(path.join(home, file), text); };
  write('share/applications/paint.desktop', '[Desktop Entry]\nExec=/usr/bin/paint %U\nIcon=paint\n');
  write('share/icons/hicolor/48x48/apps/paint.png', 'png');
  write('share/applications/A Game.desktop', '[Desktop Entry]\nExec=steam steam://rungameid/240\nIcon=steam_icon_240\n');
  write('share/applications/steam.desktop', '[Desktop Entry]\nExec=/usr/bin/steam %U\nIcon=steam\n');
  write('share/icons/hicolor/48x48/apps/steam.png', 'steam');
  write('share/icons/hicolor/32x32/apps/steam_icon_240.png', 'game');
  write('proc/7/environ', 'HOME=/x\0SteamAppId=240\0A=1');
  write('proc/8/environ', 'HOME=/x\0SteamAppId=0\0');
  write('plugins/sky/extension.json', '{"displayName":"Weather","icon":"icon.svg"}');
  write('plugins/sky/icon.svg', '<svg/>');
  write('plugins/coin/extension.json', '{"displayName":"Coin","contributes":{"panel":{"icon":"art/coin.svg"}}}');
  write('plugins/coin/art/coin.svg', '<svg/>');
  write('plugins/out/extension.json', '{"displayName":"Out","icon":"../sky/icon.svg"}');
  const iconOf = createIcons({ plugins: [path.join(home, 'plugins')], env: { HOME: home, XDG_DATA_HOME: path.join(home, 'share'), XDG_DATA_DIRS: path.join(home, 'none') }, proc: path.join(home, 'proc') });
  const png = text => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;
  assert.equal(iconOf({ group: 'app', name: 'steam', program: '/x/steam', pid: 8 }).src, png('steam'), 'Steam\u2019s own, not a game\u2019s it starts');
  assert.equal(iconOf({ group: 'app', name: 'hl2', program: '/x/hl2', pid: 7 }).src, png('game'), 'a game\u2019s, by its number');
  assert.deepEqual(iconOf({ group: 'app', name: 'Paint', program: '/usr/lib/paint/paint' }), { src: `data:image/png;base64,${Buffer.from('png').toString('base64')}`, mono: false });
  assert.deepEqual(iconOf({ group: 'extension', name: 'Weather' }), { src: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`, mono: true });
  assert.equal(iconOf({ group: 'extension', name: 'Coin' }).mono, true, 'its window\u2019s, where it names one there');
  assert.equal(iconOf({ group: 'extension', name: 'Out' }), null, 'a plugin\u2019s own folder only');
  assert.equal(iconOf({ group: 'app', name: 'bash', program: '/usr/bin/bash' }), null);
  assert.equal(iconOf({ group: 'atmos', name: 'paint', program: 'paint' }), null);
});
