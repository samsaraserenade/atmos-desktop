// The snipping tool (snip.cjs, screenshot.js) in the Atmos session
// (ATMOS_SESSION=1), on a Wayland display, with a runtime folder of its own
// (its control pipe is never the real session's): rev/screenshot's whole
// screen taken by grim, saved as ~/Pictures/Screenshots/Screenshot
// YYYY-MM-DD HHMMSS.png at the screen's size and copied as PNG (wl-paste
// gives it back); a toast with its thumbnail, Open showing it in Atmos's
// viewer, Esc closing that; "snip-screen" written to the control pipe (as
// Shift+Print does) taking another; and, without slurp, a region saying
// what to install; and "launcher" (Super tapped alone) opening and
// closing the command bar. Picking an area (slurp) needs a person: not here.
// Usage: node scripts/e2e/screenshot.cjs [outDir]   (on a Wayland display; see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'screenshot'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('screenshot.cjs: needs a Wayland display (grim captures it)'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-screenshot-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
// A runtime folder of its own: the control pipe goes there, not in the real one.
const runtime = path.join(home, 'run');
fs.mkdirSync(runtime, { mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const shots = path.join(home, 'Pictures', 'Screenshots');

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Where it is, and what Atmos printed (out/atmos.log): a stall says so, never hangs.
let current = 'starting';
const step = name => { current = name; };
const atmosLog = fs.createWriteStream(path.join(out, 'atmos.log'));
setTimeout(() => {
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false }, details: { log: path.join(out, 'atmos.log') } }, null, 2));
  process.exit(3);
}, 150000).unref();
const listShots = () => (fs.existsSync(shots) ? fs.readdirSync(shots).sort() : []);
const pngSize = file => { const buffer = fs.readFileSync(file); return buffer.toString('ascii', 1, 4) === 'PNG' ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null; };
async function until(fn, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > deadline) return null; await sleep(100); }
}

