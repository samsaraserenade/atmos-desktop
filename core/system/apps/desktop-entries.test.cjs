'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppCatalog, parseDesktopEntry, localised } = require('./desktop-entries.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

/** A home with its own apps, two system data folders, icons, and a bin folder for TryExec. */
function setup() {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-apps-'));
  const home = path.join(root, 'home');
  const user = path.join(home, '.local', 'share');
  const sys1 = path.join(root, 'usr-local-share');
  const sys2 = path.join(root, 'usr-share');
  const bin = path.join(root, 'bin');
  for (const dir of [path.join(user, 'applications', 'games'), path.join(sys1, 'applications'), path.join(sys2, 'applications', 'kde'), bin,
    path.join(user, 'icons', 'hicolor', '48x48', 'apps'), path.join(sys2, 'icons', 'hicolor', 'scalable', 'apps')]) fs.mkdirSync(dir, { recursive: true });
  const app = (dir, name, lines) => fs.writeFileSync(path.join(dir, name), ['[Desktop Entry]', ...lines].join('\n'));
  fs.writeFileSync(path.join(bin, 'steam'), '#!/bin/sh\n', { mode: 0o755 });
  app(path.join(sys2, 'applications'), 'steam.desktop', ['Type=Application', 'Name=Steam', 'Name[de]=Steam DE', 'GenericName=Game launcher', 'Keywords=games;valve;', 'Icon=steam', 'Exec=/usr/bin/steam %U', 'TryExec=steam']);
  app(path.join(user, 'applications'), 'Momentum Mod Playtest.desktop', ['Type=Application', 'Name=Momentum Mod Playtest', 'Icon=steam_icon_2416620', 'Exec=steam steam://rungameid/2416620']);
  app(path.join(user, 'applications', 'games'), 'quake.desktop', ['Type=Application', 'Name=Quake\\sIII', 'Comment=First-person shooter', 'Exec=quake3']);
  app(path.join(sys2, 'applications', 'kde'), 'dolphin.desktop', ['Type=Application', 'Name=Dolphin', 'Icon=/opt/icons/does-not-exist.png', 'Exec=dolphin']);
  // Not listed, each for its reason.
  app(path.join(sys2, 'applications'), 'hidden-by-user.desktop', ['Type=Application', 'Name=Shadowed', 'Exec=x']);
  app(path.join(user, 'applications'), 'hidden-by-user.desktop', ['Type=Application', 'Name=Gone', 'Exec=x', 'Hidden=true']);
  app(path.join(sys1, 'applications'), 'nodisplay.desktop', ['Type=Application', 'Name=NoDisplay', 'Exec=x', 'NoDisplay=true']);
  app(path.join(sys1, 'applications'), 'gnome-only.desktop', ['Type=Application', 'Name=GNOME only', 'Exec=x', 'OnlyShowIn=GNOME;']);
  app(path.join(sys1, 'applications'), 'not-here.desktop', ['Type=Application', 'Name=Not on Hyprland', 'Exec=x', 'NotShowIn=Hyprland;KDE;']);
  app(path.join(sys1, 'applications'), 'missing-tryexec.desktop', ['Type=Application', 'Name=Missing', 'Exec=x', 'TryExec=not-installed-anywhere']);
  app(path.join(sys1, 'applications'), 'terminal.desktop', ['Type=Application', 'Name=htop', 'Exec=htop', 'Terminal=true']);
  app(path.join(sys1, 'applications'), 'link.desktop', ['Type=Link', 'Name=A link', 'URL=https://example.com']);
  app(path.join(sys1, 'applications'), 'no-exec.desktop', ['Type=Application', 'Name=No Exec']);
  app(path.join(sys1, 'applications'), "bad'id.desktop", ['Type=Application', 'Name=Bad id', 'Exec=x']);
  fs.writeFileSync(path.join(sys1, 'applications', 'huge.desktop'), `[Desktop Entry]\nType=Application\nName=Huge\nExec=x\n#${'x'.repeat(70 * 1024)}`);
  fs.writeFileSync(path.join(user, 'icons', 'hicolor', '48x48', 'apps', 'steam_icon_2416620.png'), PNG);
  fs.writeFileSync(path.join(sys2, 'icons', 'hicolor', 'scalable', 'apps', 'steam.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const env = { HOME: home, XDG_DATA_DIRS: `${sys1}:${sys2}`, XDG_CURRENT_DESKTOP: 'Hyprland', PATH: bin, LANG: 'en_GB.UTF-8' };
  return { root, home, user, sys1, sys2, bin, env, catalog: createAppCatalog({ env, pixmapDirs: [] }) };
}

test('the installed apps: by name, the user\'s first, ids from the path, names unescaped', () => {
  const { catalog } = setup();
  const apps = catalog.list();
  assert.deepEqual(apps.map(app => `${app.id}=${app.name}`), [
    'kde-dolphin.desktop=Dolphin', 'Momentum Mod Playtest.desktop=Momentum Mod Playtest', 'games-quake.desktop=Quake III', 'steam.desktop=Steam',
  ]);
  const steam = apps.find(app => app.id === 'steam.desktop');
  assert.equal(steam.generic, 'Game launcher');
  assert.deepEqual(steam.keywords, ['games', 'valve']);
  assert.equal(apps.find(app => app.id === 'games-quake.desktop').generic, 'First-person shooter', 'the comment when there is no generic name');
  assert.equal(catalog.has('steam.desktop'), true);
  for (const id of ['hidden-by-user.desktop', 'nodisplay.desktop', 'gnome-only.desktop', 'not-here.desktop', 'missing-tryexec.desktop', 'terminal.desktop', 'link.desktop', 'no-exec.desktop', "bad'id.desktop", 'huge.desktop', '../steam.desktop', null]) {
    assert.equal(catalog.has(id), false, String(id));
  }
});

test('a large icon is used when it is the only one, never before a smaller one, and past 1 MB not at all', () => {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-apps-icons-'));
  const share = path.join(root, 'share'), pixmaps = path.join(root, 'pixmaps'), themed = path.join(share, 'icons', 'hicolor', '256x256', 'apps');
  for (const dir of [path.join(share, 'applications'), pixmaps, themed]) fs.mkdirSync(dir, { recursive: true });
  const png = size => Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]);
  for (const name of ['only', 'both', 'huge']) fs.writeFileSync(path.join(share, 'applications', `${name}.desktop`), `[Desktop Entry]\nType=Application\nName=${name}\nExec=/bin/true\nIcon=${name}\n`);
  fs.writeFileSync(path.join(pixmaps, 'only.png'), png(440 * 1024));
  fs.writeFileSync(path.join(themed, 'both.png'), png(440 * 1024));
  fs.writeFileSync(path.join(pixmaps, 'both.png'), PNG);
  fs.writeFileSync(path.join(pixmaps, 'huge.png'), png(1024 * 1024 + 1));
  const apps = createAppCatalog({ env: { HOME: path.join(root, 'home'), XDG_DATA_DIRS: share, PATH: '' }, pixmapDirs: [pixmaps] }).list();
  const icon = name => apps.find(app => app.id === `${name}.desktop`).icon;
  assert.ok(icon('only').length > 440 * 1024);
  assert.equal(icon('both'), `data:image/png;base64,${PNG.toString('base64')}`);
  assert.ok(!icon('huge'));
});

