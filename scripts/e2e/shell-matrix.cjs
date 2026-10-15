// Matrix Chat as an app with a window of its own (panel-window-host.cjs,
// panel.html; engine-api.js and ui/engine-remote.js in the extension),
// in the Atmos session with the shell's
// windows, on a Wayland display (headless sway will do), against a stand-in
// Hyprland in this run's own runtime folder and a fake homeserver
// (fake-homeserver.cjs), with the bundled extensions. No compositor is
// started and no real Hyprland is reached.
//   - as Atmos starts, Chat's window is made hidden, Matrix Chat's engine
//     running in it and not in the desktop window;
//   - signed in from the panel in Chat's window;
//   - the desktop's Rooms widget shows while Chat's window is in front (not
//     while another app is), and lists the rooms (its engine elsewhere,
//     through Atmos); a room chosen there opens in Chat's window;
//   - the Account widget shows the account, through Atmos;
//   - an incoming message pings through the Audio service in Chat's own
//     window (not the desktop window's);
//   - "set as wallpaper" from Chat's window sets the desktop's wallpaper,
//     as Matrix Chat's;
//   - closed, it keeps running in the background (its default); Quit ends it.
// Usage: node scripts/e2e/shell-matrix.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, sidebarPage } = require('./isolate.cjs');
const { createHomeserver } = require('./fake-homeserver.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-matrix'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-matrix.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
// A 2×2 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgYGD4z8DAwMDAwMAAAAQAAf8MG5XWAAAAAElFTkSuQmCC';

(async () => {
  const server = createHomeserver();
  const homeserver = await server.listen();
  const { home, env } = isolatedEnv('atmos-shell-matrix-');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], sockets: new Set() };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  hypr.send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };
  let app = null;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--autoplay-policy=no-user-gesture-required'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const log = fs.createWriteStream(path.join(out, 'atmos.log'));
    app.process().stdout.on('data', data => log.write(data));
    app.process().stderr.on('data', data => log.write(data));
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    const chatPage = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=matrix-chat')) || null;
    const chatWindow = () => app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/panel.html?panel=matrix-chat'));
      return win ? { visible: win.isVisible() } : null;
    });
    const frameOf = (p, surface) => p?.frames().find(f => f.url().includes('ext=plugin%3Amatrix-chat') && f.url().includes(`surface=${surface}`)) || null;
    const framesOf = (p, surface) => (p?.frames() || []).filter(f => f.url().includes('ext=plugin%3Amatrix-chat') && f.url().includes(`surface=${surface}`));
    const inFrames = async (p, surface, fn) => { for (const frame of framesOf(p, surface)) { const value = await frame.evaluate(fn).catch(() => null); if (value) return { frame, value }; } return null; };
    // Hyprland's word for what's in front: Chat's window, or another app's.
    const front = address => {
      hypr.clients = hypr.clients.map(item => ({ ...item, focusHistoryID: item.address === address ? 0 : 1 }));
      hypr.send(`activewindowv2>>${address.slice(2)}`);
    };
    const mapChat = () => {
      hypr.clients = [...hypr.clients.filter(item => item.address !== '0xc1'), client('0xc1', 'Chat', { at: [300, 200], size: [1100, 700] })];
      hypr.send('openwindow>>c1,1,atmos,Chat');
      front('0xc1');
    };
    const section = id => page.evaluate(async id => { const element = (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().getElementById(id); return element ? { hidden: element.hidden } : null; }, id);

    current = 'as Atmos starts';
    const engineThere = await waitFor(async () => (await frameOf(chatPage(), 'boot')?.evaluate(() => !!window.__matrixEngine)) ?? false, Boolean, 100, 200);
    const atStart = await chatWindow();
    check('as Atmos starts, Chat\'s window is made hidden, Matrix Chat\'s engine running in it and not in the desktop window',
      engineThere === true && atStart?.visible === false && !frameOf(page, 'boot'), { engineThere, atStart, desktopBoot: !!frameOf(page, 'boot') });

    current = 'signing in';
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('matrix-chat'));
    const shown = await waitFor(chatWindow, value => value?.visible === true);
    mapChat();
    const login = await waitFor(async () => (await inFrames(chatPage(), 'panel', () => !!document.querySelector('#mx-login-user')))?.frame ?? null, Boolean, 100, 200);
    await login.fill('#mx-login-homeserver', homeserver);
    await login.press('#mx-login-homeserver', 'Tab');
    await login.waitForFunction(() => {
      const password = document.querySelector('[data-part="password"]');
      return password && !password.hidden && document.querySelector('[data-part="checking"]')?.hidden;
    }, null, { timeout: 20000 });
    await login.fill('#mx-login-user', 'tester');
    await login.fill('#mx-login-pass', 'secret');
    await login.click('#mx-login-submit');
    const signedIn = await waitFor(async () => !!(await inFrames(chatPage(), 'panel', () => !!document.querySelector('.mx-empty-view .mx-composer'))), Boolean, 200, 150);
    check('shown from the desktop, it signs in from its panel in Chat\'s window', shown?.visible === true && signedIn === true, { shown, signedIn });
    await chatPage().screenshot({ path: path.join(out, '01-chat-window.png') });

    current = 'the Rooms widget';
    await page.evaluate(async () => {
      (await import('atmos-core/core/sidebar-shell.js')).openSidebar();
      for (const id of ['fin-section-matrix-chat-rooms', 'fin-section-matrix-chat-account']) {
        const element = (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().getElementById(id);
        if (element && !element.classList.contains('open')) element.querySelector('.fin-section-label')?.click();
      }
    });
    const shownBeside = await waitFor(() => section('fin-section-matrix-chat-rooms'), value => value?.hidden === false, 40, 150);
    // Another app in front: not shown; Chat's window again: shown.
    hypr.clients = [...hypr.clients, { ...client('0xd1', 'Files'), class: 'org.gnome.Nautilus', pid: 4242 }];
    hypr.send('openwindow>>d1,1,org.gnome.Nautilus,Files');
    front('0xd1');
    const hiddenElsewhere = await waitFor(() => section('fin-section-matrix-chat-rooms'), value => value?.hidden === true, 40, 150);
    front('0xa1'); // Atmos's own window to the front (to use the widget): Chat's window was the last app
    await sleep(500);
    const desktopFront = await section('fin-section-matrix-chat-rooms');
    front('0xc1');
    const shownAgain = await waitFor(() => section('fin-section-matrix-chat-rooms'), value => value?.hidden === false, 40, 150);
    check('the desktop\'s Rooms widget shows while Chat\'s window is in front, not while another app is (Atmos\'s own window coming forward doesn\'t change that)',
      shownBeside?.hidden === false && hiddenElsewhere?.hidden === true && desktopFront?.hidden === true && shownAgain?.hidden === false,
      { shownBeside, hiddenElsewhere, desktopFront, shownAgain });

    const groups = await waitFor(async () => (await inFrames(await sidebarPage(app, page), 'sidebar', () => !!document.querySelector('.mx-space-group-toggle')))?.frame ?? null, Boolean, 200, 150);
    await groups?.evaluate(() => document.querySelectorAll('.mx-space-group-toggle[aria-expanded="false"]').forEach(toggle => toggle.click())).catch(() => {});
    const listed = await waitFor(async () => (await inFrames(await sidebarPage(app, page), 'sidebar', () => !!document.querySelector('[data-room-id="!room:test"]')))?.frame ?? null, Boolean, 200, 150);
    check('…and lists the rooms (Matrix Chat\'s engine in Chat\'s window, through Atmos)', !!listed,
      { widget: await Promise.all(framesOf(await sidebarPage(app, page), 'sidebar').map(f => f.evaluate(() => document.body.innerText.slice(0, 300)).catch(e => e.message))) });

    current = 'a room chosen in the widget';
    if (listed) await listed.click('[data-room-id="!room:test"]');
    const roomShown = await waitFor(async () => !!(await inFrames(chatPage(), 'panel', () => document.querySelector('.mx-timeline')?.textContent.includes('Hello from the fake homeserver'))), Boolean, 120, 150);
    const widgetActive = await listed?.evaluate(() => document.querySelector('[data-room-id="!room:test"]')?.classList.contains('active')).catch(() => null);
    check('a room chosen in the widget opens in Chat\'s window', roomShown === true && widgetActive === true, { roomShown, widgetActive });
    await page.screenshot({ path: path.join(out, '02-desktop-widgets.png') });

    current = 'the Account widget';
    const account = await waitFor(async () => (await inFrames(await sidebarPage(app, page), 'sidebar', () => document.querySelector('.mx-settings-account-id')?.textContent || null))?.value ?? null, value => value === '@tester:test', 120, 150);
    check('the Account widget shows the account, through Atmos', account === '@tester:test', account);

    current = 'the ping';
    server.deliver({ type: 'm.room.message', content: { msgtype: 'm.text', body: 'Incoming ping test' } });
    const ping = await waitFor(() => chatPage().evaluate(async () => {
      const audio = (await import('atmos-core/core/renderer-capabilities.js')).getCapability('media.audio');
      const state = audio?.channel('plugin:matrix-chat').state();
      return state?.source === 'ping' ? { source: state.source, error: state.error } : null;
    }), Boolean, 120, 150);
    const desktopChannel = await page.evaluate(() => !!document.querySelector('#atmos-audio-host audio[data-owner="plugin:matrix-chat"]'));
    check('an incoming message pings through the Audio service in Chat\'s own window, not the desktop window\'s', ping?.source === 'ping' && !desktopChannel, { ping, desktopChannel });

    current = 'set as wallpaper';
    const panel = (await inFrames(chatPage(), 'panel', () => true))?.frame;
    const set = await panel.evaluate(async png => {
      const atmos = (await import('atmos-sdk')).default;
      const bytes = Uint8Array.from(atob(png), ch => ch.charCodeAt(0));
      try { await atmos.wallpaper.set(new File([bytes], 'chat-image-background', { type: 'image/png' })); return 'set'; } catch (error) { return error.message; }
    }, PNG);
    const wallpaper = await waitFor(() => page.evaluate(async () => {
      const state = (await import('atmos-core/core/renderer-capabilities.js')).getCapability('visual.wallpaper')?.getState();
      return state ? { setBy: state.setBy, name: state.setByName } : null;
    }), value => value?.setBy === 'plugin:matrix-chat', 60, 150);
    check('"set as wallpaper" from Chat\'s window sets the desktop\'s wallpaper, as Matrix Chat\'s', set === 'set' && wallpaper?.setBy === 'plugin:matrix-chat', { set, wallpaper });

    current = 'closed, then quit';
    await chatPage().click('.panel-titlebar-buttons [data-action="close"]');
    const hidden = await waitFor(chatWindow, value => value?.visible === false);
    const stillThere = await frameOf(chatPage(), 'boot')?.evaluate(() => !!window.__matrixEngine).catch(() => false);
    hypr.clients = hypr.clients.filter(item => item.address !== '0xc1');
    hypr.send('closewindow>>c1');
    const taskbar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
    const entry = await waitFor(() => taskbar.evaluate(() => !!document.querySelector('.taskbar-entry[data-kind="background-app"][data-id="matrix-chat"]')), Boolean, 40, 150);
    await taskbar.click('.taskbar-entry[data-kind="background-app"][data-id="matrix-chat"]', { button: 'right' });
    const flyout = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=flyout'));
    await waitFor(() => flyout.evaluate(() => !!document.querySelector('.taskbar-app-menu [data-quit]')), Boolean, 40, 150);
    await flyout.click('.taskbar-app-menu [data-quit]');
    const quit = await waitFor(chatWindow, value => value === null, 60, 150);
    check('closed, it keeps running in the background (its default), its entry kept; Quit from its menu ends it',
      hidden?.visible === false && stillThere === true && entry === true && quit === null, { hidden, stillThere, entry, quit });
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
    requests.close(); events.close(); server.close?.();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
