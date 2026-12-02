// Snapping (step 8; hyprland.lua atmosSnap, shell-host.cjs snapPreview and
// showSnapLayouts), in the Atmos session with the shell's windows, on a
// Wayland display (headless sway will do), against a model of Hyprland 0.56
// (hypr-model.lua: linux/hyprland.lua itself, and the Lua Atmos sends, run
// against windows kept there; what hyprland.lua runs through atmos-control
// written to this run's control pipe), in this run's own runtime folder. No
// compositor is started and no real Hyprland is reached.
//   - the snap preview has a window of its own ("Atmos Snap"), below the
//     screen until a drag needs it, never pinned (drawn under the window
//     dragged);
//   - Finance's window dragged by its title to the screen's left edge: the
//     preview over the left half of the work area (a little inside it),
//     drawn just under Finance and played in; let go, Finance fills the
//     left half and the preview goes;
//   - each step of that drag in the session's log (hyprland.lua's "[snap]"
//     lines: here to the run's own file);
//   - dragged off again: its size back; to the top: maximised (Atmos's way);
//   - Super+Right from the left half: back where it was; Super+Up: maximised;
//     Super+Down: back;
//   - the pointer resting on Finance's maximise button: the snap layouts
//     (today's split layouts) in the flyout's window just below the button,
//     not taking the keyboard; a zone clicked: Finance there; the pointer
//     leaving both: the flyout goes; a click on maximise still maximises;
//   - Super+D: Finance minimised and the desktop given the keyboard; again:
//     Finance back;
//   - the flyout's page can't snap a window it wasn't shown for, nor name a
//     zone that isn't one.
// Usage: node scripts/e2e/shell-snap.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { snapRect, snapPreviewPlace, SNAP_LAYOUTS } = require('../../core/js/core/shell-windows.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-snap'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-snap.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 50, every = 120) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

const { home, env } = isolatedEnv('atmos-shell-snap-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });

// The model of Hyprland, one line each way; what hyprland.lua says through atmos-control reaches Atmos's pipe.
const model = spawn('lua', [path.join(__dirname, 'hypr-model.lua'), path.join(repo, 'linux', 'hyprland.lua')], {
  // hyprland.lua's "[snap]" lines to the run's own file, checked below; its home the run's own too.
  stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_CONTROL: path.join(runtime, 'atmos', 'control'), ATMOS_SNAP_LOG: path.join(home, 'snap.log') },
});
const answers = [];
let buffered = '';
model.stdout.on('data', data => {
  buffered += data;
  for (let at; (at = buffered.indexOf('\n')) >= 0;) { const line = buffered.slice(0, at); buffered = buffered.slice(at + 1); answers.shift()?.(line); }
});
let chain = Promise.resolve();
const ask = text => (chain = chain.then(() => new Promise(resolve => { answers.push(resolve); model.stdin.write(`${text.replace(/\n/g, ' ')}\n`); })));
const windowIn = async address => { const answer = await ask(`window ${address}`); return answer === 'none' ? null : JSON.parse(answer); };
const focusIn = address => ask(`eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == '${address}' then w = c end end; hl.dispatch(hl.dsp.focus({ window = w }))`);
const rectOf = w => (w ? { x: w.at[0], y: w.at[1], width: w.size[0], height: w.size[1] } : null);
const same = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= 1);