test('icons: hicolor in the user\'s folder and the system\'s, as data: URLs; a missing one none', () => {
  const { catalog } = setup();
  const apps = Object.fromEntries(catalog.list().map(app => [app.id, app]));
  assert.match(apps['Momentum Mod Playtest.desktop'].icon, /^data:image\/png;base64,iVBORw0KGgo/);
  assert.match(apps['steam.desktop'].icon, /^data:image\/svg\+xml;base64,/, 'an SVG, shown as an <img> (which never runs its script)');
  assert.equal(apps['kde-dolphin.desktop'].icon, null);
  assert.equal(apps['games-quake.desktop'].icon, null);
});

test('an icon that isn\'t what its name says, or too big, isn\'t used', () => {
  const { env, user, sys2 } = setup();
  fs.writeFileSync(path.join(user, 'icons', 'hicolor', '48x48', 'apps', 'steam_icon_2416620.png'), 'not a png at all');
  fs.writeFileSync(path.join(sys2, 'icons', 'hicolor', 'scalable', 'apps', 'steam.svg'), Buffer.alloc(300 * 1024, 32));
  const apps = Object.fromEntries(createAppCatalog({ env, pixmapDirs: [] }).list().map(app => [app.id, app]));
  assert.equal(apps['Momentum Mod Playtest.desktop'].icon, null, 'a .png that isn\'t a PNG');
  assert.equal(apps['steam.desktop'].icon, null, 'an icon past the size limit');
});

