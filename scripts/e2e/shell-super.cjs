// Super tapped alone opens the command bar, and it stays open for typing
// (hyprland.lua superTap; launcher/bar.js; shell-host.cjs refocusBar), in the
// Atmos session with the shell's windows, on a Wayland display (headless
// sway), against a stand-in Hyprland in this run's own runtime folder. The
// keys go through linux/hyprland.lua itself (hypr-keys.lua: Hyprland 0.56's
// binds, its release binds shadowed as Hyprland shadows them); where Atmos
// gives the keyboard (a focus it asks the stand-in for), sway gives it; the
// bar's window losing it is raised in it (headless sway has no keyboard, so
// no window ever loses one). No real Hyprland is reached.
//   8 October 2026: a Super tap opened the bar and it closed at once (the
//   bar's window lost the keyboard as it opened); Alt+\ was fine.
//   - a Super tap opens the bar, and it stays open; typed in, the desktop
//     window has the text;
//   - the keyboard taken away as it opens: the bar takes it back, stays
//     open, and the session's log says so;
//   - a second tap closes it; Esc closes it;
//   - Super+Shift+S (the snipping tool) and Super+Tab never open it;
//   - the pointer moved over another window while it's open (8 October:
//     focus follows the mouse, the bar lost the keyboard and closed): it
//     stays open and takes typing (Atmos has Hyprland's keyboard stop
//     following the mouse while it's open, and back once it closes);
//   - the keyboard taken away later (a click on another window): it closes.
// Usage: node scripts/e2e/shell-super.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-super'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-super.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
// The headless sway this runs in: its IPC, to give the keyboard as Hyprland would.
const swaySock = fs.readdirSync(process.env.XDG_RUNTIME_DIR).find(name => /^sway-ipc\..*\.sock$/.test(name));
const sway = criteria => { try { execFileSync('swaymsg', ['-s', path.join(process.env.XDG_RUNTIME_DIR, swaySock), `${criteria} focus`], { stdio: 'ignore' }); } catch { /* not there yet */ } };

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();
const waitFor = async (fn, test, tries = 40, every = 100) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

