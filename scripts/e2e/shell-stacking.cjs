// What's on top is what takes the clicks (hypr.cjs raiseWindow; hyprland.lua
// atmosMax), in the Atmos session with the shell's windows, on a Wayland
// display (headless sway will do), against a model of Hyprland 0.56's
// stacking (hypr-model.lua: linux/hyprland.lua itself, and the Lua Atmos
// sends, run against windows kept there as Hyprland's source keeps them),
// in this run's own runtime folder. No compositor is started and no real
// Hyprland is reached.
//   8 October 2026: Finance maximised; the Browser (the desktop window)
//   brought forward from the taskbar; Finance chosen again from the taskbar
//   or Alt+Tab got the keyboard but stayed drawn under the desktop window,
//   and the sidebar beside it was black.
//   - Finance maximised from its title bar fills the work area, floating
//     (Atmos's maximise, not Hyprland's);
//   - the desktop window brought forward (its panel on the taskbar), then
//     Finance from the taskbar: Finance on top and taking the click;
//   - the same with Alt+Tab;
//   - Finance asking to be maximised itself (an app's request) is made
//     Atmos's maximise the same way;
//   - the taskbar set to hide itself: the maximised window follows the work area;
//   - rev/restack: a stuck state (a window Hyprland maximised, another let
//     over it) put right: what's drawn on top is the window with the
//     keyboard, and takes the clicks; the maximised one Atmos's way.
// Usage: node scripts/e2e/shell-stacking.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const { isolatedEnv, atmosWindow, installCommunityPanel, showCommunityPanel } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-stacking'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-stacking.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 50, every = 120) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

// The model of Hyprland, one line each way.
const model = spawn('lua', [path.join(__dirname, 'hypr-model.lua'), path.join(repo, 'linux', 'hyprland.lua')], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOME: os.tmpdir(), XDG_STATE_HOME: os.tmpdir() } });
const answers = [];
let buffered = '';
model.stdout.on('data', data => {
  buffered += data;
  for (let at; (at = buffered.indexOf('\n')) >= 0;) { const line = buffered.slice(0, at); buffered = buffered.slice(at + 1); answers.shift()?.(line); }
});
let chain = Promise.resolve();
const ask = text => (chain = chain.then(() => new Promise(resolve => { answers.push(resolve); model.stdin.write(`${text.replace(/\n/g, ' ')}\n`); })));

