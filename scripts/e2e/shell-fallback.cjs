// The shell's windows failing never takes Atmos with them for good
// (shell-guard.cjs), in the Atmos session on a Wayland
// display (headless sway will do), against a stand-in Hyprland in this run's
// own runtime folder. No compositor is started and no real Hyprland is reached.
//   - started with the shell's windows, it's marked while they're on (and
//     cleared as Atmos quits as it should);
//   - a shell window's page crashing: noted for this login, and Atmos starts
//     again (exit 75: the session starts it again);
//   - started again that login: the taskbar in Atmos's window, no shell
//     windows, and a notice saying why;
//   - Atmos ended while starting them (the mark still there, as after
//     8 October's crash on Hyprland): the next start gives way too;
//   - Settings turning it on tries again;
//   - a new login: an earlier login's marks mean nothing, even with the
//     runtime folder kept (another session open); the shell's windows again;
//   - stopped by a signal (logging out): no crash, nothing noted;
//   - an update since login (the rules Hyprland runs predate this Atmos, or
//     their file changed since): Atmos keeps to its one window, its taskbar
//     there and working, and says "log out to finish updating"; the rules
//     as installed (contract and checksum matching): its shell windows.
// Usage: node scripts/e2e/shell-fallback.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-fallback'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-fallback.cjs: needs a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-shell-fallback-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const marks = path.join(runtime, 'atmos');
const STARTING = path.join(marks, 'shell-windows-starting');
const FAILED = path.join(marks, 'shell-windows-failed');
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

// Every shell here is a stand-in that only writes down what it's given, in place before Atmos's own code (electron -r):
// Update's line would install a package on this computer.
const PTY = require.resolve('node-pty');
const STAND_IN = path.join(home, 'stand-in-shell.cjs');
fs.writeFileSync(STAND_IN, `globalThis.__typed = [];
const pty = require(${JSON.stringify(PTY)});
pty.spawn = () => ({ pid: 0, write: data => { globalThis.__typed.push(data); }, onData() {}, onExit() {}, pause() {}, resume() {}, resize() {}, kill() {} });
pty.spawn.standIn = true;
`);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();

