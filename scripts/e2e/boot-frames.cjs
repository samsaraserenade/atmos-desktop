// The boot frames in the background window (extension-frame-host.js in
// background.js; frame-relay.cjs), in the
// Atmos session with the shell's windows, on a Wayland display (headless sway
// will do), against a stand-in Hyprland in this run's own runtime folder, with
// the bundled extensions. No compositor is started and no real Hyprland is reached.
//   - the background window holds the boot frames of Location, Now Playing,
//     Finance and (6c) Audio Player; the desktop window none of them, nor
//     Atmos Browser's or Matrix Chat's (their own windows, 6a, 6b);
//   - Location: what its boot frame publishes is read from the desktop window;
//     a change in its settings page (the desktop window's) reaches the boot
//     frame, which publishes it; a change the boot frame makes reaches the
//     settings page (not back to itself), and is written to disk by the
//     desktop window, which keeps every extension's state;
//   - Finance: its panel (its own window, step 5) calls its engine
//     (background) and they hear each other's events; the engine shows its
//     panel (its window opens again);
//   - Now Playing: rev/play reaches its boot frame (Space doesn't), which follows the
//     sessions from the hub beside it (6c: the background window's);
//   - the background window started again (a crash): its boot frames start
//     again, the location is published again and calls go on;
//   - the background window speaks only for what it holds;
//   - with the shell's windows off: every boot frame in Atmos's one window.
// Usage: node scripts/e2e/boot-frames.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar, settingsPage } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'boot-frames'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('boot-frames.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 360000).unref();

const LONDON = { lat: 51.5074, lon: -0.1278, label: 'London', mode: 'manual' };
const PARIS = { lat: 48.8566, lon: 2.3522, label: 'Paris', mode: 'manual' };
const MOVED = ['service:location', 'service:now-playing', 'plugin:finance', 'plugin:audio-player'];

