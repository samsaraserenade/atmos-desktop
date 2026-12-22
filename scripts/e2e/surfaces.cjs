// What each surface is drawn with as it's saved (surfaces.js), in Atmos's own window on a Wayland display (headless sway
// will do), nothing bundled:
//   - started over a save from before 22 Dec 2026 (wires, bindings.js): its opacities, tint and blur as they were
//   - Appearance's sliders: the windows' opacity, and the blur (Atmos Dark (mine) made); both there after a restart
// Usage: node scripts/e2e/surfaces.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'surfaces'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env, installRoot } = isolatedEnv('atmos-surfaces-');
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);

const checks = {}, details = {};
const check = (name, ok, detail) => {
  checks[name] = !!ok;
  if (detail !== undefined) details[name] = detail;
  console.error(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, { timeout = 10000, every = 150 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await sleep(every);
  }
}

let app = null, page = null;
const errors = [];
async function launch() {
  app = await electron.launch({
    executablePath: ELECTRON, args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env, colorScheme: 'no-override',
  });
  page = await atmosWindow(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/index.html'));
    win?.setBounds({ x: 0, y: 0, width: 1600, height: 1000 });
  });
  await page.setViewportSize({ width: 1600, height: 1000 }).catch(() => {});
}
const lookNow = () => page.evaluate(async () => {
  const look = await import('atmos-core/core/appearance.js');
  const css = name => document.documentElement.style.getPropertyValue(name);
  return { theme: look.getThemeColours().label, blur: css('--shell-blur'), menus: css('--shell-opacity'), windows: css('--default-panel-opacity'),
    files: look.surfaceOpacity('panel:files'), tint: look.surfaceTint('settings'), shadow: look.getShadowTargets() };
});
const slide = (id, value) => page.evaluate(([id, value]) => {
  const slider = document.querySelector(`#sm-pages #${id}`);
  slider.value = String(value);
  slider.dispatchEvent(new Event('input', { bubbles: true }));
}, [id, value]);

(async () => {
  let step = 'launch';
  try {
    const state = path.join(installRoot, 'shell-state.json');
    fs.mkdirSync(installRoot, { recursive: true });
    const wire = (target, input, level, source = input) => ({ source, target, input, level });
    fs.writeFileSync(state, JSON.stringify({ coreState: { bindings: { version: 4, data: {
      links: [wire('taskbar', 'glass', 50), wire('menus', 'glass', 45), wire('settings', 'glass', 10), wire('panel:files', 'glass', 25), wire('panel:notes', 'glass', 10), wire('panel:music', 'glass', 10), wire('settings', 'tint', 50),
        { source: 'backdrop-shadow', target: 'windows', input: 'shadow' }],
      variables: [{ id: 'glass', type: 'glass', label: 'Glass', spec: {}, value: { opacity: 0, blur: 29 } }], seen: ['panel:files#glass', 'panel:notes#glass', 'panel:music#glass'] } } } }));
    await launch();
    step = 'an earlier save';
    const kept = await lookNow();
    check('a save from before: its opacities, tint, shadow and blur as they were', JSON.stringify(kept) === JSON.stringify({ theme: 'Atmos Dark', blur: '29px', menus: '0.55', windows: '0.90', files: 75, tint: 50, shadow: ['windows'] }), kept);

    step = 'Appearance';
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance'));
    await until(() => page.evaluate(() => !!document.querySelector('#sm-pages #app-windows-opacity')));
    await slide('app-windows-opacity', 60);
    await slide('app-glass-blur', 40);
    const after = await until(async () => { const now = await lookNow(); return now.windows === '0.60' && now.blur === '40px' ? now : null; });
    check('the windows at 60 (Files, set otherwise, keeps its 75), the blur 40 on Atmos Dark (mine)', after?.files === 75 && after.theme === 'Atmos Dark (mine)', after);
    await page.screenshot({ path: path.join(out, 'appearance.png') });

    step = 'after a restart';
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());
    await app.close();
    app = null;
    const saved = JSON.parse(fs.readFileSync(state, 'utf8')).coreState;
    await launch();
    const again = await lookNow();
    check('after a restart: as left, saved as surfaces 1, the wires gone', JSON.stringify(again) === JSON.stringify(after) && saved.surfaces?.version === 1 && saved.surfaces.data.opacity.settings === 60 && !saved.bindings, { again, saved: saved.surfaces });

    check('no page errors', errors.length === 0, errors);
    await app.close();
    app = null;
  } catch (error) {
    check(`ran through (stopped at: ${step})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    const passed = Object.values(checks).filter(Boolean).length;
    const report = { home, passed, total: Object.keys(checks).length, checks, details };
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed, total: report.total, checks }, null, 2));
    fs.rmSync(home, { recursive: true, force: true });
    process.exit(passed === report.total ? 0 : 1);
  }
})();