test('the language\'s name first (Name[de_DE], Name[de], Name)', () => {
  const entry = parseDesktopEntry('[Desktop Entry]\nName=Files\nName[de]=Dateien\nName[pt_BR]=Arquivos\n[Desktop Action new]\nName=New window');
  assert.equal(localised(entry, 'Name', 'de_DE.UTF-8'), 'Dateien');
  assert.equal(localised(entry, 'Name', 'pt_BR.UTF-8'), 'Arquivos');
  assert.equal(localised(entry, 'Name', 'en_GB.UTF-8'), 'Files');
  assert.equal(entry['Name'], 'Files', 'only the [Desktop Entry] group');
});

test('read again when an app is installed', () => {
  const { catalog, sys1 } = setup();
  assert.equal(catalog.has('new.desktop'), false);
  fs.writeFileSync(path.join(sys1, 'applications', 'new.desktop'), '[Desktop Entry]\nType=Application\nName=New\nExec=new\n');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(sys1, 'applications'), later, later);
  assert.equal(catalog.has('new.desktop'), true);
});

test('old, it answers as it is and is read again a moment later, once; `look` false looks at no folder', () => {
  const { env, user } = setup();
  let time = 0, stats = 0;
  const timers = [];
  const fsImpl = { ...fs, statSync: (...args) => { stats += 1; return fs.statSync(...args); } };
  const catalog = createAppCatalog({ env, fsImpl, pixmapDirs: [], now: () => time, setTimer: fn => { timers.push(fn); return null; } });
  // An app in a sub-folder: the folder looked at doesn't change with it.
  const file = path.join(user, 'applications', 'games', 'quake.desktop');
  assert.equal(catalog.appFor('games-quake').name, 'Quake III');
  fs.writeFileSync(file, '[Desktop Entry]\nType=Application\nName=Quake 3\nExec=quake3\n');
  time = 61_000;
  assert.equal(catalog.appFor('games-quake').name, 'Quake III', 'not waited for');
  timers.splice(0).forEach(fn => fn());
  assert.equal(catalog.appFor('games-quake').name, 'Quake 3', 'read again after');
  assert.equal(timers.length, 0, 'and not again for another minute');
  stats = 0;
  assert.equal(catalog.appFor('games-quake', { look: false }).name, 'Quake 3');
  assert.equal(stats, 0);
});

test('a window\'s icon from its class: StartupWMClass, the desktop file\'s name, a Proton game\'s Steam icon', () => {
  const { catalog, sys2, user } = setup();
  fs.writeFileSync(path.join(sys2, 'applications', 'org.mozilla.firefox.desktop'), '[Desktop Entry]\nType=Application\nName=Firefox\nExec=firefox\nIcon=steam\nStartupWMClass=firefox\n');
  fs.writeFileSync(path.join(user, 'icons', 'hicolor', '48x48', 'apps', 'steam_icon_669270.png'), PNG);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(sys2, 'applications'), later, later);
  assert.match((catalog.appFor('steam')?.icon ?? null), /^data:image\/svg\+xml/, 'steam.desktop');
  assert.match((catalog.appFor('Steam')?.icon ?? null), /^data:image\/svg\+xml/, 'any case');
  assert.match((catalog.appFor('firefox')?.icon ?? null), /^data:image/, 'by StartupWMClass');
  assert.match((catalog.appFor('dolphin')?.icon ?? null) || 'none', /none/, 'kde-dolphin has no icon of its own here');
  assert.match((catalog.appFor('steam_app_669270')?.icon ?? null), /^data:image\/png/, 'a Proton game: Steam\'s icon for it');
  assert.equal((catalog.appFor('steam_app_0')?.icon ?? null), null);
  assert.deepEqual(Object.keys(catalog.appFor('steam')), ['name', 'icon', 'id']);
  assert.equal(catalog.appFor('steam').id, 'steam.desktop', 'its desktop file, to start it by');
  assert.equal(typeof catalog.appFor('steam').name, 'string', 'the app\'s own name, for a group of its windows');
  assert.equal(catalog.appFor('steam_app_669270').name, null, 'a game: its window\'s title names it');
  assert.equal(catalog.appFor('steam_app_669270').id, null, 'and nothing to start it by');
  assert.equal(catalog.appFor('no-such-app'), null);
  for (const bad of ['', null, 42, '../steam', 'x'.repeat(300)]) assert.equal((catalog.appFor(bad)?.icon ?? null), null, String(bad));
});

