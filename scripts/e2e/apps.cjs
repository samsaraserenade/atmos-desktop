// Installed apps in Atmos's command bar (desktop-entries.cjs), on a Wayland
// display (headless sway will do), with a test app of the run's own (a
// .desktop file in its home, whose program writes a marker file):
//   - in the Atmos session, against a stand-in for Hyprland in the run's own
//     runtime folder: its name typed lists it with its icon; Enter has
//     Hyprland start it (`gtk-launch '<id>'` in an eval) and nothing else;
//   - Atmos as an app on Linux (no Hyprland): Enter starts it for real
//     (a detached gtk-launch); the marker appears;
//   - a bar an extension opened with its name: Enter starts nothing.
// Usage: node scripts/e2e/apps.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'apps'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('apps.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-apps-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
fs.mkdirSync(path.join(runtime, 'hypr', 'E2E'), { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 200000).unref();

// The test app: a .desktop file in the home's own applications folder, an icon, a program.
const marker = path.join(home, 'launched.txt');
const program = path.join(home, 'atmos-e2e-app.sh');
fs.writeFileSync(program, `#!/bin/sh\necho launched > '${marker}'\n`, { mode: 0o755 });
const apps = path.join(home, '.local', 'share', 'applications');
fs.mkdirSync(apps, { recursive: true });
fs.writeFileSync(path.join(apps, 'atmos-e2e-app.desktop'), ['[Desktop Entry]', 'Type=Application', 'Name=Atmos Test App', 'GenericName=Writes a marker', 'Keywords=marker;e2e;', 'Icon=atmos-e2e-app', `Exec=${program}`].join('\n'));
const icons = path.join(home, '.local', 'share', 'icons', 'hicolor', '48x48', 'apps');
fs.mkdirSync(icons, { recursive: true });
fs.writeFileSync(path.join(icons, 'atmos-e2e-app.png'), Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex'));

const { luaReport, shellPaused } = require('../../core/js/core/hypr.cjs').lua;
const hypr = { evals: [] };
const server = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  // Atmos's check of the rules Hyprland runs, as it starts (hypr.cjs luaReport), is a read: set aside. So is the
  // shell's timers told to run as it starts (main.js _tellShellPaused): nothing to do with an app started.
  if (request === `/eval ${luaReport()}` || request === `/eval ${shellPaused(false)}`) { socket.end('ok'); return; }
  if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); socket.end('ok'); }
  else if (request === 'j/clients') socket.end('[]');
  else if (request === 'j/monitors') socket.end('[]');
  else socket.end('unknown request');
}));

async function launch(session) {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: session
      ? { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', XDG_CURRENT_DESKTOP: 'Hyprland' }
      : { ...env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: '', XDG_CURRENT_DESKTOP: 'Hyprland' },
  });
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  await sleep(800);
  return { app, page };
}
const bar = (page, text = '', options = {}) => page.evaluate(async ({ text, options }) => (await import('atmos-core/core/command-bar.js')).openCommandBar(text, options), { text, options });
const rows = page => page.evaluate(() => [...document.querySelectorAll('.command-bar-item')].map(item => ({
  title: item.querySelector('.command-bar-item-title')?.textContent, icon: item.querySelector('.command-bar-item-icon')?.getAttribute('src') || null,
})));

(async () => {
  let s = null;
  try {
    await new Promise(resolve => server.listen(path.join(runtime, 'hypr', 'E2E', '.socket.sock'), resolve));

    current = 'in the session';
    s = await launch(true);
    await bar(s.page);
    await sleep(300);
    await s.page.keyboard.type('atmos test');
    await sleep(800);
    const listed = await rows(s.page);
    check('its name typed lists the app, with its icon', listed[0]?.title === 'Atmos Test App' && /^data:image\/png;base64,/.test(listed[0]?.icon || ''), listed);
    await s.page.screenshot({ path: path.join(out, '01-listed.png') });
    await s.page.keyboard.press('Enter');
    await sleep(800);
    check('Enter has Hyprland start it: gtk-launch with its id, nothing else', hypr.evals.length === 1 && hypr.evals[0] === `hl.dispatch(hl.dsp.exec_cmd("/usr/bin/gtk-launch 'atmos-e2e-app.desktop'"))`, hypr.evals);

    current = 'from an extension';
    await bar(s.page, 'rev/atmos test', { source: 'plugin:dice' });
    await sleep(800);
    await s.page.keyboard.press('Enter');
    await sleep(800);
    check('a bar an extension opened with its name: Enter starts nothing', hypr.evals.length === 1, hypr.evals);
    await s.page.evaluate(async () => (await import('atmos-core/core/command-bar.js')).closeBar());
    await s.app.close();
    s = null;

    current = 'as an app on Linux';
    s = await launch(false);
    await bar(s.page);
    await sleep(300);
    await s.page.keyboard.type('marker');
    await sleep(800);
    const byKeyword = await rows(s.page);
    await s.page.keyboard.press('Enter');
    let started = false;
    for (let i = 0; i < 50 && !started; i++) { started = fs.existsSync(marker); if (!started) await sleep(100); }
    check('Atmos as an app: found by a keyword, Enter starts it for real (gtk-launch)', byKeyword[0]?.title === 'Atmos Test App' && started, { byKeyword, started });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await s?.app.close().catch(() => {});
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
