const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const coreDir = __dirname;
const appDir = path.resolve(coreDir, '..');

function tempModules(files) {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-core-test-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const [source, destination = source] of files.map(file => Array.isArray(file) ? file : [file])) {
    fs.mkdirSync(path.dirname(path.join(dir, destination)), { recursive: true });
    fs.copyFileSync(path.join(appDir, source), path.join(dir, destination));
  }
  return {
    dir,
    import(file) {
      return import(`${pathToFileURL(path.join(dir, file)).href}?run=${Date.now()}-${Math.random()}`);
    },
  };
}

test('capability contracts accept legacy extensions and reject unmet requirements', async () => {
  const modules = tempModules(['core/capabilities.js']);
  const capabilities = await modules.import('core/capabilities.js');
  assert.equal(capabilities.checkExtensionCompatibility({}).compatible, true);
  assert.equal(capabilities.hasCapability('extensions.frames', 3), true);
  assert.equal(capabilities.hasCapability('panel.immediate-state'), false);
  assert.equal(capabilities.hasCapability('settings.appearance-contributions'), true);
  // The eight nothing required went with SDK 1.0.
  assert.equal(capabilities.hasCapability('panel.pass-through'), false);
  assert.equal(capabilities.hasCapability('sidebar.resizable-sections'), false);
  assert.equal(capabilities.checkExtensionCompatibility({ apiVersion: 999 }).compatible, false);
  assert.equal(capabilities.checkExtensionCompatibility({ requires: ['missing.feature'] }).compatible, false);
});

test('namespaced events isolate extensions and abort with their lifecycle signal', async () => {
  const modules = tempModules(['core/events.js']);
  const events = await modules.import('core/events.js');
  const controller = new AbortController();
  const alpha = events.createEventScope('alpha', { signal: controller.signal });
  const beta = events.createEventScope('beta');
  const seen = [];
  alpha.on('changed', value => seen.push(`alpha:${value}`));
  beta.on('changed', value => seen.push(`beta:${value}`));
  alpha.emit('changed', 1);
  controller.abort();
  alpha.emit('changed', 2);
  beta.emit('changed', 3);
  assert.deepEqual(seen, ['alpha:1', 'beta:3']);
  assert.equal(events.listenerCount('alpha:changed'), 0);
});

test('renderer capabilities are optional, exclusive, observable, and revocable', async () => {
  const modules = tempModules(['core/renderer-capabilities.js']);
  const capabilities = await modules.import('core/renderer-capabilities.js');
  const seen = [];
  const unsubscribe = capabilities.onCapabilityChange('visual.background', value => seen.push(value));
  const api = { getState: () => ({}) };
  const revoke = capabilities.provideCapability('visual.background', api, { owner: 'background' });
  assert.equal(capabilities.getCapability('visual.background'), api);
  assert.throws(() => capabilities.provideCapability('visual.background', {}), /already provided/);
  revoke();
  unsubscribe();
  assert.deepEqual(seen, [null, api, null]);
});

test('lifecycle scopes clean listeners and protect core context fields', async () => {
  const modules = tempModules([
    'core/events.js', 'core/capabilities.js', 'core/lifecycle.js',
  ]);
  const { createLifecycleScope } = await modules.import('core/lifecycle.js');
  const target = new EventTarget();
  let calls = 0;
  const scope = createLifecycleScope('music', 'panel', { id: 'spoofed', custom: 42 });
  scope.context.listen(target, 'ping', () => calls++);
  target.dispatchEvent(new Event('ping'));
  scope.dispose();
  target.dispatchEvent(new Event('ping'));
  assert.equal(calls, 1);
  assert.equal(scope.context.id, 'music');
  assert.equal(scope.context.custom, 42);
  assert.equal(scope.context.signal.aborted, true);
});

test('boot hooks run at most once', async () => {
  const modules = tempModules([
    'core/events.js', 'core/capabilities.js', 'core/lifecycle.js', 'core/boot-registry.js',
  ]);
  global.window = new EventTarget();
  const boot = await modules.import('core/boot-registry.js');
  let calls = 0;
  boot.registerBootHook('once-only', { run() { calls++; } });
  await Promise.all([boot.runBootHooks(), boot.runBootHooks()]);
  await boot.runBootHooks();
  assert.equal(calls, 1);
});