test('a native Steam game (its own class, not steam_app_<id>): found by its process\'s SteamAppId, Steam\'s shortcut naming it', () => {
  const { env } = setup();
  const environ = { 4242: 'HOME=/h\0SteamAppId=2416620\0SteamGameId=2416620\0', 4343: 'SteamAppId=0\0', 4444: 'PATH=/bin\0' };
  const fsImpl = { ...fs, readFileSync(file, ...rest) {
    const pid = /^\/proc\/(\d+)\/environ$/.exec(String(file));
    if (pid) { if (environ[pid[1]] === undefined) throw new Error('ENOENT'); return environ[pid[1]]; }
    return fs.readFileSync(file, ...rest);
  } };
  const catalog = createAppCatalog({ env, fsImpl, pixmapDirs: [] });
  assert.equal(catalog.appFor('momentum'), null, 'its class names no app');
  const game = catalog.appFor('momentum', { pid: 4242 });
  assert.equal(game.name, 'Momentum Mod Playtest');
  assert.equal(game.id, 'Momentum Mod Playtest.desktop', 'Steam\'s shortcut, to start it by');
  assert.match(game.icon, /^data:image\/png/);
  assert.equal(catalog.appFor('steam_app_2416620').id, 'Momentum Mod Playtest.desktop', 'a Proton game with a shortcut is named by it too');
  assert.equal(catalog.appFor('momentum', { pid: 4343 }), null, 'SteamAppId=0 (a non-Steam shortcut) is no game');
  assert.equal(catalog.appFor('momentum', { pid: 4444 }), null, 'not started by Steam');
  assert.equal(catalog.appFor('momentum', { pid: 99999 }), null, 'a process gone');
  assert.equal(catalog.appFor('steam', { pid: 4242 }).id, 'steam.desktop', 'a class that names an app is that app');
});

test('execFor: an app\'s Exec as written (unescaped), whatever else it says; none for a hidden or missing one', () => {
  const { catalog } = setup();
  assert.equal(catalog.execFor('steam.desktop'), '/usr/bin/steam %U');
  assert.equal(catalog.execFor('terminal.desktop'), 'htop');
  assert.equal(catalog.execFor('nodisplay.desktop'), 'x');
  assert.equal(catalog.execFor('hidden-by-user.desktop'), null);
  assert.equal(catalog.execFor('huge.desktop'), null);
  assert.equal(catalog.execFor('no-exec.desktop'), null);
  assert.equal(catalog.execFor('../evil.desktop'), null);
});

test('the webcam test tools ffmpeg brings aren\'t listed, unless the user has their own file for one', () => {
  const { catalog, sys2, user } = setup();
  const text = '[Desktop Entry]\nType=Application\nName=Qt V4L2\nExec=qv4l2\n';
  const later = new Date(Date.now() + 5000);
  for (const id of ['qv4l2.desktop', 'qvidcap.desktop']) fs.writeFileSync(path.join(sys2, 'applications', id), text);
  fs.utimesSync(path.join(sys2, 'applications'), later, later);
  assert.equal(catalog.has('qv4l2.desktop'), false);
  assert.equal(catalog.has('qvidcap.desktop'), false);
  fs.writeFileSync(path.join(user, 'applications', 'qv4l2.desktop'), text);
  fs.utimesSync(path.join(user, 'applications'), later, later);
  assert.equal(catalog.has('qv4l2.desktop'), true);
  assert.equal(catalog.has('qvidcap.desktop'), false);
});