(async () => {
  const { home, env, installRoot } = isolatedEnv('atmos-shell-stacking-');
  // A panel in Atmos's own window (every bundled one has a window of its own since step 6c).
  installCommunityPanel(installRoot);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const sockets = new Set();
  const send = line => { for (const socket of sockets) socket.write(`${line}\n`); };
  let lastFocus = null;
  // After what Atmos sent, Hyprland's events: the keyboard's window, and "something moved" (Atmos reads the list again).
  const afterwards = async () => {
    const focused = await ask('focused');
    if (focused !== lastFocus && focused !== 'none') { lastFocus = focused; send(`activewindowv2>>${focused.slice(2)}`); }
    send('movewindowv2>>0,1,1');
  };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', async data => {
    const request = String(data);
    if (request === 'j/clients') socket.end(await ask('clients'));
    else if (request === 'j/monitors') socket.end(monitors);
    else if (request.startsWith('/eval ')) { const answer = await ask(`eval ${request.slice(6)}`); socket.end(answer === 'ok' ? 'ok' : answer); void afterwards(); }
    else socket.end('unknown request');
  }));
  const events = net.createServer(socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    await ask(`map 0xa1 ${pid} 0 0 3072 1728 1 1 atmos ATMOS`);
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await showCommunityPanel(page);
    send('activewindowv2>>a1');
    lastFocus = '0xa1';
    const desktop = fn => page.evaluate(fn);

    current = 'Finance\'s window';
    const financeId = await desktop(async () => (await import('atmos-core/core/panel-registry.js')).listPanelPlugins().find(panel => panel.label === 'Sable')?.id ?? null);
    await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), financeId);
    let finance = null;
    for (let i = 0; i < 100 && !finance; i++) {
      finance = app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${financeId}`));
      if (!finance || !(await finance.evaluate(() => window.__atmosPanelReady === true).catch(() => false))) { finance = null; await sleep(100); }
    }
    // Hyprland maps it, gives it the keyboard; Atmos hears of it.
    await ask(`map 0xb1 ${pid} 100 80 1100 700 1 1 atmos Sable`);
    await ask('eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == \'0xb1\' then w = c end end; hl.dispatch(hl.dsp.focus({ window = w }))');
    send('openwindow>>b1,1,atmos,Sable');
    await afterwards();
    await sleep(1200);
    await ask('tick');

    current = 'maximised from its title bar';
    await finance.click('.panel-titlebar-buttons [data-action="maximise"]');
    await sleep(800);
    await ask('tick');
    const clients = JSON.parse(await ask('clients'));
    const max = clients.find(item => item.address === '0xb1');
    // Its corners square, Hyprland's (set_prop) and its own page's.
    await ask('tick'); await ask('tick');
    const rounding = JSON.parse(await ask('window 0xb1')).rounding;
    send('movewindowv2>>b1,1,1');
    const squarePage = await finance.waitForFunction(() => document.documentElement.hasAttribute('data-square'), null, { timeout: 4000 }).then(() => true, () => false);
    const radius = await finance.evaluate(() => getComputedStyle(document.body).borderTopLeftRadius);
    // The page's corner follows Hyprland's (panel.css): what's inside clipped to its edge's curve while round (24 Oct).
    check('…its corners square while maximised: Hyprland\'s rounding 0, and its page\'s', rounding === '0' && squarePage && radius === '0px', { rounding, squarePage, radius });
    check('Finance maximised fills the work area, floating, Atmos\'s maximise (not Hyprland\'s)',
      max?.at?.[0] === 0 && max?.size?.[0] === 3072 && max?.size?.[1] === 1728 - 54 && max.fullscreen === 0 && max.floating === true,
      { max });

    current = 'the desktop forward, Finance back from the taskbar';
    const taskbar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
    await taskbar.evaluate(() => document.querySelector('.taskbar-entry[data-kind="panel"]')?.click());
    await sleep(800);
    const desktopFront = await ask('top 1000 500');
    await waitFor(() => taskbar.evaluate(id => !!document.querySelector(`.taskbar-entry[data-id="panel:${id}"]`), financeId), Boolean);
    await taskbar.evaluate(id => document.querySelector(`.taskbar-entry[data-id="panel:${id}"]`)?.click(), financeId);
    await sleep(800);
    const onTop = await ask('top 1000 500');
    const clicked = await ask('click 1000 500');
    await afterwards();
    check('the desktop window brought forward (the taskbar), then Finance from the taskbar: Finance on top and taking the click',
      desktopFront === '0xa1' && onTop === '0xb1' && clicked === '0xb1', { desktopFront, onTop, clicked });

    current = 'the same with Alt+Tab';
    await taskbar.evaluate(() => document.querySelector('.taskbar-entry[data-kind="panel"]')?.click());
    await sleep(800);
    const desktopAgain = await ask('top 1000 500');
    fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'switcher-next\n');
    const switcher = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=switcher'));
    for (let i = 0; i < 12; i++) {
      const lit = await waitFor(() => switcher.evaluate(() => document.querySelector('.switcher-entry.active .switcher-entry-label')?.textContent ?? null), Boolean);
      if (lit === 'Sable') break;
      fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'switcher-next\n');
      await sleep(250);
    }
    fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'switcher-commit\n');
    await sleep(800);
    const altTabbed = await ask('top 1000 500');
    const altClicked = await ask('click 1000 500');
    await afterwards();
    check('…and with Alt+Tab: Finance on top and taking the click', desktopAgain === '0xa1' && altTabbed === '0xb1' && altClicked === '0xb1', { desktopAgain, altTabbed, altClicked });

    current = 'an app asking to be maximised';
    await finance.click('.panel-titlebar-buttons [data-action="maximise"]'); // back first
    await sleep(600);
    await ask('tick');
    const back = JSON.parse(await ask('clients')).find(item => item.address === '0xb1');
    await ask('tick');
    send('movewindowv2>>b1,1,1');
    const roundAgain = await finance.waitForFunction(() => !document.documentElement.hasAttribute('data-square'), null, { timeout: 4000 }).then(() => true, () => false);
    const roundingBack = JSON.parse(await ask('window 0xb1')).rounding;
    const radiusBack = await finance.evaluate(() => getComputedStyle(document.body).borderTopLeftRadius);
    check('…and round again once put back: the theme\'s corners (6) said by value (Hyprland\'s "unset" left 0), and its page\'s (6 px)', roundAgain && roundingBack === '6' && radiusBack === '6px', { roundAgain, roundingBack, radiusBack });

    current = 'the corners at 16';
    // Settings → Appearance → Style → Corners on Atmos Dark: every window told (27 Oct).
    await desktop(async () => (await import('atmos-core/core/appearance.js')).setWindowCorners(16));
    const roundingSixteen = await waitFor(async () => { await ask('tick'); return JSON.parse(await ask('window 0xb1')).rounding; }, value => value === '16', 40, 150);
    const radiusSixteen = await waitFor(() => finance.evaluate(() => getComputedStyle(document.body).borderTopLeftRadius), value => value === '16px', 40, 150);
    const themeSixteen = await desktop(async () => (await import('atmos-core/core/appearance.js')).getAppTheme());
    await desktop(async () => (await import('atmos-core/core/appearance.js')).setWindowCorners(6));
    const roundingOwn = await waitFor(async () => { await ask('tick'); return JSON.parse(await ask('window 0xb1')).rounding; }, value => value === '6', 40, 150);
    check('the corners set to 16 (Settings → Appearance → Style): Atmos Dark still, Hyprland told (Finance\'s window 16) and its page drawn at 16 px; back at 6',
      roundingSixteen === '16' && radiusSixteen === '16px' && themeSixteen === 'atmos-dark' && roundingOwn === '6', { roundingSixteen, radiusSixteen, themeSixteen, roundingOwn });
    await ask('request-max 0xb1');
    await ask('tick');
    await afterwards();
    const asked = JSON.parse(await ask('clients')).find(item => item.address === '0xb1');
    check('…put back from where it was; then the app itself asking to be maximised: Atmos\'s maximise too',
      back?.size?.[0] < 3072 && asked?.fullscreen === 0 && asked?.size?.[0] === 3072, { back, asked });

    current = 'the taskbar hiding itself';
    await desktop(() => window.atmosCore.display.setAutohide(true));
    const followed = await waitFor(async () => JSON.parse(await ask('clients')).find(item => item.address === '0xb1'), item => item?.size?.[1] === 1728, 40, 150);
    await desktop(() => window.atmosCore.display.setAutohide(false));
    const followedBack = await waitFor(async () => JSON.parse(await ask('clients')).find(item => item.address === '0xb1'), item => item?.size?.[1] === 1728 - 54, 40, 150);
    check('the taskbar set to hide itself: the maximised window follows the work area (all of the height), and back', followed?.size?.[1] === 1728 && followed?.at?.[1] === 0 && followedBack?.size?.[1] === 1728 - 54, { followed, followedBack });

    current = 'rev/restack';
    // Stuck, as Hyprland itself would leave it: Finance put back, then
    // maximised by Hyprland (no tick for Atmos's way), and the desktop
    // window given the keyboard over it (Hyprland's own focus, not Atmos's).
    await finance.click('.panel-titlebar-buttons [data-action="maximise"]');
    await sleep(600);
    await ask('request-max 0xb1');
    await ask("eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == '0xa1' then w = c end end; hl.dispatch(hl.dsp.focus({ window = w }))");
    await ask("eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == '0xb1' then w = c end end; hl.dispatch(hl.dsp.focus({ window = w }))");
    await afterwards();
    await sleep(600);
    const stuck = { top: await ask('top 1000 500'), focused: await ask('focused') };
    const said = await desktop(() => window.atmosCore.restackWindows());
    await sleep(800);
    const restacked = { top: await ask('top 1000 500'), focused: await ask('focused'), finance: JSON.parse(await ask('clients')).find(item => item.address === '0xb1') };
    const click = await ask('click 1000 500');
    check('rev/restack: a stuck state (Hyprland\'s maximise, the desktop let over it, the keyboard Finance\'s) put right: on top is the window with the keyboard, taking the click; Finance maximised Atmos\'s way',
      stuck.top !== stuck.focused && restacked.top === restacked.focused && click === restacked.focused && restacked.finance?.fullscreen === 0 && /put right/.test(said),
      { stuck, restacked, click, said });

    current = 'Order Windows';
    await ask('map 0xc1 9001 300 200 1400 900 1 1 kitty Terminal');
    send('openwindow>>c1,1,kitty,Terminal');
    await ask('tick');
    const rects = async () => Object.fromEntries(JSON.parse(await ask('clients')).filter(item => ['0xb1', '0xc1'].includes(item.address)).map(item => [item.address, [...item.at, ...item.size]]));
    const over = ({ '0xb1': a, '0xc1': b }) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    // Typed into the launcher, and Enter; the glide's timers run by the model's ticks.
    const typed = async text => {
      await page.evaluate(async line => (await import('atmos-core/core/command-bar.js')).openCommandBar(line), text);
      await sleep(500);
      await app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=bar')).keyboard.press('Enter');
      for (let i = 0; i < 70; i++) { await ask('tick'); await sleep(8); }
    };
    const mess = await rects();
    await typed('order');
    const ordered = await rects();
    await sleep(400);
    await typed('order undo');
    const undone = await rects();
    check('order, typed into the launcher: the windows side by side, none over another, on the screen; order undo: as they were',
      over(mess) && !over(ordered) && Object.values(ordered).every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= 3072 && y + h <= 1674) && JSON.stringify(undone) === JSON.stringify(mess),
      { mess, ordered, undone });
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
    model.kill();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
