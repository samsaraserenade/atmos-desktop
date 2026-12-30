// Atmos's own saved state kept by the main process (shell-state.cjs) instead
// of the page's localStorage, and Atmos's window holding its role
// (window-roles.cjs), on a Wayland display (headless sway will do):
//   - a fresh profile: a change reaches <install root>/shell-state.json, and
//     nothing is written to localStorage any more;
//   - a restart reads it back; a change followed at once by a reload, or by
//     quitting, is kept (the synchronous save as the page goes, the flush as
//     Atmos quits);
//   - the first start after the move: localStorage's copy is taken over (and
//     left in place); after that the main process's copy wins;
//   - Atmos Browser still gets its web pages (the web host's gate asks the
//     window's role): an address typed in the address bar loads in a tab.
// Usage: node scripts/e2e/shell-state.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), http = require('http');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-state'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-state.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-shell-state-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const file = path.join(installRoot, 'shell-state.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();

let app = null, page = null;
async function launch() {
  app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo, env: { ...env, HYPRLAND_INSTANCE_SIGNATURE: '' } });
  page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
}
const theme = id => page.evaluate(async value => (await import('atmos-core/theme/appearance.js')).setAppTheme(value), id);
const shownTheme = () => page.evaluate(() => document.documentElement.dataset.appTheme || null);
const onDisk = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).coreState?.appearance?.data?.theme ?? null; } catch { return null; } };
const localCopy = () => page.evaluate(() => localStorage.getItem('samsara_v4'));

(async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Shell state page</title><body style="background:#1d4ed8">ok</body>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = `127.0.0.1:${server.address().port}`;
  try {
    current = 'a fresh profile';
    await launch();
    await theme('atmos-light');
    await sleep(1200);
    check('a change reaches shell-state.json in the install folder', onDisk() === 'atmos-light', onDisk());
    check('…and nothing is written to localStorage', await localCopy() === null, (await localCopy())?.slice(0, 80));

    current = 'web pages';
    const panel = () => page.frames().find(frame => /plugin%3Abrowser&surface=panel/.test(frame.url()));
    for (let i = 0; i < 50 && !(await panel()?.evaluate(() => !!document.querySelector('.br-address-input')).catch(() => false)); i++) await sleep(200);
    // The browser's frame is a process of its own, and a private display's window never has the real keyboard: the
    // frame lets a field go right after it takes it, so the address is filled, then Enter pressed in it.
    await panel().fill('.br-address-input', `${site}/`);
    await panel().press('.br-address-input', 'Enter');
    let guests = [];
    for (let i = 0; i < 50; i++) {
      guests = await app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .filter(contents => contents.getType() === 'webview')
        .map(contents => ({ url: contents.getURL(), title: contents.getTitle(), host: contents.hostWebContents?.getURL() || null })));
      if (guests.some(guest => guest.title === 'Shell state page')) break;
      await sleep(200);
    }
    const loaded = guests.find(guest => guest.title === 'Shell state page');
    check('Atmos Browser still gets its web pages: an address typed loads in a tab of Atmos\'s window', loaded && loaded.url === `http://${site}/` && /^atmos-app:\/\/local\//.test(loaded.host || ''), guests);
    await page.screenshot({ path: path.join(out, '01-browser.png') });

    current = 'a restart';
    await app.close();
    await launch();
    check('a restart reads it back', await shownTheme() === 'atmos-light', await shownTheme());

    current = 'a change, then a reload at once';
    await theme('amoled');
    await page.reload();
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    check('a change followed at once by a reload is kept (saved synchronously as the page goes)', await shownTheme() === 'amoled', await shownTheme());
    check('…and on disk at once', onDisk() === 'amoled', onDisk());

    current = 'a change, then quitting at once';
    await theme('atmos-dark');
    await app.close();
    check('a change followed at once by quitting is on disk', onDisk() === 'atmos-dark', onDisk());

    current = 'the first start after the move';
    // As a profile from before the move: its settings in localStorage only.
    await launch();
    await page.evaluate(() => {
      const blob = { coreState: { appearance: { version: 2, data: { theme: 'atmos-light' } } } };
      localStorage.setItem('samsara_v4', JSON.stringify(blob));
    });
    await app.close();
    fs.rmSync(file, { force: true });
    await launch();
    check('the first start after the move takes localStorage\'s copy', await shownTheme() === 'atmos-light', await shownTheme());
    await sleep(1200);
    check('…hands it to the main process', onDisk() === 'atmos-light', onDisk());
    check('…and leaves localStorage\'s copy as it was', JSON.parse(await localCopy() || '{}').coreState?.appearance?.data?.theme === 'atmos-light');

    current = 'after the move';
    await theme('amoled');
    await app.close();
    await launch();
    check('after that the main process\'s copy wins over localStorage\'s', await shownTheme() === 'amoled', { shown: await shownTheme(), local: JSON.parse(await localCopy() || '{}').coreState?.appearance?.data?.theme });
    await page.screenshot({ path: path.join(out, '02-after-move.png') });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