(async () => {
  let app;
  try {
    step('launching');
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: '' },
    });
    app.process().stdout.pipe(atmosLog);
    app.process().stderr.pipe(atmosLog);
    step('the window');
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    // ── The session's window: fullscreen, and back if something takes it away ──
    step('fullscreen');
    const fullscreen = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(win => win.isVisible()).map(win => win.isFullScreen()));
    check('in the session the window is fullscreen (it asks the compositor itself)', !!(await until(async () => (await fullscreen()).every(Boolean) && (await fullscreen()).length > 0, 10000)), await fullscreen());
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible())?.setFullScreen(false));
    await sleep(500);
    check('…and asks again when it\'s taken away', !!(await until(async () => (await fullscreen()).every(Boolean), 10000)), await fullscreen());

    // The screen in its own pixels (logical size × scale), as Electron sees it.
    const screen = await app.evaluate(({ screen: displays }) => {
      const { size, scaleFactor } = displays.getPrimaryDisplay();
      return { width: Math.round(size.width * scaleFactor), height: Math.round(size.height * scaleFactor) };
    });

    // ── The whole screen, from rev/screenshot ──
    step('the whole screen');
    const reply = await page.evaluate(() => window.atmosCore.snip.run('screen'));
    check('rev/screenshot screen answers', reply?.ok === true, reply);
    const first = listShots()[0];
    check('saved in ~/Pictures/Screenshots as "Screenshot YYYY-MM-DD HHMMSS.png"', /^Screenshot \d{4}-\d\d-\d\d \d{6}\.png$/.test(first || ''), listShots());
    const size = first && pngSize(path.join(shots, first));
    check('a PNG of the whole screen, at its own pixels', size?.width === screen.width && size?.height === screen.height, { size, screen });
    step('the clipboard');
    // wl-paste waits for whoever holds the clipboard: never for ever.
    let pasted = Buffer.alloc(0);
    try { pasted = execFileSync('wl-paste', ['-t', 'image/png'], { env: { ...process.env, WAYLAND_DISPLAY: display }, timeout: 5000 }); }
    catch (error) { details.clipboard = String(error.message).slice(0, 200); }
    check('copied to the clipboard as PNG (wl-paste gives it back)', first && Buffer.compare(pasted, fs.readFileSync(path.join(shots, first))) === 0, pasted.length);

    // ── The toast, Open, Esc ──
    step('the toast');
    const toast = await until(() => page.evaluate(() => {
      const element = document.querySelector('.atmos-toast.is-showing');
      const image = element?.querySelector('.atmos-toast-image');
      return element && image?.complete && image.naturalWidth > 0 ? { title: element.querySelector('.atmos-toast-title').textContent, thumb: image.naturalWidth } : null;
    }));
    check('a toast with the thumbnail', toast?.title === 'Screenshot copied and saved' && toast.thumb <= 360, toast);
    await page.screenshot({ path: path.join(out, '1-toast.png') });
    step('Open');
    await page.click('.atmos-toast button[data-action="0"]');
    const viewed = await until(() => page.evaluate(() => {
      const image = document.querySelector('.atmos-image-view img');
      return image?.complete && image.naturalWidth > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null;
    }));
    check('Open shows it in Atmos\'s viewer, whole', viewed?.width === screen.width && viewed?.height === screen.height, viewed);
    await page.screenshot({ path: path.join(out, '2-viewer.png') });
    await page.keyboard.press('Escape');
    await sleep(300);
    check('Esc closes the viewer', await page.evaluate(() => !document.querySelector('.atmos-image-view')));

    // ── Shift+Print: "snip-screen" on the control pipe ──
    step('the pipe');
    const pipe = path.join(runtime, 'atmos', 'control');
    check('the control pipe is in this run\'s own runtime folder', fs.statSync(pipe).isFIFO());
    // Without blocking: no reader (Atmos not listening) is an error, not a hang.
    const fd = fs.openSync(pipe, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    fs.writeSync(fd, 'snip-screen\n');
    fs.closeSync(fd);
    const second = await until(() => listShots().length === 2 ? listShots() : null);
    check('"snip-screen" on the pipe takes another', !!second, listShots());

    // ── The pipe's other word for Atmos: Super tapped alone (launcher) ──
    step('launcher');
    // In the session the command bar opens in the taskbar (taskbar.js).
    const barOpen = () => page.evaluate(() => !!document.getElementById('sidebar-footer')?.classList.contains('is-commanding'));
    const say = word => { const fd = fs.openSync(pipe, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); fs.writeSync(fd, `${word}\n`); fs.closeSync(fd); };
    say('launcher');
    check('"launcher" (Super tapped alone) opens the command bar, in the taskbar', await until(barOpen, 5000));
    say('launcher');
    check('…and a second closes it', await until(async () => !(await barOpen()), 5000));

    // ── A region without slurp says what to install ──
    if (!fs.existsSync('/usr/bin/slurp')) {
      await sleep(1100); // a new second, a new name either way
      const region = await page.evaluate(() => window.atmosCore.snip.run('region'));
      const error = await until(() => page.evaluate(() => document.querySelector('.atmos-toast.is-error.is-showing .atmos-toast-detail')?.textContent || null));
      check('without slurp, a region says to install it, in an error toast', region?.ok === false && /slurp isn’t installed/.test(error || ''), { region, error });
    }
  } catch (error) {
    details.error = error.stack || String(error);
  }
  step('quitting');
  // Quit as the session does and wait for the exit (as session.cjs).
  if (app) {
    const exited = new Promise(resolve => app.process().once('exit', resolve));
    // Not awaited: Atmos exits mid-call, so its answer may never come.
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]) === false) {
      details.quit = 'Atmos did not quit within 15 s';
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    // No app.close(): after an exit it waits for ever on the debugger's
    // connection; the process.exit below ends Playwright's side.
  }
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(passed === total && !details.error ? 0 : 1);
})();
