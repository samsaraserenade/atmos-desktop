// SDK 1.1's system-service and surface changes, from a developer folder:
// a wallpaper set by the extension, shown in Settings as its own and
// restored there; a settings page with an html, body { height: 100% } reset
// that still sizes to its content (and shrinks); a settings page whose
// content is all out of the flow warning in its console; and /__atmos/ui.css
// styling a settings row like Atmos's own.
// Usage: node scripts/e2e/system-services.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { verdict, none } = require('./verdict.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'system-services'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env } = isolatedEnv('atmos-system-services-');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, { timeout = 15000, every = 100 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await wait(every);
  }
}

// The probe: a panel (audio, wallpaper) and a settings page; a second, with nothing in the flow.
const probe = path.join(home, 'dev', 'sky-probe');
fs.mkdirSync(probe, { recursive: true });
const files = {
  'extension.json': JSON.stringify({
    apiVersion: 4, engines: { atmos: '>=0.16.0' }, version: '0.1.0', displayName: 'Sky Probe',
    contributes: {
      panel: { label: 'Sky Probe' },
      settings: { label: 'Sky Probe' },
    },
    permissions: { invokes: ['service:wallpaper'] },
  }, null, 2),
  // The reset that hid Skyloom's settings page, and Atmos's Settings rows.
  'reset.css': '@import url("/__atmos/ui.css");\nhtml, body { height: 100%; margin: 0; }\n',
  'settings.js': [
    "import atmos from 'atmos-sdk';",
    '// Relative to the module: the document itself is /__atmos/frame.html.',
    "document.head.insertAdjacentHTML('beforeend', `<link rel=\"stylesheet\" href=\"${new URL('./reset.css', import.meta.url)}\">`);",
    "document.body.innerHTML = `<section class=\"atmos-section\">",
    "  <div class=\"atmos-row\"><span class=\"atmos-label\">Stars <small>Shown over the sky</small></span>",
    "  <span class=\"atmos-control\"><input type=\"checkbox\" class=\"atmos-switch\" checked aria-label=\"Stars\"></span></div>",
    "  <div class=\"atmos-row\"><span class=\"atmos-label\">Speed</span>",
    "  <span class=\"atmos-control\"><span class=\"atmos-slider\"><input type=\"range\" class=\"atmos-range\" value=\"40\"><output>40%</output></span></span></div>",
    "  <div class=\"atmos-row\"><span class=\"atmos-label\">Palette</span>",
    "  <span class=\"atmos-control\"><select class=\"atmos-select\"><option>Dusk</option></select><button class=\"atmos-button\">Reset</button></span></div>",
    '</section>`;',
    "const box = document.createElement('div');",
    "box.id = 'box';",
    "box.style.height = '40px';",
    'document.body.append(box);',
    "const apply = state => { box.style.height = state.tall ? '240px' : '40px'; };",
    'apply(await atmos.state.get());',
    'atmos.state.onChange(apply);',
  ].join('\n'),
  'panel.js': [
    "import atmos from 'atmos-sdk';",
    'window.__atmos = atmos;',
    'window.__ready = true;',
    "document.body.textContent = 'Sky Probe panel';",
  ].join('\n'),
};
for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(probe, name), text);
// Everything out of the flow: 0 px tall, so the SDK warns.
const ghost = path.join(home, 'dev', 'ghost-probe');
fs.mkdirSync(ghost, { recursive: true });
fs.writeFileSync(path.join(ghost, 'extension.json'), JSON.stringify({
  apiVersion: 4, engines: { atmos: '>=0.16.0' }, version: '0.1.0', displayName: 'Ghost Probe',
  contributes: { settings: { label: 'Ghost Probe' } },
}, null, 2));
fs.writeFileSync(path.join(ghost, 'settings.js'), "document.body.innerHTML = '<div style=\"position:absolute;top:0;left:0;height:50px;width:100px\">floating</div>';");

