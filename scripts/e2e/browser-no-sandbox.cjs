// Atmos without Chromium's sandbox (security review V2, Q1): started with
// --no-sandbox, as the AppImage's launcher starts it where user namespaces
// are off, and without the tests' ATMOS_ALLOW_NO_SANDBOX (isolate.cjs):
//   - Atmos starts (its log's line is chromium-sandbox.test.cjs's: it's
//     written before Playwright listens);
//   - an address typed in Atmos Browser loads nothing: no request reaches
//     the site, the tab's page stays about:blank, the browser's tab says
//     why, and Core says it where the page would show, with the fix;
//   - Settings says it at the top, under the version (the dot folded).
// Needs a display: xvfb-run -a's (it keeps DISPLAY), or a headless sway's.
// Usage: node scripts/e2e/browser-no-sandbox.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { startPages } = require('./browser-pages.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'browser-no-sandbox'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });

const TITLE = 'Atmos can’t safely open web pages here: Chromium’s sandbox isn’t running';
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

const iso = isolatedEnv('atmos-browser-no-sandbox-', { keepDisplay: true });
// The refusal itself is what's checked here.
delete iso.env.ATMOS_ALLOW_NO_SANDBOX;
for (const name of Object.keys(iso.env)) if (/^(https?|all|no)_proxy$/i.test(name)) delete iso.env[name];

(async () => {
  const pages = await startPages();
  const A = pages.http('alpha.test');
  const B = pages.https('beta.test');
  let app = null;
  let current = 'start';
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, '--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP *.test 127.0.0.1', ...(process.env.E2E_ELECTRON_ARGS || '').split(/\s+/).filter(Boolean)],
      cwd: repo, env: iso.env,
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    check('Atmos starts without the sandbox', true);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/index.html'));
      win?.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    });

    current = 'an address in Atmos Browser';
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('browser'));
    const panel = () => until(async () => {
      const frame = page.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=panel'));
      return frame && await frame.evaluate(() => !!window.__browserPanel) ? frame : null;
    }, { timeout: 20000 });
    const engine = async (fn, arg) => (await panel()).evaluate(new Function('arg', `const engine = window.__browserPanel.engine; return (${fn})(engine, arg);`), arg);
    await engine((e, url) => e.navigate(e.selectedId(), url), `${A}/`);
    const notice = await until(() => page.evaluate(() => {
      const element = document.querySelector('.atmos-web-refused');
      const box = element?.getBoundingClientRect();
      return element && box.width > 100 && box.height > 100 ? { text: element.innerText.replace(/\s+/g, ' '), width: Math.round(box.width), height: Math.round(box.height) } : null;
    }), { timeout: 15000 });
    await sleep(1500); // anything that would have reached the site by now has
    const guests = await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(c => c.getType() === 'webview').map(c => c.getURL()));
    const reached = pages.requests.filter(request => request.host.startsWith('alpha.test'));
    check('nothing reaches the site, and the tab\'s page stays blank', reached.length === 0 && guests.length >= 1 && guests.every(url => url === 'about:blank'), { reached, guests });
    check('Core says why where the page would show, with the fix (atmos-setup, user namespaces)', notice && notice.text.startsWith(TITLE)
      && /--no-sandbox/.test(notice.text) && /atmos-setup/.test(notice.text) && /user namespaces/.test(notice.text), notice);
    const tab = await engine(e => e.selected());
    check('the browser\'s tab says why too, in Core\'s words', tab?.notice?.text === TITLE, tab?.notice);
    await page.screenshot({ path: path.join(out, '01-browser.png') });
    // Again on the tab now open (Core's navigate, not the tab's first), and
    // past the policy altogether (the main process loading it itself): the
    // browser's sessions let nothing out.
    const again = await engine((e, url) => e.navigate(e.selectedId(), url), `${B}/`);
    const forced = await app.evaluate(async ({ webContents }, url) => {
      const guest = webContents.getAllWebContents().find(c => c.getType() === 'webview');
      return guest.loadURL(url).then(() => 'loaded', error => String(error.code || error.message));
    }, `${A}/forced`);
    await sleep(1000);
    const after = { again, forced, reached: pages.requests.filter(request => /^(alpha|beta)\.test/.test(request.host)),
      guests: await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(c => c.getType() === 'webview').map(c => c.getURL())) };
    check('an address in the open tab refused the same; a load forced past the policy cancelled: still nothing reaches a site', again?.ok === false && again.reason === TITLE
      && forced !== 'loaded' && after.reached.length === 0 && after.guests.every(url => url === 'about:blank' || url.startsWith('chrome-error:')), after);

    current = 'Settings';
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsMenu());
    await sleep(600);
    const settings = await page.evaluate(() => {
      const toggle = document.querySelector('#settings-menu .sm-atmos-toggle');
      const row = document.querySelector('#settings-menu .sm-atmos-updates > [data-key]');
      return { attention: toggle?.dataset.attention || null, dot: toggle && getComputedStyle(toggle.querySelector('.sm-atmos-dot')).display,
        label: toggle?.getAttribute('aria-label'), first: row?.dataset.key || null, text: row?.textContent.replace(/\s+/g, ' ').trim() || '' };
    });
    check('Settings says it first under the version, and the dot says so folded', settings.attention === 'sandbox' && settings.dot === 'block'
      && settings.first === 'sandbox' && settings.text.startsWith('No sandbox: web pages are off') && settings.text.includes(TITLE) && /no sandbox/.test(settings.label || ''), settings);
    await page.click('#settings-menu .sm-atmos-toggle');
    await sleep(400);
    await page.screenshot({ path: path.join(out, '02-settings.png') });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    pages.close?.();
    fs.rmSync(iso.home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