test('namespaced persistence migrates active state and preserves unavailable extensions', async () => {
  const modules = tempModules(['persist.js']);
  const saved = new Map();
  global.localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  };
  global.window = new EventTarget();
  saved.set('samsara_v4', JSON.stringify({
    extensionState: {
      active: { version: 1, data: { count: 4 } },
      unavailable: { version: 7, data: { keep: true } },
    },
  }));
  const persist = await modules.import('persist.js');
  const active = persist.registerStateNamespace('active', {
    defaults: { count: 0 },
    version: 2,
    migrate: data => ({ count: data.count + 1 }),
  });
  persist.load();
  assert.equal(active.count, 5);
  active.count = 6;
  persist.save();
  const output = JSON.parse(saved.get('samsara_v4'));
  assert.deepEqual(output.extensionState.active, { version: 2, data: { count: 6 } });
  assert.deepEqual(output.extensionState.unavailable, { version: 7, data: { keep: true } });
});

test('Core shell namespaces migrate legacy root fields without retaining them', async () => {
  const modules = tempModules(['persist.js']);
  const saved = new Map();
  global.localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  };
  global.window = new EventTarget();
  saved.set('samsara_v4', JSON.stringify({ sidebarOpen: true, visState: { obsolete: true } }));
  const persist = await modules.import('persist.js');
  const sidebar = persist.registerCoreStateNamespace('sidebar', {
    defaults: { open: false },
    migrateLegacy: (defaults, blob) => ({ open: blob.sidebarOpen ?? defaults.open }),
  });
  persist.load();
  assert.equal(sidebar.open, true);
  persist.save();
  const output = JSON.parse(saved.get('samsara_v4'));
  assert.deepEqual(output.coreState.sidebar, { version: 1, data: { open: true } });
  assert.equal('sidebarOpen' in output, false);
  assert.equal('visState' in output, false);
});