let clients = [];
// What the stand-in answers to Atmos's hyprland.lua check (hypr.cjs luaReport); 'ok' as for any eval unless a scenario says.
let luaAnswer = 'ok';
const MONITORS = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request.startsWith('/eval local a = atmosLua;')) { socket.end(luaAnswer); return; }
  socket.end(request === 'j/clients' ? JSON.stringify(clients) : request === 'j/monitors' ? MONITORS : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(() => {});

/** Atmos in the session; `act(app, page)`; resolves its exit code (quit by the test if it's still there). */
async function run(act) {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: ['-r', STAND_IN, repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const exited = new Promise(resolve => app.process().once('exit', code => resolve(code)));
  try {
    const pid = await app.evaluate(() => process.pid);
    clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await act(app, page);
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  }
  const code = await Promise.race([exited, sleep(4000).then(() => 'still running')]);
  if (code === 'still running') {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    return Promise.race([exited, sleep(15000).then(() => { try { app.process().kill('SIGKILL'); } catch { /* gone */ } return 'killed'; })]);
  }
  return code;
}
const shellPages = app => app.windows().filter(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html')).map(w => new URL(w.url()).searchParams.get('surface'));
const waitShell = async app => { for (let i = 0; i < 100; i++) { const found = shellPages(app); if (found.includes('bar')) return found; await sleep(100); } return shellPages(app); };

(async () => {
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));

    current = 'a shell window crashing';
    const crashed = await run(async app => {
      const surfaces = await waitShell(app);
      check('started with the shell\'s windows (the taskbar, the bar, Alt+Tab, the flyouts)', ['taskbar', 'bar', 'switcher', 'flyout'].every(name => surfaces.includes(name)), surfaces);
      check('…marked while they\'re on (a crash at any point is found at the next start)', fs.existsSync(STARTING));
      current = 'crashing the bar\'s page';
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Command Bar')?.webContents.forcefullyCrashRenderer());
    });
    const noted = fs.existsSync(FAILED) ? fs.readFileSync(FAILED, 'utf8') : '';
    check('a shell window\'s page crashing: Atmos starts again (exit 75, the session\'s), and it\'s noted for this login', crashed === 75 && /bar window/.test(noted), { crashed, noted });

    current = 'started again, this login';
    await run(async (app, page) => {
      await sleep(2500);
      const surfaces = shellPages(app);
      const desktop = await page.evaluate(() => ({ shell: document.documentElement.dataset.shell !== undefined, taskbar: !!document.querySelector('#sidebar-footer.is-taskbar'), toast: [...document.querySelectorAll('.atmos-toast')].map(element => element.textContent.replace(/\s+/g, ' ').trim()) }));
      const fullscreen = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'ATMOS')?.isFullScreen());
      check('started again that login: no shell windows, the taskbar in Atmos\'s window', surfaces.length === 0 && !desktop.shell && desktop.taskbar && fullscreen === true, { surfaces, desktop, fullscreen });
      check('…and a notice saying why', desktop.toast.some(text => /taskbar is in Atmos's window/.test(text) && /bar window/.test(text)), desktop.toast);
      const notice = await page.evaluate(() => {
        const toast = document.querySelector('.atmos-toast');
        const detail = toast?.querySelector('.atmos-toast-detail');
        const cut = detail ? getComputedStyle(detail).whiteSpace === 'nowrap' : null;
        toast?.querySelector('.atmos-toast-text')?.click();
        return { title: detail?.title || '', cut, unfolded: detail ? getComputedStyle(detail).whiteSpace !== 'nowrap' : null };
      });
      check('…its whole reason shown on hover (its title) and unfolded on a click', /bar window/.test(notice.title) && notice.title.length > 40 && notice.cut === true && notice.unfolded === true, notice);
      await page.screenshot({ path: path.join(out, 'fallback.png') }).catch(() => {});
    });

    current = 'Settings tries again';
    await run(async (app, page) => {
      await page.evaluate(() => window.atmosCore.display.setShellWindows(true));
      check('Settings turning it on tries again: this login\'s note goes', !fs.existsSync(FAILED));
    });

    current = 'Atmos ended while starting them';
    fs.rmSync(FAILED, { force: true });
    fs.writeFileSync(STARTING, `E2E\n12345 ${Date.now()} 1\n`); // as Atmos left it this login, ended on Hyprland as it started them, the second time running
    await run(async app => {
      await sleep(2500);
      const surfaces = shellPages(app);
      const noted2 = fs.existsSync(FAILED) ? fs.readFileSync(FAILED, 'utf8') : '';
      check('Atmos ended while starting them: the next start gives way, noted for this login', surfaces.length === 0 && /stopped while the taskbar was a window of its own/.test(noted2) && !fs.existsSync(STARTING), { surfaces, noted2 });
    });

    current = 'a new login';
    // The runtime folder kept (another session of yours still open): this login's marks, from an earlier login.
    fs.writeFileSync(FAILED, 'an-earlier-login\nAtmos stopped while the taskbar was a window of its own\n0\n');
    await run(async app => {
      const surfaces = await waitShell(app);
      check('a new login: an earlier login\'s marks mean nothing (even with the runtime folder kept); the shell\'s windows again', surfaces.includes('taskbar') && surfaces.includes('bar') && !fs.existsSync(FAILED), surfaces);
    });
    check('…and quitting as it should leaves no mark', !fs.existsSync(STARTING) && !fs.existsSync(FAILED));

    const { HYPRLAND_LUA_CONTRACT, fnv1a } = require('../../core/js/core/hyprland-lua-check.cjs');
    const pendingLook = async (app, page) => {
      await sleep(2500);
      return {
        surfaces: shellPages(app),
        desktop: await page.evaluate(async () => {
          const bar = document.querySelector('#sidebar-footer.is-taskbar');
          const box = bar?.getBoundingClientRect();
          const hit = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : null;
          return { shell: document.documentElement.dataset.shell !== undefined, taskbar: !!bar, taskbarClickable: !!hit && bar.contains(hit), toast: [...document.querySelectorAll('.atmos-toast')].map(element => element.textContent.replace(/\s+/g, ' ').trim()) };
        }),
        pending: await page.evaluate(() => window.atmosCore.updatePending()),
      };
    };
    current = 'an update since login: the rules from before it';
    luaAnswer = 'error: [string "local a = atmosLua; error(string.format(\"atmo..."]:1: attempt to index a nil value (local \'a\')';
    await run(async (app, page) => {
      const seen = await pendingLook(app, page);
      check('an update since login (Hyprland runs rules from before it): Atmos keeps to its window, its taskbar there taking clicks, no shell windows',
        seen.surfaces.length === 0 && !seen.desktop.shell && seen.desktop.taskbar && seen.desktop.taskbarClickable, seen);
      check('…and says "log out to finish updating", with why', seen.desktop.toast.some(text => /Log out to finish updating/.test(text) && /from before this update/.test(text)) && /from before this update/.test(seen.pending?.why), seen);
    });
    current = 'the AppImage updated without its package';
    const old = path.join(home, 'old-hyprland.lua');
    fs.writeFileSync(old, `atmosLua = { contract = ${HYPRLAND_LUA_CONTRACT - 1} }\n`);
    luaAnswer = `error: atmos-lua ${HYPRLAND_LUA_CONTRACT - 1} ${fnv1a(fs.readFileSync(old))} ${old}`;
    await run(async (app, page) => {
      const seen = await pendingLook(app, page);
      check('the AppImage updated without its package (the rules installed are old too): its own window, and "finish updating" by the package, not only logging out', seen.surfaces.length === 0 && seen.desktop.taskbarClickable
        && seen.pending?.package === true && seen.desktop.toast.some(text => /Finish updating Atmos/.test(text) && /atmos\.you\/install/.test(text) && !/Log out to finish/.test(text)), seen);
      await page.screenshot({ path: path.join(out, 'one-more-step.png') }).catch(() => {});
      check('…the clock on it, an extension or not', await page.evaluate(() => /^\d/.test(document.querySelector('[data-tray="plugin:clock"]:not([hidden]) .taskbar-slot-text')?.textContent || '')));
      // Never pressed unless the stand-in shell is what every Terminal here gets: the line would run for real.
      const stood = await app.evaluate((_electronModule, where) => Array.isArray(globalThis.__typed) && process.mainModule.require(where).spawn.standIn === true, PTY);
      check('…(the stand-in shell is in place)', stood);
      const typed = async () => { for (let i = 0; i < 50; i++) { const lines = await app.evaluate(() => globalThis.__typed); if (lines.length) return lines; await sleep(100); } return []; };
      const line = 'curl -fsSL https://atmos.you/install | bash\r';
      if (stood) {
        const press = () => page.evaluate(() => window.atmosCore.installPackage());
        await page.locator('.atmos-toast button', { hasText: 'Update' }).click();
        let lines = await typed();
        check('…Update runs the installer in the Terminal, in Atmos\'s own window', lines.length === 1 && lines[0] === line, lines);
        const tabs = await page.evaluate(() => document.querySelectorAll('.terminal-view').length);
        await app.evaluate(() => { globalThis.__typed = []; });
        const again = await press();
        lines = await typed();
        check('…and in a tab of its own with the Terminal already open', again === true && lines.length === 1 && lines[0] === line && await page.evaluate(() => document.querySelectorAll('.terminal-view').length) === tabs + 1, { again, lines });
      }
    });
    current = 'an update since login: the file changed';
    const rules = path.join(home, 'hyprland.lua');
    fs.writeFileSync(rules, '-- the rules as installed now\n');
    luaAnswer = `error: atmos-lua ${HYPRLAND_LUA_CONTRACT} ${(fnv1a(Buffer.from('-- the rules as read at login\n')))} ${rules}`;
    await run(async (app, page) => {
      const seen = await pendingLook(app, page);
      check('…the same when the rules\' file changed since login (its checksum)', seen.surfaces.length === 0 && /changed since you logged in/.test(seen.pending?.why), seen);
    });
    current = 'the rules as installed';
    luaAnswer = `error: atmos-lua ${HYPRLAND_LUA_CONTRACT} ${fnv1a(fs.readFileSync(rules))} ${rules}`;
    await run(async (app, page) => {
      const surfaces = await waitShell(app);
      const pending = await page.evaluate(() => window.atmosCore.updatePending());
      check('…and the rules as installed (contract and checksum matching): the shell\'s windows, nothing pending', surfaces.includes('taskbar') && pending === null, { surfaces, pending });
    });
    luaAnswer = 'ok';

    current = 'stopped by a signal';
    await run(async app => {
      await waitShell(app);
      app.process().kill('SIGTERM'); // logging out
    });
    check('stopped by a signal (logging out) is no crash: no mark left, the next start has its windows', !fs.existsSync(STARTING) && !fs.existsSync(FAILED));
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