(async () => {
  const noBundled = path.join(home, 'no-bundled');
  fs.mkdirSync(noBundled);
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${noBundled}`, `--dev-extension=${probe}`, `--dev-extension=${ghost}`, '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
    cwd: repo, env,
  });
  const page = await atmosWindow(app);
  const errors = [];
  const consoleLines = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => consoleLines.push(message.text()));
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  const frameFor = (surface, extra = '') => page.frames().find(f => f.url().includes('ext=plugin%3Asky-probe') && f.url().includes(`surface=${surface}`) && f.url().includes(extra));
  const r = { home };

  // 1. Its panel, the extension's calls below made from it.
  await page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin('sky-probe'));
  const panel = await until(async () => { const frame = frameFor('panel'); return frame && await frame.evaluate(() => window.__ready) ? frame : null; });

  // 2. Wallpaper: set by the extension, Settings says whose, Restore puts back what it replaced (none).
  r.wallpaperBefore = await page.evaluate(async () => (await import('/system/wallpaper/engine.js')).imageKind());
  r.wallpaperSet = await panel.evaluate(async () => {
    const canvas = new OffscreenCanvas(64, 36);
    const context = canvas.getContext('2d');
    context.fillStyle = '#335577'; context.fillRect(0, 0, 64, 36);
    await window.__atmos.wallpaper.set(await canvas.convertToBlob({ type: 'image/png' }));
    return window.__atmos.wallpaper.get().then(summary => ({ canRestore: summary.canRestore, mode: summary.mode }));
  });
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openSettingsMenu());
  await page.evaluate(() => document.querySelector('#settings-menu .sm-nav-item[title="Appearance"]')?.click());
  r.wallpaperRow = await until(() => page.evaluate(() => {
    const status = document.querySelector('.wallpaper-image-status')?.textContent;
    const restore = document.querySelector('.wallpaper-restore');
    return status ? { status, restoreShown: !!restore && !restore.hidden, title: restore?.title } : null;
  }));

  // 3. The settings page, with the height: 100% reset: sized to its content (since 28 Oct under its card on
  // Settings → Extensions, with Atmos as one window).
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openExtensionSettings('plugin', 'sky-probe'));
  const settingsFrame = await until(async () => frameFor('settings'));
  r.settingsHeight = await until(() => page.evaluate(() => {
    const frame = document.querySelector('iframe[data-extension="plugin:sky-probe"].atmos-extension-frame-settings');
    const height = frame?.getBoundingClientRect().height;
    return height > 0 ? Math.round(height) : null;
  }), { timeout: 5000 }) ?? 0;
  r.uiCss = settingsFrame ? await settingsFrame.evaluate(() => {
    const row = getComputedStyle(document.querySelector('.atmos-row'));
    const toggle = getComputedStyle(document.querySelector('.atmos-switch'));
    const label = getComputedStyle(document.querySelector('.atmos-label'));
    return { rowDisplay: row.display, rowPadding: row.padding, switchWidth: toggle.width, switchAppearance: toggle.appearance, labelSize: label.fontSize, bodyHeight: getComputedStyle(document.body).height !== '0px' };
  }) : 'no settings frame';
  // Atmos's own Location row, for comparison.
  r.atmosRow = await page.evaluate(() => {
    const row = document.querySelector('.sa-row');
    return row ? { padding: getComputedStyle(row).padding, labelSize: getComputedStyle(row.querySelector('.sa-label')).fontSize } : null;
  });
  await page.screenshot({ path: path.join(out, '10-appearance.png') });
  await page.evaluate(() => document.querySelector('.wallpaper-restore')?.click());
  r.afterRestore = await until(() => page.evaluate(async () => {
    const kind = (await import('/system/wallpaper/engine.js')).imageKind();
    const status = document.querySelector('.wallpaper-image-status')?.textContent;
    return kind === 'none' && !/Set by/.test(status) ? { kind, status, restoreShown: !document.querySelector('.wallpaper-restore').hidden } : null;
  })) || await page.evaluate(async () => ({ kind: (await import('/system/wallpaper/engine.js')).imageKind(), status: document.querySelector('.wallpaper-image-status')?.textContent }));
  r.canRestoreAfter = await panel.evaluate(() => window.__atmos.wallpaper.get().then(summary => summary.canRestore));

  // 4. The settings page: sized to content (and shrinking), its state changed from the panel.
  const pageHeight = () => page.evaluate(() => Math.round(document.querySelector('iframe[data-extension="plugin:sky-probe"].atmos-extension-frame-settings')?.getBoundingClientRect().height ?? -1));
  r.settingsStart = await pageHeight();
  await panel.evaluate(() => window.__atmos.state.update({ tall: true }));
  r.settingsTall = await until(async () => { const height = await pageHeight(); return height >= r.settingsStart + 150 ? height : null; }, { timeout: 5000 }) ?? await pageHeight();
  await panel.evaluate(() => window.__atmos.state.update({ tall: false }));
  r.settingsShrunk = await until(async () => { const height = await pageHeight(); return height > 0 && height <= r.settingsStart ? height : null; }, { timeout: 5000 }) ?? await pageHeight();

  // 5. A settings page that measures 0 px warns.
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openExtensionSettings('plugin', 'ghost-probe'));
  r.ghostFrame = !!(await until(async () => page.frames().find(f => f.url().includes('ext=plugin%3Aghost-probe') && f.url().includes('surface=settings')), { timeout: 5000 }));
  r.ghostWarning = await until(async () => consoleLines.find(line => /measures 0 px tall/.test(line)), { timeout: 5000 }) || null;
  await page.screenshot({ path: path.join(out, '20-settings-sized.png') });
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).closeSettingsMenu());

  r.errors = errors;
  await app.close();
  console.log(JSON.stringify(r, null, 2));
  verdict({
    'an extension sets the wallpaper, Settings says whose, and it can be put back': r.wallpaperSet?.canRestore === true && r.wallpaperRow?.status === 'Set by Sky Probe' && r.wallpaperRow.restoreShown && r.afterRestore?.kind === 'none' && r.canRestoreAfter === false,
    'its settings page has the shared look': r.uiCss?.rowDisplay === 'grid' && r.uiCss.switchAppearance === 'none' && r.uiCss.bodyHeight === true,
    'the page is as tall as what it says, and follows it': r.settingsTall > r.settingsStart && r.settingsShrunk <= r.settingsStart,
    'one that is 0 px tall says so': r.ghostFrame && /measures 0 px tall/.test(r.ghostWarning),
    'no errors': none(r.errors),
  });
})().catch(error => { console.error(error); process.exit(1); });