(async () => {
  const evals = [];
  const sockets = new Set();
  const send = line => { for (const socket of sockets) socket.write(`${line}\n`); };
  let lastFocus = null;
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
    else if (request.startsWith('/eval ')) { evals.push(request.slice(6)); const answer = await ask(`eval ${request.slice(6)}`); socket.end(answer === 'ok' ? 'ok' : answer); void afterwards(); }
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
    send('activewindowv2>>a1');
    lastFocus = '0xa1';

    current = 'the snap preview\'s window';
    const shellPage = surface => waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/shell.html?surface=${surface}`)) || null, Boolean);
    const snapPage = await shellPage('snap');
    const flyoutPage = await shellPage('flyout');
    // Hyprland maps them (on the screen; hyprland.lua sends them below it at once), and Atmos hears of it.
    await ask(`map 0xc5 ${pid} 0 0 640 400 1 1 atmos Atmos Snap`);
    await ask(`map 0xc4 ${pid} 0 0 240 120 1 1 atmos Atmos Flyout`);
    send('openwindow>>c5,1,atmos,Atmos Snap');
    send('openwindow>>c4,1,atmos,Atmos Flyout');
    await afterwards();
    await sleep(1200);
    const away = await windowIn('0xc5');
    const drawn = await snapPage.evaluate(() => {
      const pane = document.querySelector('.snap-preview');
      return pane ? { radius: getComputedStyle(pane).borderTopLeftRadius, title: document.title } : null;
    }).catch(error => ({ error: error.message }));
    const pinAsked = evals.some(text => text.includes("'0xc5'") && text.includes('window.pin'));
    check('the snap preview: a window of its own, below the screen until a drag needs it, never pinned (drawn under the window dragged), its pane drawn',
      away?.at?.[1] >= 1728 && !pinAsked && drawn?.radius === '10px', { away, pinAsked, drawn });

    current = 'Finance\'s window';
    const financeId = await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).listPanelPlugins().find(panel => panel.label === 'Sable')?.id ?? null);
    await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), financeId);
    let finance = null;
    for (let i = 0; i < 100 && !finance; i++) {
      finance = app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${financeId}`));
      if (!finance || !(await finance.evaluate(() => window.__atmosPanelReady === true).catch(() => false))) { finance = null; await sleep(100); }
    }
    await ask(`map 0xb1 ${pid} 100 80 1100 700 1 1 atmos Sable`);
    await focusIn('0xb1');
    send('openwindow>>b1,1,atmos,Sable');
    await afterwards();
    await sleep(1500);
    await ask('tick');
    const placed = rectOf(await windowIn('0xb1'));
    // The work area as Atmos said it: above the taskbar.
    const area = JSON.parse(await ask('area'));

    current = 'dragged to the left edge';
    await ask(`pointer ${placed.x + 400} ${placed.y + 18}`);
    await ask('press');
    await ask('tick');
    await ask(`drag ${placed.x + 300} ${placed.y + 200}`);
    await ask('drag 0 700');
    const wanted = snapPreviewPlace({ width: 3072, height: 1728 }, { zone: 'left', area });
    const preview = await waitFor(async () => rectOf(await windowIn('0xc5')), rect => same(rect, wanted), 40, 100);
    const stack = (await ask('stack')).split(',');
    const played = await waitFor(() => snapPage.evaluate(() => document.querySelector('.snap-preview')?.classList.contains('is-showing') === true), Boolean, 20, 100);
    check('dragged by its title to the screen\'s left edge: the preview over the left half of the work area, a little inside it, drawn just under Finance, played in',
      same(preview, wanted) && stack.indexOf('0xc5') === stack.indexOf('0xb1') - 1 && played === true, { preview, wanted, stack, played });
    await ask('release');
    await sleep(200);
    const left = rectOf(await windowIn('0xb1'));
    const gone = await waitFor(async () => rectOf(await windowIn('0xc5')), rect => rect?.y >= 1728, 40, 100);
    check('let go: Finance fills the left half, the preview goes below the screen', same(left, snapRect('left', area)) && gone?.y >= 1728, { left, gone });
    // Each step in the session's log (hyprland.lua's "[snap]" lines; here the run's own file).
    const snapLog = fs.existsSync(path.join(home, 'snap.log')) ? fs.readFileSync(path.join(home, 'snap.log'), 'utf8') : '';
    const steps = [/watching drags: the left button's binds made pressed, made let go; a 20 ms timer running/, /button down at .*atmos \(0xb1\)/, /dragging: moved/, /zone left/, /preview said: left/,
      /button up at 0,700 .*: dragging; zone left/, /snapped to left: true/, /preview said: none/];
    check('…each step in the session\'s log: the binds and timer at start, the button down, the drag seen, the zone, the preview said, the button up, what was done',
      steps.every(step => step.test(snapLog)), { missing: steps.filter(step => !step.test(snapLog)).map(String), snapLog: snapLog.slice(-3000) });

    current = 'dragged off, then to the top';
    await ask(`pointer 300 18`);
    await ask('press');
    await ask('tick');
    await ask('drag 900 300');
    await ask('drag 1200 400');
    await ask('release');
    const off = rectOf(await windowIn('0xb1'));
    await ask(`pointer ${off.x + 300} ${off.y + 18}`);
    await ask('press');
    await ask('tick');
    await ask(`drag ${off.x + 300} ${off.y + 100}`);
    await ask('drag 1500 0');
    await ask('release');
    const top = rectOf(await windowIn('0xb1'));
    check('dragged off the half: its size back; dragged to the top: maximised (the work area)',
      off.width === placed.width && off.height === placed.height && same(top, area), { off, placed, top });

    current = 'Super and the arrows';
    await ask('key SUPER + Down');
    const down = rectOf(await windowIn('0xb1'));
    await ask('key SUPER + Left');
    const keyLeft = rectOf(await windowIn('0xb1'));
    await ask('key SUPER + Right');
    const keyBack = rectOf(await windowIn('0xb1'));
    await ask('key SUPER + Up');
    const keyMax = rectOf(await windowIn('0xb1'));
    await ask('key SUPER + Down');
    const keyRestored = rectOf(await windowIn('0xb1'));
    check('Super+Down from maximised: back; Super+Left: the left half; Super+Right: back where it was; Super+Up: maximised; Super+Down: back',
      down.width === placed.width && same(keyLeft, snapRect('left', area)) && same(keyBack, down) && same(keyMax, area) && same(keyRestored, down),
      { down, keyLeft, keyBack, keyMax, keyRestored });
    // Where Atmos's window model has it now (hyprland.lua moved it; Atmos reads the list again).
    send('movewindowv2>>b1,1,1');
    await sleep(600);

    current = 'the snap layouts';
    const before = rectOf(await windowIn('0xb1'));
    const button = await finance.evaluate(() => { const box = document.querySelector('.panel-titlebar-buttons [data-action="maximise"]').getBoundingClientRect(); return { x: box.left, y: box.top, width: box.width, height: box.height }; });
    await finance.hover('.panel-titlebar-buttons [data-action="maximise"]');
    const flyoutAt = await waitFor(async () => rectOf(await windowIn('0xc4')), rect => rect?.y < 1728, 40, 100);
    const layouts = await waitFor(() => flyoutPage.evaluate(() => [...document.querySelectorAll('.snap-layout')].map(layout => layout.querySelectorAll('.snap-zone').length)), list => Array.isArray(list) && list.length > 0);
    const keyboard = await ask('focused');
    const middle = before.x + button.x + button.width / 2;
    check('the pointer resting on maximise: today\'s split layouts in the flyout\'s window just below the button, the keyboard left with Finance',
      JSON.stringify(layouts) === JSON.stringify(SNAP_LAYOUTS.map(layout => layout.zones.length)) && flyoutAt
        && Math.abs(flyoutAt.y - (before.y + button.y + button.height + 4)) <= 2 && Math.abs(flyoutAt.x + flyoutAt.width / 2 - middle) <= 2 && keyboard === '0xb1',
      { layouts, flyoutAt, before, button, keyboard });

    current = 'a zone chosen';
    // A zone that isn't one, and a choice for a window it wasn't shown for: nothing.
    const refused = await flyoutPage.evaluate(() => window.atmosCore.flyout.snap('middle'));
    await finance.hover('.panel-titlebar-buttons [data-action="maximise"]', { force: true });
    await sleep(700);
    await flyoutPage.evaluate(() => document.querySelector('.snap-layout:nth-child(5) .snap-zone[data-zone="bottom-right"]').click());
    const chosen = await waitFor(async () => rectOf(await windowIn('0xb1')), rect => same(rect, snapRect('bottom-right', area)), 30, 100);
    const flyoutGone = await waitFor(async () => rectOf(await windowIn('0xc4')), rect => rect?.y >= 1728, 30, 100);
    const twice = await flyoutPage.evaluate(() => window.atmosCore.flyout.snap('left'));
    check('a zone clicked (Four Way, bottom right): Finance there, the flyout gone; a zone that isn\'t one, or a choice with no flyout shown, does nothing',
      same(chosen, snapRect('bottom-right', area)) && flyoutGone?.y >= 1728 && refused === false && twice === false, { chosen, flyoutGone, refused, twice });

    current = 'the pointer leaving';
    send('movewindowv2>>b1,1,1');
    await sleep(600);
    await finance.mouse.move(5, 5);
    await finance.hover('.panel-titlebar-buttons [data-action="maximise"]');
    const shownAgain = await waitFor(async () => rectOf(await windowIn('0xc4')), rect => rect?.y < 1728, 40, 100);
    // The pointer off the button (not onto the flyout). Sway gives the flyout's window the keyboard as it
    // shows, and Playwright's mouse then moves without the page seeing it leave: the button's own event.
    await finance.dispatchEvent('.panel-titlebar-buttons [data-action="maximise"]', 'pointerleave');
    const leftAlone = await waitFor(async () => rectOf(await windowIn('0xc4')), rect => rect?.y >= 1728, 40, 100);
    await finance.click('.panel-titlebar-buttons [data-action="maximise"]');
    await sleep(600);
    const maximised = rectOf(await windowIn('0xb1'));
    check('the pointer off the button (not onto the flyout): the flyout goes; a click on maximise still maximises',
      shownAgain?.y < 1728 && leftAlone?.y >= 1728 && same(maximised, area), { shownAgain, leftAlone, maximised });
    await finance.click('.panel-titlebar-buttons [data-action="maximise"]');
    await sleep(400);

    current = 'Super+D';
    await focusIn('0xb1');
    await ask('key SUPER + D');
    const hidden = await windowIn('0xb1');
    const desktopHas = await ask('focused');
    await ask('key SUPER + D');
    const back = await windowIn('0xb1');
    const financeHas = await ask('focused');
    check('Super+D: Finance minimised, the desktop given the keyboard; again: Finance back, with the keyboard',
      hidden?.workspace?.name === 'special:atmos-minimised' && desktopHas === '0xa1' && back?.workspace?.id === 1 && financeHas === '0xb1',
      { hidden, desktopHas, back, financeHas });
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