(async () => {
  if (!swaySock) { check('a headless sway to run in', false); process.exit(1); }
  const { home, env } = isolatedEnv('atmos-shell-super-');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [] };
  const titles = { '0xa1': '^ATMOS$', '0xa3': '^Atmos Command Bar$' };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) {
      const text = request.slice(6);
      hypr.evals.push(text);
      // A focus Atmos asks for: sway gives it.
      for (const [address, title] of Object.entries(titles)) if (text.includes(lua.focusWindow(address))) sway(`[title="${title}"]`);
    }
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  // linux/hyprland.lua's keys: what it says, launcher on Atmos's control channel (the rest noted only).
  const keys = spawn('lua', [path.join(__dirname, 'hypr-keys.lua'), path.join(repo, 'linux', 'hyprland.lua')], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOME: os.tmpdir(), XDG_STATE_HOME: os.tmpdir() } });
  const waiting = [], said = [];
  readline.createInterface({ input: keys.stdout }).on('line', line => {
    const verb = /^exec \/usr\/bin\/atmos-control (\S+)$/.exec(line)?.[1];
    if (verb) { said.push(verb); if (verb === 'launcher') fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'launcher\n'); }
    else if (line.startsWith('dispatch ')) said.push(line);
    else if (line === 'done') waiting.shift()?.();
  });
  const key = (verb, code, sym) => new Promise(resolve => { waiting.push(resolve); keys.stdin.write(`${verb} ${code} ${sym}\n`); });
  const tapSuper = async () => { await key('press', 133, 'Super_L'); await key('release', 133, 'Super_L'); };
  let app;
  const logs = [];
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${path.join(home, 'none')}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    app.process().stdout.on('data', data => logs.push(String(data)));
    app.process().stderr.on('data', data => logs.push(String(data)));
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 0 }), client('0xa3', 'Atmos Command Bar', { at: [8, 1188], size: [720, 480], pinned: true, focusHistoryID: 3 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await sleep(1500);
    const barOpen = () => page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).isCommandBarOpen());
    const barWindow = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=bar'));
    const stays = async ms => { for (let end = Date.now() + ms; Date.now() < end;) { if (!(await barOpen())) return false; await sleep(80); } return true; };

    current = 'a Super tap';
    await tapSuper();
    const opened = await waitFor(barOpen, Boolean);
    const stayed = await stays(1200);
    await barWindow.keyboard.type('rev/the', { delay: 20 });
    const typed = await waitFor(() => page.evaluate(() => document.querySelector('#command-bar-list') ? true : true).then(() => barWindow.evaluate(() => document.querySelector('.bar-window input')?.value)), value => value === 'rev/the');
    check('a Super tap opens the command bar, and it stays open for typing', opened === true && stayed && typed === 'rev/the', { opened, stayed, typed, said });

    current = 'a second tap';
    await tapSuper();
    const closedByTap = await waitFor(barOpen, value => value === false);
    check('…a second tap closes it', closedByTap === false, closedByTap);

    current = 'the keyboard taken away as it opens';
    await sleep(400);
    const mark = hypr.evals.length;
    await tapSuper();
    await waitFor(barOpen, Boolean);
    // Hyprland handing the keyboard elsewhere as the bar opens: the bar's window loses it
    // (raised here: headless sway has no keyboard, so no window ever loses one).
    await barWindow.evaluate(() => window.dispatchEvent(new Event('blur')));
    const keptOpen = await stays(1200);
    const takenBack = hypr.evals.slice(mark).filter(text => text.includes(lua.focusWindow('0xa3'))).length >= 2;
    const logged = logs.join('').includes('the command bar lost the keyboard as it opened');
    check('…the keyboard taken away as it opens (Hyprland settling): the bar takes it back and stays open, and the session\'s log says so', keptOpen && takenBack && logged, { keptOpen, takenBack, logged });

    current = 'Esc';
    await barWindow.evaluate(() => document.querySelector('.bar-window input')?.focus());
    await barWindow.keyboard.press('Escape');
    const closedByEsc = await waitFor(barOpen, value => value === false);
    check('…Esc closes it', closedByEsc === false, closedByEsc);

    current = 'Super combos';
    said.length = 0;
    await key('press', 133, 'Super_L'); await key('press', 50, 'Shift_L'); await key('press', 39, 's'); await key('release', 39, 's'); await key('release', 50, 'Shift_L'); await key('release', 133, 'Super_L');
    await key('press', 133, 'Super_L'); await key('press', 23, 'Tab'); await key('release', 23, 'Tab'); await key('release', 133, 'Super_L');
    await sleep(800);
    check('Super+Shift+S (the snipping tool) and Super+Tab never open it', !said.includes('launcher') && said.includes('snip-ready') && said.includes('dispatch canvas.fit') && (await barOpen()) === false, { said: [...said] });

    current = 'the pointer over another window';
    // Hyprland configured to follow the mouse (input.follow_mouse 1, as hyprland.lua was until 9 October;
    // it's click to focus now, where atmosShell.barOpen changes nothing): the keyboard follows it unless Atmos
    // said a popup is open (hyprland.lua atmosShell.barOpen).
    const followsMouse = () => {
      for (let i = hypr.evals.length - 1; i >= 0; i--) {
        if (hypr.evals[i].includes('atmosShell.barOpen(true)')) return false;
        if (hypr.evals[i].includes('atmosShell.barOpen(false)')) return true;
      }
      return true;
    };
    const followsBefore = followsMouse();
    await tapSuper();
    await waitFor(barOpen, Boolean);
    await sleep(900); // past the first moments (bar.js's grace): what loses it now closes
    const followsOpen = followsMouse();
    // The pointer crosses the desktop window: with the keyboard following the mouse, it goes there.
    if (followsMouse()) { sway('[title="^ATMOS$"]'); await barWindow.evaluate(() => window.dispatchEvent(new Event('blur'))); }
    const stillOpen = await stays(1200);
    await barWindow.evaluate(() => document.querySelector('.bar-window input')?.focus());
    await barWindow.keyboard.type('rev/the', { delay: 20 });
    const typedAfter = await waitFor(() => barWindow.evaluate(() => document.querySelector('.bar-window input')?.value), value => /rev\/the$/.test(value || ''));
    // Esc clears what's typed first, then closes.
    for (let i = 0; i < 3 && await barOpen(); i++) { await barWindow.keyboard.press('Escape'); await sleep(250); }
    const closedAfter = await waitFor(barOpen, value => value === false);
    const followsClosed = await waitFor(async () => followsMouse(), Boolean);
    check('the pointer moved over another window while it\'s open: it stays open and takes typing; the keyboard follows the mouse again once it closes',
      followsBefore && !followsOpen && stillOpen && /rev\/the$/.test(typedAfter || '') && closedAfter === false && followsClosed === true,
      { followsBefore, followsOpen, stillOpen, typedAfter, closedAfter, followsClosed });

    current = 'a click elsewhere, later';
    await tapSuper();
    await waitFor(barOpen, Boolean);
    await sleep(900);
    await barWindow.evaluate(() => window.dispatchEvent(new Event('blur')));
    const closedLater = await waitFor(barOpen, value => value === false);
    check('the keyboard taken away later (a click on another window): it closes', closedLater === false, closedLater);
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) {
      const exited = new Promise(resolve => app.process().once('exit', resolve));
      app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
        try { app.process().kill('SIGKILL'); } catch { /* gone */ }
      }
    }
    keys.kill();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