test('standard context menus render interactive controls with typed values', () => {
  const contextMenu = fs.readFileSync(path.resolve(appDir, 'core/context-menu.js'), 'utf8');
  const html = fs.readFileSync(path.resolve(appDir, '../index.html'), 'utf8');

  assert.match(contextMenu, /entry\.type === 'heading'/);
  assert.match(contextMenu, /entry\.type === 'toggle'[\s\S]*?runControl\(toggle\.checked\)/);
  assert.match(contextMenu, /entry\.type === 'range'[\s\S]*?Number\(range\.value\)[\s\S]*?runControl\(numericValue\)/);
  assert.match(contextMenu, /entry\.type === 'number'[\s\S]*?Number\(number\.value\)[\s\S]*?runControl\(numericValue\)/);
  assert.match(contextMenu, /entry\.type === 'colors'[\s\S]*?inputs\.map\(input => input\.value\)/);
  assert.match(contextMenu, /entry\.closeOnChange !== false/);
  assert.match(contextMenu, /opts\.title/);
  // The menus' styles: their own sheet (css/context-menu.css), for Atmos's page and a panel's window (step 5).
  const menuCss = fs.readFileSync(path.resolve(appDir, '../css/context-menu.css'), 'utf8');
  assert.match(html, /<link rel="stylesheet" href="\.\/css\/context-menu\.css">/);
  assert.match(fs.readFileSync(path.resolve(appDir, '../panel.html'), 'utf8'), /<link rel="stylesheet" href="\.\/css\/context-menu\.css">/);
  assert.match(menuCss, /\.ctx-control-toggle:checked[^{]*\{[^}]*var\(--color-positive/);
  assert.match(menuCss, /\.ctx-control-row input\[type="range"\]/);
  assert.match(menuCss, /\.ctx-control-value/);
});

test('wallpaper behaviour lives in the Wallpaper system service, not the rest of Core', () => {
  const readSource = relativePath => fs.readFileSync(path.resolve(appDir, relativePath), 'utf8');
  const persistSource = readSource('persist.js');
  const contextMenuSource = readSource('core/context-menu.js');
  const appSource = readSource('../app.js');
  const html = readSource('../index.html');

  const pluginState = readSource('../system/wallpaper/persist.js');
  const pluginEngine = readSource('../system/wallpaper/engine.js');
  const pluginBoot = readSource('../system/wallpaper/boot.js');
  const pluginSettings = readSource('../system/wallpaper/settings.js');

  for (const coreSource of [persistSource, contextMenuSource, appSource, html]) {
    assert.doesNotMatch(coreSource, /bgHue|bgContrast|parallax-bg|setBgFrom|saveBg|loadBg/);
  }
  assert.match(pluginState, /registerStateNamespace\('wallpaper'/);
  assert.match(pluginState, /bgHue: 'hue'/);
  // Saved settings from when Wallpaper was the Background plugin carry over.
  assert.match(pluginState, /extensionState;[\s\S]*saved\?\.background\?\.data/);
  assert.match(pluginEngine, /wallpaperApi|setTemporaryEffects|setWallpaper/);
  assert.match(pluginBoot, /provideCapability\('visual\.wallpaper'/);
  assert.match(pluginSettings, /category: 'Appearance'/);
  assert.match(appSource, /loadSystemSettings/);
  assert.match(readSource('core/system-services.js'), /'wallpaper\/settings\.js'/);
  assert.match(readSource('core/settings-menu.js'), /category === 'Appearance'/);
});

test('plugin-specific player chrome does not become a Core panel convention', () => {
  const readSource = relativePath => fs.readFileSync(path.resolve(appDir, relativePath), 'utf8');
  const html = readSource('../index.html');
  const registry = readSource('core/panel-registry.js');
  const guide = readSource('../../ATMOS_CORE_INTEGRATION.md');

  assert.doesNotMatch(html, /--seekbar-opacity|backdrop-filter:blur\(60px\)|click again to close/);
  assert.match(registry, /mount\(surfaceEl, context\)/);
  assert.match(guide, /What's inside the frame is yours\. Give your app its own\s+look/);
});

test('28 Oct fixes: a stopped extension gives its keys back; AMOLED Settings is black, its backdrop unblurred; the blocked count saved on quit', () => {
  const read = relativePath => fs.readFileSync(path.resolve(appDir, relativePath), 'utf8');
  const host = read('core/extension-frame-host.js');
  // One listener for a boot frame's keys, kept to be taken off; stopExtensions takes it off; none left inline.
  assert.match(host, /_keyRemovers\.set\(ref, \(\) => document\.removeEventListener\('keydown', listener\)\)/);
  assert.match(host, /export function stopExtensions[\s\S]*?_keyRemovers\.get\(ref\)\?\.\(\);\s*_keyRemovers\.delete\(ref\);/);
  assert.equal((host.match(/document\.addEventListener\('keydown', event =>/g) || []).length, 0);
  const html = read('../index.html');
  assert.doesNotMatch(html, /\.sm-main:not\(\.sm-sheet\)/);
  assert.match(html, /html\[data-app-theme="amoled"\] \.sm-main,/);
  assert.match(html, /html\[data-app-theme="amoled"\] #settings-menu-backdrop \{\s*backdrop-filter:none;/);
  // The ad blocker's count since it last saved isn't lost on quit.
  assert.match(read('core/web-host.cjs'), /app\.on\('before-quit', \(\) => \{ quitting = true; settings\.flush\(\); adblock\?\.flush\(\); adblock\?\.stop\(\); \}\);/);
});

test('settings gives system capabilities their own destination; the rest are on Extensions', () => {
  const settings = fs.readFileSync(path.resolve(appDir, 'core/settings-menu.js'), 'utf8');

  // 6 Dec: what's built in (Wallpaper) isn't listed in the store at all.
  assert.doesNotMatch(settings, /_systemExtensions|>Built in</);
  // 29 Oct: apps, then the services no app needs (a search finds those too); 6 Dec: the store's Installed tab.
  assert.match(settings, /\.\.\._extensions\.Services\.filter\(item => item\.access !== 'system' && \(_searchTerm \|\| !needed\(item\)\)\)\]/);
  assert.doesNotMatch(settings, /_PLUGINS_PAGE_ID|_SERVICES_PAGE_ID/);
});

test('glass: one blur, each surface its own opacity and tint, each panel its own', () => {
  const readSource = relativePath => fs.readFileSync(path.resolve(appDir, relativePath), 'utf8');
  const appearance = readSource('core/appearance.js');
  const registry = readSource('core/panel-registry.js');
  const settings = readSource('core/settings-menu.js');
  const html = readSource('../index.html');

  assert.doesNotMatch(appearance, /'Panel Blur'|'Interface Opacity'|'Panel Opacity'|app-shell-blur|app-glass-windows|'glass-windows'/);
  assert.match(appearance, /export function mountLookControls/);
  // On Settings → Appearance (29 Oct): the Theme, then Bars, Headers and Windows; what one thing has otherwise is its
  // inspector's, not listed there.
  assert.match(settings, /mountLookControls\(page, context\)/);
  assert.doesNotMatch(settings, /mountLookExceptions|mountGlassControls|mountColourControls/);
  assert.match(registry, /--panel-blur/);
  assert.match(registry, /--panel-opacity/);
  assert.match(registry, /--panel-tint-rgb/);
  assert.match(registry, /panelAppearance: config\.panelAppearance === true/);
  assert.match(registry, /^  seePanel\(id\);$/m);
  // The taskbar draws with its own glass, its blur too.
  assert.match(html, /#sidebar-footer\.is-taskbar \{ --surface-rgb: var\(--taskbar-rgb[^}]*--shell-opacity: var\(--taskbar-opacity[^}]*--shell-blur: var\(--taskbar-blur/);
  assert.doesNotMatch(html, /--sidebar-panel-(?:blur|opacity)/);
});

/** Appearance over this saved state, the CSS variables it sets in `properties`. */
async function loadAppearance(coreState) {
  const modules = tempModules(['persist.js', 'core/semantic-colors.js', 'core/escape-html.js', 'core/font-list.js', 'core/font-picker.js', 'core/colour-picker.js', 'core/surfaces.js', 'core/appearance.js']);
  const saved = new Map([['samsara_v4', JSON.stringify({ coreState })]]);
  global.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const properties = new Map();
  global.document = { documentElement: { dataset: {}, style: { setProperty: (name, value) => properties.set(name, value) } }, fonts: { add() {}, delete() {} } };
  global.window = new EventTarget();
  const persist = await import(pathToFileURL(path.join(modules.dir, 'persist.js')).href);
  const appearance = await import(pathToFileURL(path.join(modules.dir, 'core/appearance.js')).href);
  const semantic = await import(pathToFileURL(path.join(modules.dir, 'core/semantic-colors.js')).href);
  persist.load();
  const savedNow = () => { persist.save(); return JSON.parse(saved.get('samsara_v4')).coreState; };
  return { appearance, semantic, properties, savedNow, panel: appearance.seePanel };
}

test('glass: nothing saved -- one blur; the taskbar and menus at 50, Settings and each panel at 90 (2 Dec 2026; 88 and 70 before)', async () => {
  const { appearance, properties, panel } = await loadAppearance({});
  assert.equal(appearance.getBlur(), 16);
  assert.equal(properties.get('--taskbar-opacity'), '0.50');
  assert.equal(properties.get('--taskbar-blur'), '16px', 'one Blur for everything');
  assert.equal(properties.get('--shell-opacity'), '0.50');
  assert.equal(properties.get('--default-panel-opacity'), '0.90');
  assert.equal(properties.get('--default-panel-blur'), '16px');
  assert.equal(properties.get('--taskbar-rgb'), '22,22,24', 'the theme\'s Background');
  assert.deepEqual(['taskbar', 'menus', 'settings'].map(appearance.surfaceOpacity), [50, 50, 90]);
  panel('notes');
  assert.deepEqual(appearance.getPanelAppearance('notes'), { blur: 16, opacity: 90, rgb: '0,0,0', glass: true }, 'a panel seen first: the windows\' 90');
  assert.equal(appearance.windowsOpacity(), 90);
  // A new panel: as most of those seen are.
  panel('files');
  assert.equal(appearance.getPanelAppearance('files').glass, true, 'as Notes is');
  appearance.setSurfaceOpacity('panel:files', 100);
  assert.deepEqual(appearance.getPanelAppearance('files'), { blur: 0, opacity: 100, rgb: '0,0,0', glass: false }, 'solid: no blur');
  assert.equal(appearance.surfaceOpacity('panel:files'), 100);
  panel('music');
  assert.equal(appearance.getPanelAppearance('music').glass, true, 'one glass, one solid: a tie, glass');
  appearance.setSurfaceOpacity(['panel:notes', 'panel:music'], 100);
  panel('maps');
  assert.equal(appearance.getPanelAppearance('maps').glass, false, 'the others solid: solid too');
  assert.equal(appearance.getBlur(), 16, 'the one blur, as it is');
});

test('glass (28 Oct): each surface its own opacity, one Blur; the windows together, one set otherwise kept; a tint mixed in at its level', async () => {
  const { appearance, properties, panel } = await loadAppearance({});
  appearance.setSurfaceOpacity(['taskbar', 'nonsense'], 55);
  assert.equal(properties.get('--taskbar-opacity'), '0.55');
  assert.equal(properties.get('--taskbar-blur'), '16px');
  assert.equal(properties.get('--shell-opacity'), '0.50', 'the menus their own');
  appearance.setSurfaceOpacity('taskbar', 100);
  assert.equal(properties.get('--taskbar-opacity'), '1.00', '100: solid');
  assert.equal(properties.get('--taskbar-blur'), '0px');
  appearance.setSurfaceOpacity('taskbar', 50);
  // The windows: Settings' and each panel's, together.
  panel('notes');
  panel('music');
  appearance.setWindowsOpacity(80);
  assert.deepEqual([appearance.getPanelAppearance('notes').opacity, appearance.getPanelAppearance('music').opacity, appearance.surfaceOpacity('settings')], [80, 80, 80]);
  assert.equal(properties.get('--default-panel-opacity'), '0.80');
  appearance.setSurfaceOpacity('panel:music', 60);
  appearance.setWindowsOpacity(90);
  assert.deepEqual([appearance.getPanelAppearance('notes').opacity, appearance.getPanelAppearance('music').opacity, appearance.surfaceOpacity('settings')], [90, 60, 90], 'Music keeps its own');
  appearance.setSurfaceOpacity('panel:music', appearance.windowsOpacity());
  panel('maps');
  assert.equal(appearance.getPanelAppearance('maps').opacity, 90, 'a panel seen first: as the windows are');
  // The theme's Tint, half of it on the taskbar: halfway from its Background.
  appearance.setSurfaceTint('taskbar', 50);
  const mixed = appearance.surfaceGlass('taskbar').rgb;
  assert.equal(properties.get('--taskbar-rgb'), mixed);
  assert.equal(mixed, '15,15,16', 'Atmos Dark\'s Background and its Tint, half and half');
  // The Blur on Atmos Dark: a copy of yours with it. The opacities are yours on every theme.
  appearance.setBlur(20);
  assert.equal(appearance.getAppTheme(), 'custom-theme-1');
  assert.equal(appearance.getThemeColours().label, 'Atmos Dark (mine)');
  assert.equal(properties.get('--taskbar-blur'), '20px');
  assert.equal(properties.get('--taskbar-opacity'), '0.50');
  appearance.setAppTheme('atmos-dark');
  assert.equal(properties.get('--taskbar-blur'), '16px', 'Atmos Dark itself as it was');
  assert.equal(properties.get('--taskbar-opacity'), '0.50', 'the opacity yours on it too');
  // AMOLED: no look taken, no copy.
  appearance.setAppTheme('amoled');
  appearance.setBlur(10);
  assert.equal(appearance.getAppTheme(), 'amoled');
});

test('the look (29 Oct): Bars and Windows each one opacity and one tint of the accent; the mode', async () => {
  const { appearance, properties, panel } = await loadAppearance({});
  assert.deepEqual(appearance.LOOK_GROUPS.map(group => group.id), ['bars', 'windows']);
  appearance.setGroupOpacity('bars', 50);
  assert.deepEqual(['--taskbar-opacity', '--shell-opacity'].map(name => properties.get(name)), ['0.50', '0.50'], 'the taskbar, the sidebar and menus (and title bars, --shell-*) together');
  assert.equal(appearance.groupOpacity('bars'), 50);
  // A tint: that much of the accent (the theme's Tint) over each.
  appearance.setGroupTint('bars', 50);
  assert.equal(appearance.groupTint('bars'), 50);
  assert.equal(properties.get('--taskbar-rgb'), '15,15,16', 'Atmos Dark\'s Background and its Tint, half and half');
  assert.equal(appearance.surfaceTint('menus'), 50);
  appearance.setGroupTint('bars', 0);
  assert.equal(appearance.surfaceTint('taskbar'), 0, 'none of it: its own colour');
  assert.equal(properties.get('--taskbar-rgb'), '22,22,24');
  // The windows together; one set otherwise (its inspector) keeps its own.
  panel('notes');
  panel('music');
  appearance.setGroupOpacity('windows', 80);
  appearance.setSurfaceOpacity('panel:music', 60);
  appearance.setGroupOpacity('windows', 90);
  assert.deepEqual([appearance.getPanelAppearance('notes').opacity, appearance.getPanelAppearance('music').opacity], [90, 60]);
  appearance.setGroupTint('windows', 30);
  assert.deepEqual(['panel:notes', 'panel:music', 'settings'].map(appearance.surfaceTint), [30, 30, 30]);
  // Backdrop Shadow (29 Oct): Bars' the taskbar's; Windows' every window's.
  assert.deepEqual([appearance.groupShadow('bars'), appearance.groupShadow('windows')], [false, false], 'none as Atmos starts');
  appearance.setGroupShadow('windows', true);
  assert.deepEqual(appearance.getShadowTargets().sort(), ['windows']);
  appearance.setGroupShadow('bars', true);
  assert.deepEqual(appearance.getShadowTargets().sort(), ['taskbar', 'windows']);
  appearance.setGroupShadow('bars', false);
  appearance.setGroupShadow('windows', false);
  assert.deepEqual(appearance.getShadowTargets(), []);
  // The mode: Atmos's theme of it, or yours.
  assert.equal(appearance.getMode(), 'dark');
  appearance.setMode('light');
  assert.equal(appearance.getAppTheme(), 'atmos-light');
  appearance.setBlur(20);
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'a change to Atmos Light: yours');
  appearance.setMode('amoled');
  assert.equal(appearance.getMode(), 'amoled');
  appearance.setMode('light');
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'light again: yours');
  appearance.setMode('dark');
  assert.equal(appearance.getAppTheme(), 'atmos-dark');
});

test('the theme\'s colours: Background works out the desktop and the panels\' colour; Positive and the rest everywhere, the theme\'s', async () => {
  const { appearance, semantic, properties } = await loadAppearance({});
  assert.equal(properties.get('--color-positive'), '#34d399');
  appearance.setThemeColour('background', '#203040');
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'one of Atmos\'s: a copy, yours');
  assert.equal(properties.get('--surface-rgb'), '32,48,64');
  assert.equal(properties.get('--workspace-rgb'), '8,12,16', 'dark: the desktop a quarter of it');
  assert.equal(properties.get('--default-panel-opacity'), '0.90');
  semantic.setSemanticColor('positive', '#00ff00');
  assert.equal(properties.get('--color-positive'), '#00ff00', 'the semantic colours are the theme\'s');
  assert.equal(semantic.getSemanticColors().positive, '#00ff00');
  appearance.setAppTheme('atmos-dark');
  assert.equal(semantic.getSemanticColors().positive, '#34d399', 'another theme, its own');
  appearance.setAppTheme('atmos-light');
  appearance.setThemeColours('atmos-light', { background: '#f0f0f0' });
  assert.equal(appearance.getAppTheme(), 'custom-theme-2');
  assert.equal(properties.get('--workspace-rgb'), '216,216,216', 'light: a shade off it');
  assert.equal(appearance.surfaceGlass('settings').rgb, '235,235,235', 'the panels\' colour a little off it');
  assert.throws(() => appearance.setThemeColours('custom-theme-2', { tint: 'blue' }), TypeError);
});

test('Theme\'s Font colour, Positive and Negative (29 Oct): the theme\'s, one of Atmos\'s a copy of yours; the mode is its Background\'s, whatever the font\'s colour', async () => {
  const { appearance, properties } = await loadAppearance({});
  appearance.setThemeColour('text', '#555555');
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'Atmos Dark\'s font colour changed: yours');
  assert.equal(properties.get('--ink-rgb'), '85,85,85');
  assert.equal(appearance.getMode(), 'dark', 'a dark font on a dark background: dark still (by its text until 29 Oct: light)');
  appearance.setThemeColour('positive', '#22C55E');
  appearance.setThemeColour('negative', '#ef4444');
  assert.deepEqual([properties.get('--color-positive'), properties.get('--color-negative')], ['#22c55e', '#ef4444']);
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'the same copy');
  appearance.setMode('light');
  assert.equal(appearance.getAppTheme(), 'atmos-light', 'no light theme of yours: Atmos\'s');
  appearance.setMode('dark');
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'dark again: yours, with its colours');
  assert.equal(properties.get('--color-positive'), '#22c55e');
  appearance.setThemeColour('text', '#ffffff');
  assert.equal(properties.get('--ink-rgb'), '255,255,255', 'back to the mode\'s');
});

test('a theme of yours saved light by its colours stays light: a light Background', async () => {
  const { appearance } = await loadAppearance({
    appearance: { version: 2, data: { theme: 'custom-theme-1', customThemes: [{ id: 'custom-theme-1', label: 'Paper', ink: '20,20,20', surface: '245,240,230', workspace: '220,216,207', panelTint: '240,235,225', glass: {}, custom: true }] } },
  });
  assert.equal(appearance.getMode(), 'light');
});

test('the semantic colours from before 22 Oct: each of your themes has them, and one of Atmos\'s chosen becomes yours with them', async () => {
  const { appearance, semantic, properties } = await loadAppearance({
    appearance: { version: 2, data: { theme: 'atmos-light' } },
    'semantic-colors': { version: 1, data: { positive: '#00aa00', negative: '#f87171', neutral: '#9ca3af' } },
  });
  assert.equal(appearance.getAppTheme(), 'custom-theme-1');
  assert.equal(appearance.getThemeColours().label, 'Atmos Light (mine)');
  assert.equal(semantic.getSemanticColors().positive, '#00aa00');
  assert.equal(properties.get('--color-positive'), '#00aa00');
  appearance.setAppTheme('atmos-light');
  assert.equal(semantic.getSemanticColors().positive, '#34d399', 'Atmos Light itself, as Atmos has it');
});

test('the font and the corners are the theme\'s (27 Oct): a change on one of Atmos\'s makes it yours; each theme its own; --window-radius', async () => {
  const { appearance, properties } = await loadAppearance({});
  assert.equal(appearance.getAppFont(), 'default');
  assert.equal(appearance.getWindowCorners(), 6);
  assert.equal(properties.get('--window-radius'), '6px');
  appearance.setWindowCorners(16);
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'one of Atmos\'s: a copy, yours');
  assert.equal(appearance.getThemeColours().label, 'Atmos Dark (mine)');
  assert.equal(properties.get('--window-radius'), '16px');
  appearance.setWindowCorners(99);
  assert.equal(appearance.getWindowCorners(), 24, 'at most 24');
  appearance.setAppFont('system:Georgia');
  assert.equal(appearance.getAppTheme(), 'custom-theme-1', 'yours: changed in place');
  assert.match(properties.get('--app-font-family'), /^'?Georgia/);
  appearance.setAppTheme('atmos-dark');
  assert.equal(appearance.getAppFont(), 'default', 'Atmos Dark as Atmos has it');
  assert.equal(properties.get('--window-radius'), '6px');
  assert.doesNotMatch(properties.get('--app-font-family'), /Georgia/);
  appearance.setAppTheme('custom-theme-1');
  assert.equal(appearance.getAppFont(), 'system:Georgia');
  assert.equal(properties.get('--window-radius'), '24px');
  assert.match(properties.get('--app-font-family'), /^'?Georgia/, 'the theme\'s font with it');
  appearance.setAppTheme('atmos-light');
  appearance.setAppFont('system:Verdana');
  assert.equal(appearance.getAppTheme(), 'custom-theme-2');
  assert.equal(appearance.getThemeColours().label, 'Atmos Light (mine)');
  assert.equal(appearance.getWindowCorners(), 6, 'Atmos Light\'s corners came with it');
});

test('AMOLED Black\'s copy (a new font or corners on it) stays black: drawn as AMOLED, its colours and glass Atmos\'s, its name yours', async () => {
  const { appearance, properties } = await loadAppearance({});
  appearance.setAppTheme('amoled');
  assert.equal(document.documentElement.dataset.appTheme, 'amoled');
  appearance.setWindowCorners(4);
  assert.equal(appearance.getAppTheme(), 'custom-theme-1');
  assert.equal(appearance.getThemeColours().label, 'AMOLED Black (mine)');
  assert.equal(appearance.getThemeColours().black, true);
  assert.equal(document.documentElement.dataset.appTheme, 'amoled', 'drawn as AMOLED Black');
  assert.equal(properties.get('--window-radius'), '4px');
  appearance.setThemeColours('custom-theme-1', { background: '#203040', label: 'Night' });
  assert.equal(appearance.getThemeColours().background, '#000000', 'its colours stay');
  assert.equal(appearance.getThemeColours().label, 'Night', 'its name is yours');
  appearance.setBlur(9);
  assert.equal(appearance.getBlur(), 16, 'no glass on it');
});

test('the font from before 27 Oct: each of your themes has it, and one of Atmos\'s chosen becomes yours with it', async () => {
  const { appearance, properties, savedNow } = await loadAppearance({
    appearance: { version: 3, data: { theme: 'atmos-light', fontFamily: 'system:Georgia',
      customThemes: [{ id: 'custom-theme-1', label: 'Mine', ink: '255,255,255', surface: '40,40,40', workspace: '10,10,10', panelTint: '0,0,0' }] } },
  });
  assert.equal(appearance.getAppTheme(), 'custom-theme-2');
  assert.equal(appearance.getThemeColours().label, 'Atmos Light (mine)');
  assert.equal(appearance.getAppFont(), 'system:Georgia');
  assert.match(properties.get('--app-font-family'), /^'?Georgia/);
  appearance.setAppTheme('custom-theme-1');
  assert.equal(appearance.getAppFont(), 'system:Georgia', 'yours had it');
  appearance.setAppTheme('atmos-light');
  assert.equal(appearance.getAppFont(), 'default', 'Atmos Light itself, as Atmos has it');
  assert.equal(savedNow().appearance.data.fontFamily, undefined, 'no font apart from the themes');
  assert.equal(savedNow().appearance.version, 4);
});

test('the font Atmos starts with, from before 27 Oct: no copy made', async () => {
  const { appearance } = await loadAppearance({ appearance: { version: 3, data: { theme: 'atmos-dark', fontFamily: 'default' } } });
  assert.equal(appearance.getAppTheme(), 'atmos-dark');
  assert.equal(appearance.getAppFont(), 'default');
});

test('Atmos\'s scrollbar is Core\'s: every extension frame and Atmos\'s page get the sidebar\'s', () => {
  const frameCss = fs.readFileSync(path.join(__dirname, '../sdk/frame.css'), 'utf8');
  const page = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  for (const css of [frameCss, page]) {
    assert.match(css, /^::-webkit-scrollbar \{ width: ?var\(--atmos-scrollbar-size, 3px\)/m);
    assert.match(css, /^::-webkit-scrollbar-button \{ display: ?none/m);
  }
  assert.match(frameCss, /\.atmos-scrollbar-none::-webkit-scrollbar \{ display: none/);
});