/** Atmos in the session against a stand-in Hyprland; `act(app, page, home)`, then quit. */
async function withAtmos({ shellWindows }, act) {
  const { home, env, installRoot } = isolatedEnv('atmos-boot-frames-');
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
    args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const child = app.process();
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  try {
    const pid = await app.evaluate(() => process.pid);
    clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await act(app, page, home);
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const backgroundPage = async app => {
  for (let i = 0; i < 150; i++) {
    const found = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/background.html'));
    if (found && await found.evaluate(() => window.__atmosBackgroundReady === true).catch(() => false)) return found;
    await sleep(100);
  }
  return null;
};
/** A frame of `ref`'s `surface` in `page`, once it's there. */
async function frameOf(page, ref, surface, tries = 100) {
  const pattern = `${encodeURIComponent(ref)}&surface=${surface}`;
  for (let i = 0; i < tries; i++) {
    const frame = page?.frames().find(item => item.url().includes(pattern));
    if (frame) return frame;
    await sleep(100);
  }
  return null;
}
const bootRefs = page => page.frames().map(frame => /[?&]ext=([^&]+)&surface=boot/.exec(frame.url())?.[1]).filter(Boolean).map(decodeURIComponent).sort();
// The SDK, in a frame (no strings run: the frames' CSP allows no eval).
const sdk = (frame, fn, arg) => frame.evaluate(fn, arg);
const hubHas = page => page.evaluate(() => window.atmosCore.frameRelay.request('hub', 'service:location', 'hub:location', { op: 'get', args: { running: true } })).catch(error => ({ refused: String(error.message) }));
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

(async () => {
  try {
    current = 'the shell\'s windows on';
    await withAtmos({ shellWindows: true }, async (app, page, home) => {
      const background = await backgroundPage(app);
      check('the background window starts, and its frame host with it', !!background);
      const location = await frameOf(background, 'service:location', 'boot');
      const nowPlaying = await frameOf(background, 'service:now-playing', 'boot');
      const engine = await frameOf(background, 'plugin:finance', 'boot');
      const held = bootRefs(background);
      check('the background window holds the boot frames of Location, Now Playing, Finance and Audio Player (and those only)',
        location && nowPlaying && engine && JSON.stringify(held) === JSON.stringify([...MOVED].sort()), held);
      const desktopBoots = bootRefs(page);
      check('…the desktop window none of them, nor Atmos Browser\'s and Matrix Chat\'s (their own windows, 6a, 6b: shell-browser.cjs, shell-matrix.cjs)',
        !desktopBoots.some(ref => MOVED.includes(ref)) && !desktopBoots.includes('plugin:browser') && !desktopBoots.includes('plugin:matrix-chat'), desktopBoots);

      current = 'Location';
      await sleep(1500);
      await sdk(location, async value => { await (await import('atmos-sdk')).default.location.publish(value); }, LONDON);
      const london = await waitFor(() => hubHas(page), value => value?.label === 'London');
      check('Location: what its boot frame publishes is read from the desktop window', london?.label === 'London', london);

      current = 'state, desktop to background';
      await sdk(location, async () => { window.__heard = []; (await import('atmos-sdk')).default.state.onChange(value => window.__heard.push(value)); });
      await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance'));
      // Settings in its own window (7b): its pages' frames are there.
      const settings = await frameOf(await settingsPage(app, page), 'service:location', 'settings');
      if (settings) await sdk(settings, async () => {
        window.__heard = []; window.__places = [];
        const atmos = (await import('atmos-sdk')).default;
        atmos.state.onChange(value => window.__heard.push(value));
        atmos.location.onChange(value => window.__places.push(value?.label ?? null));
      });
      await sdk(settings, async value => { await (await import('atmos-sdk')).default.state.update({ location: value }); }, PARIS);
      const paris = await waitFor(() => hubHas(page), value => value?.label === 'Paris');
      check('…its settings page (the desktop window\'s) changes it: the boot frame hears it and publishes it', !!settings && paris?.label === 'Paris', paris);
      const places = await waitFor(() => sdk(settings, () => window.__places), list => list.includes('Paris'));
      check('…and a reader in the desktop window following it (atmos.location.onChange) hears the change', places?.includes?.('Paris'), places);
      const publishedByOther = await page.evaluate(() => window.atmosCore.frameRelay.request('hub', 'plugin:browser', 'hub:location', { op: 'publish', args: { value: { lat: 0, lon: 0 } } })
        .then(() => 'published', error => String(error.message)));
      check('…only the Location service publishes, through the relay too', /payload refused/.test(publishedByOther), publishedByOther);

      current = 'state, background to desktop';
      await sdk(location, async () => { await (await import('atmos-sdk')).default.state.update({ e2e: 'from the background window' }); });
      const heardThere = await waitFor(() => sdk(settings, () => window.__heard.map(value => value?.e2e ?? null)), list => list.includes('from the background window'));
      const heardSelf = await sdk(location, () => window.__heard.map(value => value?.e2e ?? null));
      check('…a change the boot frame makes reaches the settings page, not back to itself', heardThere?.includes?.('from the background window') && !heardSelf.includes('from the background window'), { heardThere, heardSelf });
      const file = path.join(home, '.config', 'atmos', 'extension-state', 'service-location.json');
      const onDisk = await waitFor(async () => JSON.parse(fs.readFileSync(file, 'utf8')).data, data => data?.e2e === 'from the background window' && data?.location?.label === 'Paris');
      check('…and the desktop window, which keeps it, writes it to disk', onDisk?.e2e === 'from the background window', onDisk);
      await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());

      current = 'Finance';
      const panelId = await page.evaluate(async () => {
        const registry = await import('atmos-core/core/panel-registry.js');
        const finance = registry.listPanelPlugins().find(panel => panel.label === 'Finance');
        if (finance) registry.activatePanelPlugin(finance.id);
        return finance?.id ?? null;
      });
      // Finance's panel is a window of its own (step 5): its frame is there.
      const panelWindow = async () => {
        for (let i = 0; i < 100; i++) {
          const found = app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${panelId}`));
          if (found && await found.evaluate(() => window.__atmosPanelReady === true).catch(() => false)) return found;
          await sleep(100);
        }
        return null;
      };
      const financeWindow = await panelWindow();
      const panel = await frameOf(financeWindow, 'plugin:finance', 'panel');
      const ready = panel ? await sdk(panel, async () => (await import('atmos-sdk')).default.call('plugin:finance', 'ready')).catch(error => String(error.message)) : null;
      check('Finance: its panel (its own window, step 5) calls its engine (background window)', ready === true, { panelId, ready });
      await sdk(panel, async () => { window.__pings = []; (await import('atmos-sdk')).default.events.on('e2e-ping', value => window.__pings.push(value)); });
      await sdk(engine, async () => { window.__pongs = []; (await import('atmos-sdk')).default.events.on('e2e-pong', value => window.__pongs.push(value)); });
      await sleep(300);
      await sdk(engine, async () => (await import('atmos-sdk')).default.events.emit('e2e-ping', { from: 'engine' }));
      await sdk(panel, async () => (await import('atmos-sdk')).default.events.emit('e2e-pong', { from: 'panel' }));
      const pings = await waitFor(() => sdk(panel, () => window.__pings), list => list.length > 0);
      const pongs = await waitFor(() => sdk(engine, () => window.__pongs), list => list.length > 0);
      check('…and they hear each other\'s events', pings?.[0]?.from === 'engine' && pongs?.[0]?.from === 'panel', { pings, pongs });
      // Closed, then shown by its engine: its window again.
      await financeWindow.evaluate(() => window.atmosCore.panelWindow.control('close'));
      await waitFor(async () => app.windows().some(w => !w.isClosed() && w.url().includes(`panel.html?panel=${panelId}`)), open => !open);
      await sdk(engine, async () => (await import('atmos-sdk')).default.panel.show());
      const shown = await panelWindow();
      check('…its engine shows its panel (atmos.panel.show(): its window opens again)', !!shown, { panelId });

      current = 'Now Playing';
      const sessions = await sdk(nowPlaying, async () => new Promise(resolve => (async () => (await import('atmos-sdk')).default.nowPlaying.sessions(resolve))()));
      check('Now Playing: its boot frame follows the sessions from the hub beside it', Array.isArray(sessions), sessions);
      const played = await page.evaluate(async () => {
        const host = await import('atmos-core/core/extension-frame-host.js');
        return host.requestExtensionCommand('service:now-playing', 'play', 'run', { text: '' }).then(() => 'ran', error => String(error.message));
      });
      check('…rev/play reaches it (its answer: nothing is playing)', /Nothing is playing/.test(played), played);
      const said = [];
      background.on('console', message => said.push(message.text()));
      await page.evaluate(() => { document.activeElement?.blur?.(); document.body.focus(); });
      await page.keyboard.press('Space');
      await sleep(1500);
      check('…and Space, pressed in the desktop window, doesn\'t (it did until Now Playing 1.3.0)', !said.some(text => /now-playing/.test(text)), said);

      current = 'what the background window may do';
      const refused = await background.evaluate(() => window.atmosCore.frameRelay.request('state', 'plugin:matrix-chat', 'plugin:matrix-chat', { op: 'get' }).then(() => 'answered', error => String(error.message)));
      const refusedCommand = await background.evaluate(() => window.atmosCore.frameRelay.request('command', 'core', 'plugin:matrix-chat', { action: 'run', name: 'go', input: null }).then(() => 'answered', error => String(error.message)));
      check('the background window speaks only for what it holds, and sends no commands', /may not speak for plugin:matrix-chat/.test(refused) && /may not speak for core/.test(refusedCommand), { refused, refusedCommand });

      current = 'the background window started again';
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Background')?.destroy());
      await sleep(1500);
      const again = await backgroundPage(app);
      const back = again ? await frameOf(again, 'service:location', 'boot') : null;
      const republished = await waitFor(() => hubHas(page), value => value?.label === 'Paris', 80);
      // The panel shown again by its engine above is a new frame, in its window.
      const panelNow = await frameOf(shown, 'plugin:finance', 'panel');
      const readyAgain = await waitFor(() => sdk(panelNow, async () => (await import('atmos-sdk')).default.call('plugin:finance', 'ready')), value => value === true, 40);
      check('the background window started again (a crash): its boot frames again, the location published again, calls go on',
        !!back && republished?.label === 'Paris' && readyAgain === true, { back: !!back, republished, readyAgain });
    });

    current = 'the shell\'s windows off';
    await withAtmos({ shellWindows: false }, async (app, page) => {
      const location = await frameOf(page, 'service:location', 'boot');
      await sleep(1500);
      await sdk(location, async value => { await (await import('atmos-sdk')).default.location.publish(value); }, LONDON);
      const got = await sdk(location, async () => (await import('atmos-sdk')).default.location.get());
      const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.getTitle()));
      const boots = bootRefs(page);
      check('with the shell\'s windows off: every boot frame in Atmos\'s one window, the hub in the page, as before',
        MOVED.every(ref => boots.includes(ref)) && got?.label === 'London' && !windows.includes('Atmos Background'), { boots, got, windows });
    });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
