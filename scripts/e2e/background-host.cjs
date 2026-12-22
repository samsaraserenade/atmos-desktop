// The hidden background window and the relay between Atmos's page windows
// (frame-relay.cjs), in the Atmos session
// with the shell's windows, on a Wayland display (headless sway will do),
// against a stand-in Hyprland in this run's own runtime folder. No
// compositor is started and no real Hyprland is reached.
//   - the background window: made once something is asked of it (or as Atmos
//     starts, with an extension in it), never shown, on background.html;
//   - a ping each way through the main process, answered by the other window;
//   - the background window speaks for no extension yet, and calls none of
//     the desktop's channels (settings, apps, the shell's messages);
//   - gone (a crash): another as it's next asked, and the relay works again;
//   - with the shell's windows off: no background window.
// Usage: node scripts/e2e/background-host.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'background-host'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('background-host.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();

/** Atmos in the session against a stand-in Hyprland; `act(app, page)`, then quit. */
async function withAtmos({ shellWindows }, act) {
  const { home, env, installRoot } = isolatedEnv('atmos-background-');
  if (!shellWindows) pageTaskbar(installRoot);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  let clients = [];
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${path.join(home, 'none')}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  try {
    const pid = await app.evaluate(() => process.pid);
    clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 1, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await act(app, page);
  } finally {
    const exited = new Promise(resolve => app.process().once('exit', resolve));
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const backgroundPage = async app => {
  for (let i = 0; i < 100; i++) {
    const found = app.windows().find(w => !w.isClosed() && w.url() === 'atmos-app://local/background.html');
    if (found) return found;
    await sleep(100);
  }
  return null;
};
const ping = (from, target, payload) => from.evaluate(async ({ target, payload }) => {
  try { return await window.atmosCore.frameRelay.request('ping', 'core', target, payload); } catch (error) { return { refused: String(error.message || error) }; }
}, { target, payload });

(async () => {
  try {
    current = 'the shell\'s windows on';
    await withAtmos({ shellWindows: true }, async (app, page) => {
      await sleep(1500);
      check('no background window while no extension lives there and nothing asked it anything', !app.windows().some(w => !w.isClosed() && w.url().endsWith('/background.html')));
      const first = await ping(page, 'window:background', 'first');
      check('asked something, it\'s made, and answers', first?.pong === 'first', first);
      const background = await backgroundPage(app);
      const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => ({ title: win.getTitle(), url: win.webContents.getURL(), visible: win.isVisible() })));
      const host = windows.find(win => win.url === 'atmos-app://local/background.html');
      check('the background window is made, on background.html', !!background && !!host && host.title === 'Atmos Background', windows);
      check('…and never shown', host && host.visible === false, host);

      current = 'pings';
      await background?.waitForFunction(() => !!window.atmosCore?.frameRelay, null, { timeout: 15000 }).catch(() => {});
      await sleep(500);
      const there = await ping(page, 'window:background', 'from the desktop');
      check('a ping from the desktop is answered by the background window, through the main process', there?.pong === 'from the desktop' && there?.from === 'background.html', there);
      const back = await ping(background, 'window:desktop', 'from the background');
      check('…and one from the background window by the desktop', back?.pong === 'from the background' && back?.from === 'index.html', back);

      current = 'what the background window may not do';
      const refused = await background.evaluate(async () => {
        const core = window.atmosCore;
        const attempt = async call => { try { const value = await call(); return value === null || value === undefined || value?.ok === false || value?.refused === true ? 'refused' : JSON.stringify(value).slice(0, 80); } catch (error) { return `refused: ${String(error.message).slice(-60)}`; } };
        return {
          speakForFinance: await attempt(() => core.frameRelay.request('ping', 'plugin:finance', 'window:desktop', null)),
          setAutohide: await attempt(() => core.display.setAutohide(true)),
          appsList: await attempt(() => core.apps.list()),
          windowsList: await attempt(() => core.windows.list()),
          savedState: await attempt(() => core.shellState.load()),
        };
      });
      check('the background window speaks for no extension yet', /may not speak for plugin:finance/.test(refused.speakForFinance), refused);
      check('…and calls none of the desktop\'s channels (settings, apps, windows, saved state)', ['setAutohide', 'appsList', 'windowsList', 'savedState'].every(name => /^refused/.test(refused[name])), refused);
      await page.evaluate(() => { window.__shellHeard = []; window.atmosCore.shellLink.onMessage((topic, payload) => window.__shellHeard.push(topic)); });
      await background.evaluate(() => window.atmosCore.shellLink.send('open-settings', null));
      await sleep(400);
      const heard = await page.evaluate(() => window.__shellHeard);
      check('…nor the shell\'s messages to the desktop', heard.length === 0, heard);

      current = 'a crash';
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Background')?.webContents.forcefullyCrashRenderer());
      await sleep(300);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Background')?.destroy());
      const afterCrash = await ping(page, 'window:background', 'again');
      const again = app.windows().find(w => !w.isClosed() && w.url() === 'atmos-app://local/background.html' && w !== background);
      check('gone: another as it\'s next asked, and the relay works again', !!again && afterCrash?.pong === 'again', afterCrash);
    });

    current = 'the shell\'s windows off';
    await withAtmos({ shellWindows: false }, async app => {
      await sleep(2000);
      const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.webContents.getURL()));
      check('with the shell\'s windows off: no background window', !windows.some(url => url.includes('background.html')), windows);
    });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
