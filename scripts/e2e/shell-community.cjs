// Sandboxed extensions' panels as windows of their own (main.js
// _panelWindowSpecs, panel-window-host.cjs ownWindowTitle, panel.html),
// in the Atmos session with the
// shell's windows, on a Wayland display (headless sway will do), against a
// stand-in Hyprland in this run's own runtime folder, with the bundled
// extensions and three sandboxed ones: the Hello Frame fixture
// (fixtures/plugins), a glass panel ("glass": true), and one whose panel is
// called "Sable", as Finance's window is (its display name since 10 Nov). No compositor is
// started and no real Hyprland is reached; Atmos's dialogs are answered by
// the test (main's dialog stubbed). Atmos starts twice, with the same profile:
//   1. approved while Atmos runs: Hello Frame's panel gets a window at once
//      (_refreshPanelWindows); Settings' Add from a file stages a packed
//      extension for the next start;
//   2. started again:
//      - Hello Frame's panel opens in a window of its own, not in the
//        desktop window: Core's title bar with its name and icon, its frame
//        under it, presented as a window;
//      - in it, the frame is as sandboxed as in the desktop window (no
//        parent, no atmosCore, Atmos's own schemes and undeclared hosts
//        blocked, undeclared extensions refused), and its state and events
//        work through Atmos (a visit counted from each start);
//      - the window speaks for Hello Frame alone;
//      - its title bar has its name alone;
//      - mapped, it's an app on the taskbar with its name, marked;
//      - a glass panel's frame fills its window under the title bar (not
//        sized to its content: 13 October, 150 pixels high);
//      - the "Sable" one stays in the desktop window (its title is taken);
//      - the one added from a file waits for approval, then gets a window;
//      - a second start with --dev-extension hands its folder over: it says
//        so where it was started, Atmos asks (naming the folder), loads it
//        for this session and gives its panel a window; a folder with an
//        installed extension's id is refused (said, not asked); the question
//        is attached only to an Atmos window that has the focus (else it's a
//        window of its own: on the desktop window it could open out of
//        sight); Settings' Develop from a folder loads one without asking,
//        even while a question is still open;
//      - its approval removed: its window closes and doesn't open again.
// Usage: node scripts/e2e/shell-community.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const { packFolder } = require('../../core/plugins/extension-package.cjs');
const { listFiles } = require('../../core/plugins/extension-integrity.cjs');
const { isolatedEnv, atmosWindow, installCommunityPanel, extensionsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-community'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-community.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

const { home, env, installRoot } = isolatedEnv('atmos-shell-community-');
installCommunityPanel(installRoot);
// A community panel called what Finance's window is called ("Sable").
const clash = path.join(installRoot, 'plugins', 'clash-panel');
fs.mkdirSync(clash, { recursive: true });
fs.writeFileSync(path.join(clash, 'extension.json'), JSON.stringify({ apiVersion: 3, displayName: 'Clash Panel', contributes: { panel: { label: 'Sable' } } }));
fs.writeFileSync(path.join(clash, 'panel.js'), "document.body.textContent = 'clash';\n");
const glass = path.join(installRoot, 'plugins', 'glass-panel');
fs.mkdirSync(glass, { recursive: true });
fs.writeFileSync(path.join(glass, 'extension.json'), JSON.stringify({ apiVersion: 3, displayName: 'Glass Panel', contributes: { panel: { label: 'Glass Panel', glass: true } } }));
fs.writeFileSync(path.join(glass, 'panel.js'), "import atmos from 'atmos-sdk';\ndocument.body.innerHTML = '<div data-atmos-glass=\"panel\" style=\"position:fixed;inset:12px\">glass</div>';\natmos.surface.trackGlass();\n");
// What Settings adds from a file, packed (as `npm run pack` does), and folders being developed.
const plainPanel = (dir, id, label) => {
  fs.mkdirSync(path.join(dir, id), { recursive: true });
  fs.writeFileSync(path.join(dir, id, 'extension.json'), JSON.stringify({ apiVersion: 3, version: '1.0.0', displayName: label, contributes: { panel: { label } } }));
  fs.writeFileSync(path.join(dir, id, 'panel.js'), `document.body.textContent = ${JSON.stringify(label)};\n`);
  return path.join(dir, id);
};
const downloads = path.join(home, 'downloads');
fs.mkdirSync(downloads, { recursive: true });
const packed = path.join(downloads, 'file-panel-1.0.0.atmos');
fs.writeFileSync(packed, packFolder(plainPanel(path.join(home, 'build'), 'file-panel', 'File Panel'), listFiles));
const devDir = path.join(home, 'dev');
const devPanel = plainPanel(devDir, 'dev-panel', 'Dev Panel');
// It saves a file (atmos.files.save, SDK 1.10) and asks for MIDI, which it declares.
fs.writeFileSync(path.join(devPanel, 'extension.json'), JSON.stringify({ apiVersion: 3, version: '1.0.0', displayName: 'Dev Panel', permissions: { browser: ['midi'] }, contributes: { panel: { label: 'Dev Panel', icon: 'icon.svg' } } }));
// Its icon, a square; later a circle, put in as a deploy does.
const DEV_ICON = shape => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${shape}</svg>`;
fs.writeFileSync(path.join(devPanel, 'icon.svg'), DEV_ICON('<rect x="4" y="4" width="16" height="16" fill="currentColor"/>'));
fs.writeFileSync(path.join(devPanel, 'panel.js'), [
  "import atmos from 'atmos-sdk';",
  "document.body.innerHTML = '<button id=\"save\" style=\"position:fixed;inset:24px;font-size:20px\">Save</button>';",
  "window.__saved = null;",
  "document.getElementById('save').addEventListener('click', async () => {",
  "  window.__saved = await atmos.files.save({ name: 'Dev beat', type: 'audio/wav', data: new Uint8Array([82, 73, 70, 70]) }).then(result => ({ ok: result }), error => ({ error: error.name, message: error.message }));",
  "});",
  "window.__saveNow = () => atmos.files.save({ name: 'x', data: 'x' }).then(result => ({ ok: result }), error => ({ error: error.name }));",
  "window.__midi = async () => ({ inputs: await atmos.midi.inputs().then(list => Array.isArray(list) ? 'array' : typeof list, error => error.name), listens: typeof atmos.midi.onMessage(() => {}), direct: await navigator.requestMIDIAccess().then(() => 'granted', error => error.name) });",
].join('\n'));
const devTwo = plainPanel(devDir, 'dev-two', 'Dev Two');
const devThree = plainPanel(devDir, 'dev-three', 'Dev Three');
const devClash = plainPanel(path.join(home, 'dev-clash'), 'hello-frame', 'Not Hello Frame');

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

const ARGS = [repo, `--extensions-root=${extensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'];
const ENV = { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' };

/**
 * Main's dialogs answered here: questions recorded (with the window they're
 * attached to, and the one that had the focus) and answered with `answer`,
 * or left open while `hold`; a file or folder chooser gives `globalThis.__chosen`.
 */
const stubDialogs = app => app.evaluate(({ dialog, BrowserWindow }) => {
  globalThis.__asked = [];
  globalThis.__answer = 0;
  globalThis.__hold = false;
  globalThis.__chosen = null;
  const options = args => (args.length > 1 ? args[1] : args[0]) || {};
  const title = win => (win && !win.isDestroyed() ? win.getTitle() || win.webContents.getURL() : null);
  dialog.showMessageBox = async (...args) => {
    globalThis.__asked.push({ type: options(args).type, message: options(args).message, detail: options(args).detail, parent: args.length > 1 ? title(args[0]) : null, focused: title(BrowserWindow.getFocusedWindow()) });
    if (globalThis.__hold) return new Promise(resolve => { globalThis.__release = () => resolve({ response: 1, checkboxChecked: false }); });
    return { response: globalThis.__answer, checkboxChecked: false };
  };
  dialog.showSaveDialog = async (...args) => { globalThis.__asked.push({ type: 'save', title: options(args).title, defaultPath: options(args).defaultPath }); return globalThis.__savePath ? { canceled: false, filePath: globalThis.__savePath } : { canceled: true }; };
  dialog.showOpenDialog = async (...args) => { globalThis.__asked.push({ type: 'open', properties: options(args).properties }); return globalThis.__chosen ? { canceled: false, filePaths: [globalThis.__chosen] } : { canceled: true, filePaths: [] }; };
});
const asked = app => app.evaluate(() => globalThis.__asked);
const choose = (app, file) => app.evaluate((_electron, chosen) => { globalThis.__chosen = chosen; }, file);

/** A second start of Atmos with this profile and `args`: { code, out } once it has quit. */
function secondStart(args) {
  return new Promise(resolve => {
    const child = spawn(ELECTRON, [...ARGS, ...args], { cwd: repo, env: ENV });
    let text = '';
    child.stdout.on('data', data => { text += data; });
    child.stderr.on('data', data => { text += data; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ code: 'timeout', out: text }); }, 30000);
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out: text }); });
  });
}

/** Atmos in the session against the stand-in Hyprland, this run's profile; `act(app, page)`, then quit. */
async function withAtmos(name, act) {
  const app = await electron.launch({ executablePath: ELECTRON, args: ARGS, cwd: repo, env: ENV });
  const log = fs.createWriteStream(path.join(out, `atmos-${name}.log`));
  app.process().stdout.on('data', data => log.write(data));
  app.process().stderr.on('data', data => log.write(data));
  const child = app.process();
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  try {
    hypr.pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await stubDialogs(app);
    await act(app, page);
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
  }
}

const panelPage = async (app, id, tries = 100) => {
  for (let i = 0; i < tries; i++) {
    const found = app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${id}`));
    if (found && await found.evaluate(() => window.__atmosPanelReady === true).catch(() => false)) return found;
    await sleep(100);
  }
  return null;
};
const shellPage = (app, surface) => app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/shell.html?surface=${surface}`));
const frameIn = (page, ref) => page.frames().find(frame => frame.url().includes(`ext=${encodeURIComponent(ref)}`) && frame.url().includes('surface=panel'));
const show = (page, id) => page.evaluate(async panel => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin(panel), id);

(async () => {
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));

    current = 'approving while Atmos runs';
    await withAtmos('first', async (app, page) => {
      const approved = await page.evaluate(async () => {
        const out = {};
        for (const id of ['hello-frame', 'clash-panel', 'glass-panel']) {
          const entry = (await window.atmosCore.listPlugins()).find(item => item.id === id);
          out[id] = entry ? (await window.atmosCore.approveExtension('plugin', id, entry.fingerprint), (await window.atmosCore.listPlugins()).find(item => item.id === id)?.status) : 'missing';
        }
        return out;
      });
      const registered = await waitFor(() => page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).listPanelPlugins().map(panel => panel.id)),
        ids => Array.isArray(ids) && ids.includes('hello-frame'), 80, 100);
      const windowed = await page.evaluate(() => window.atmosCore.panelWindow.list());
      await show(page, 'hello-frame');
      const opened = await panelPage(app, 'hello-frame');
      // Its first visit counted (its state, through Atmos) before Atmos quits.
      const firstFrame = opened ? await waitFor(async () => frameIn(opened, 'plugin:hello-frame') || null, Boolean, 60) : null;
      const firstVisit = firstFrame ? await waitFor(() => firstFrame.evaluate(() => window.__results?.visits), Number.isFinite, 80, 150) : null;
      check('approved while Atmos runs: its panel gets a window at once, not Atmos\'s',
        approved['hello-frame'] === 'approved' && windowed.includes('hello-frame') && !!opened && !frameIn(page, 'plugin:hello-frame') && firstVisit === 1,
        { approved, registered, windowed, opened: !!opened, firstVisit });

      await choose(app, packed);
      const added = await page.evaluate(() => window.atmosCore.extensionManager.addFromFile().catch(error => ({ error: error.message })));
      const listed = await page.evaluate(async () => { const item = (await window.atmosCore.listPlugins()).find(entry => entry.id === 'file-panel'); return item ? { status: item.status, active: item.active } : null; });
      check('Settings\' Add from a file: checked and installed now, off until it\'s approved (Atmos asked which file)',
        added?.changes?.[0]?.id === 'file-panel' && added.changes[0].now === true && added.changes[0].reason === 'file' && listed?.status === 'pending' && !listed.active
          && (await asked(app)).some(item => item.type === 'open' && item.properties?.includes('openFile')), { added, listed });
    });

    current = 'started again';
    await withAtmos('second', async (app, page) => {
      const windowed = await page.evaluate(() => window.atmosCore.panelWindow.list());
      check('started again: every panel has a window of its own, the one called "Sable" too (as Finance\'s is)',
        windowed.includes('hello-frame') && windowed.includes('clash-panel') && windowed.includes('portfolio-tracker'), { windowed });

      await show(page, 'hello-frame');
      const win = await panelPage(app, 'hello-frame');
      const bar = win ? await win.evaluate(() => ({
        label: document.querySelector('.panel-titlebar-label')?.textContent,
        icon: !!document.querySelector('.panel-titlebar-icon .panel-titlebar-mask'),
        buttons: [...document.querySelectorAll('.panel-titlebar-buttons button[data-action]')].map(button => button.dataset.action),
        // Its settings page (the fixture has one) is in a window of its own: nothing of it on this one's title bar.
        gear: !!document.querySelector('[data-settings]'),
      })) : null;
      const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(item => item.getTitle()).filter(text => text === 'Hello Frame'));
      const notInDesktop = !frameIn(page, 'plugin:hello-frame');
      check('shown: its own window, Core\'s title bar with its name and icon and no ⚙, not in the desktop window',
        !!win && bar?.label === 'Hello Frame' && bar.icon && bar.buttons.join() === 'minimise,maximise,close' && !bar.gear && title.length === 1 && notInDesktop, { bar, title, notInDesktop });
      await win?.screenshot({ path: path.join(out, 'hello-frame-window.png') }).catch(() => {});

      const frame = win ? await waitFor(async () => frameIn(win, 'plugin:hello-frame') || null, Boolean, 60) : null;
      if (frame) await frame.waitForFunction(() => window.__results?.done === true, null, { timeout: 20000 }).catch(() => {});
      const results = frame ? await frame.evaluate(() => window.__results).catch(error => ({ error: error.message })) : null;
      check('…its frame there, presented as a window', results?.surface === 'panel' && results.presentation === 'window', { results: results && { surface: results.surface, presentation: results.presentation } });
      const sandbox = results && {
        parent: results.parent, windowAtmos: results.windowAtmos, windowAtmosCore: results.windowAtmosCore,
        fetchUndeclared: results.fetchUndeclared, fetchAppShell: results.fetchAppShell, fetchPluginScheme: results.fetchPluginScheme,
        fetchFirstPartyFrame: results.fetchFirstPartyFrame, popup: results.popup, invokeUndeclared: results.invokeUndeclared, invokeUnshared: results.invokeUnshared,
      };
      check('…as sandboxed as in the desktop window: no parent or atmosCore, Atmos\'s schemes and undeclared hosts blocked, undeclared and unshared extensions refused',
        sandbox?.parent === 'blocked' && sandbox.windowAtmos === 'undefined' && sandbox.windowAtmosCore === 'undefined'
          && ['fetchUndeclared', 'fetchAppShell', 'fetchPluginScheme', 'fetchFirstPartyFrame'].every(key => sandbox[key] === 'blocked')
          && sandbox.popup === 'null' && /Error/.test(String(sandbox.invokeUndeclared)) && /Error/.test(String(sandbox.invokeUnshared)), { sandbox });
      check('…its state and events through Atmos: a visit counted from each start, its own event heard',
        results?.visits === 2 && results.event?.n === 1, { visits: results?.visits, event: results?.event });

      const speaks = win ? await win.evaluate(async () => {
        const info = await window.atmosCore.panelWindow.info();
        const plugins = (await window.atmosCore.listPlugins()).map(item => item.id);
        return { ref: info?.ref, app: info?.app, plugins };
      }) : null;
      check('…the window speaks for Hello Frame alone (it lists no other plugin, and isn\'t an app)',
        speaks?.ref === 'plugin:hello-frame' && speaks.app === false && speaks.plugins.join() === 'hello-frame', { speaks });

      // Mapped, as Hyprland would list it: an app on the taskbar.
      hypr.clients = [...hypr.clients, { address: '0xc1', mapped: true, hidden: false, at: [400, 300], size: [1100, 700], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'Hello Frame', pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
      hypr.send('openwindow>>c1,1,atmos,Hello Frame');
      const taskbar = await waitFor(() => shellPage(app, 'taskbar').evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => ({ id: entry.dataset.id, label: entry.getAttribute('aria-label'), title: entry.title, icon: !!entry.querySelector('.atmos-extension-icon[style*="data:image/svg"]'), ring: !!entry.querySelector('.taskbar-entry-mark') }))),
        list => Array.isArray(list) && list.some(entry => entry.id === 'panel:community:hello-frame'), 60, 150);
      const entry = Array.isArray(taskbar) ? taskbar.find(item => item.id === 'panel:community:hello-frame') : null;
      check('…mapped: an app on the taskbar with its name and icon', !!entry && /Hello Frame/.test(entry.label || '') && entry.icon, { taskbar });
      check('…on the taskbar by its name alone', !!entry && entry.label === 'Hello Frame', { entry });

      await show(page, 'glass-panel');
      const glassWin = await panelPage(app, 'glass-panel');
      const fill = glassWin ? await waitFor(() => glassWin.evaluate(() => {
        const body = document.querySelector('.panel-body')?.getBoundingClientRect();
        const frame = document.querySelector('.panel-body iframe')?.getBoundingClientRect();
        return body && frame ? { inner: innerHeight, top: Math.round(body.top), body: Math.round(body.height), frame: Math.round(frame.height), glass: document.querySelectorAll('.atmos-frame-glass').length } : null;
      }), value => value?.glass > 0, 60) : null;
      check('a glass panel\'s frame fills its window under the title bar, its glass drawn',
        !!fill && fill.body > 200 && fill.frame === fill.body && Math.abs(fill.top + fill.body - fill.inner) <= 1 && fill.glass > 0, { fill });

      await show(page, 'clash-panel');
      const clashWin = await panelPage(app, 'clash-panel');
      const clashTitle = clashWin ? await clashWin.evaluate(() => document.querySelector('.panel-titlebar-label')?.textContent) : null;
      check('the one called "Sable" opens in a window told apart by its id; nothing is ever on the desktop',
        clashTitle === 'Sable (clash-panel)' && !frameIn(page, 'plugin:clash-panel') && await page.evaluate(() => !document.getElementById('panel-content').firstChild), { clashTitle });

      current = 'added from a file';
      const fromFile = await page.evaluate(async () => {
        const entry = (await window.atmosCore.listPlugins()).find(item => item.id === 'file-panel');
        if (!entry) return { missing: true };
        const before = entry.status;
        await window.atmosCore.approveExtension('plugin', 'file-panel', entry.fingerprint);
        return { before, origin: entry.origin, windowed: await window.atmosCore.panelWindow.list() };
      });
      await show(page, 'file-panel');
      const fileWindow = await panelPage(app, 'file-panel');
      check('added from a file: installed at this start, waiting for approval; approved, its panel gets a window',
        fromFile.before === 'pending' && fromFile.origin?.file === 'file-panel-1.0.0.atmos' && fromFile.windowed?.includes('file-panel') && !!fileWindow, { fromFile, window: !!fileWindow });

      current = 'a second start with --dev-extension';
      // As from a terminal: no Atmos window has the focus (where blur works).
      await app.evaluate(({ BrowserWindow }) => { globalThis.__asked = []; for (const win of BrowserWindow.getAllWindows()) win.blur(); });
      const second = await secondStart([`--dev-extension=${devPanel}`]);
      const question = await waitFor(() => asked(app), list => Array.isArray(list) && list.some(item => item.type === 'question'), 80, 150);
      const devLoaded = await waitFor(() => page.evaluate(async () => ({
        status: (await window.atmosCore.listPlugins()).find(item => item.id === 'dev-panel')?.status || null,
        windowed: await window.atmosCore.panelWindow.list(),
      })), value => value?.status && value.windowed?.includes('dev-panel'), 80, 150);
      await show(page, 'dev-panel');
      const devWindow = await panelPage(app, 'dev-panel');
      const q = Array.isArray(question) ? question.find(item => item.type === 'question') : null;
      check('a second start hands its developer folder over: said where it was started, asked here (naming it), loaded with a window',
        second.code === 0 && /already running: it asks you there to load that folder/.test(second.out)
          && /Load Dev Panel from a folder\?/.test(q?.message || '') && (q?.detail || '').includes(devPanel)
          && devLoaded?.status === 'developer' && !!devWindow, { second, question, devLoaded, window: !!devWindow });
      check('…the question is attached only to the Atmos window you\'re in (from a terminal, a window of its own, never the desktop window out of sight)',
        !!q && q.parent === q.focused, { parent: q?.parent, focused: q?.focused });

      current = 'atmos.files.save and MIDI in a panel window';
      // The frame, once its script has run (it defines what's called below).
      const devFrame = devWindow ? await waitFor(async () => {
        const frame = frameIn(devWindow, 'plugin:dev-panel');
        return frame && await frame.evaluate(() => typeof window.__saveNow === 'function').catch(() => false) ? frame : null;
      }, Boolean, 100) : null;
      const noClick = devFrame ? await devFrame.evaluate(() => window.__saveNow()) : null;
      const savePath = path.join(home, 'Music', 'Dev beat.wav');
      fs.mkdirSync(path.dirname(savePath), { recursive: true });
      await app.evaluate((_electron, file) => { globalThis.__asked = []; globalThis.__savePath = file; }, savePath);
      if (devFrame) await devFrame.click('#save');
      const saved = devFrame ? await waitFor(() => devFrame.evaluate(() => window.__saved), Boolean, 60) : null;
      const onDisk = fs.existsSync(savePath) ? [...fs.readFileSync(savePath)] : null;
      const saveAsked = (await asked(app)).find(item => item.type === 'save');
      check('atmos.files.save in a panel window: refused without a click; after one, Atmos\'s save dialog (naming the extension) and the file written',
        noClick?.error === 'NotAllowedError' && saved?.ok?.name === 'Dev beat.wav' && JSON.stringify(onDisk) === '[82,73,70,70]'
          && /Save a file from Dev Panel/.test(saveAsked?.title || '') && /Dev beat\.wav$/.test(saveAsked?.defaultPath || ''), { noClick, saved, onDisk, saveAsked });
      const twoFrame = fileWindow ? await waitFor(async () => frameIn(fileWindow, 'plugin:file-panel') || null, Boolean, 60) : null;
      const midiDeclared = devFrame ? await devFrame.evaluate(() => window.__midi()) : null;
      const midiUndeclared = twoFrame ? await twoFrame.evaluate(async () => {
        const sdk = await import(new URL('/__atmos/sdk.js', location.href).href).catch(() => null);
        return sdk ? await sdk.default.midi.inputs().then(() => 'listed', error => error.name) : 'no sdk';
      }) : null;
      const allow = devWindow ? await devWindow.evaluate(() => document.querySelector('iframe')?.getAttribute('allow')) : null;
      check('atmos.midi: for the extension that declares "midi" (Atmos opens MIDI; the frame gets no Web MIDI of its own), refused to one that doesn\'t',
        !/midi/.test(allow || '') && midiDeclared?.inputs === 'array' && midiDeclared.listens === 'function' && ['SecurityError', 'NotAllowedError'].includes(midiDeclared.direct)
          && midiUndeclared === 'AtmosPermissionError', { allow, midiDeclared, midiUndeclared });

      current = 'a developer folder\'s new icon';
      // Its window mapped, an app on the taskbar; then a new icon put in its folder as a deploy does (renamed into
      // place, then deployed-at written): the taskbar shows it without Atmos starting again (11 Nov: Sable's didn't).
      hypr.clients = [...hypr.clients, { address: '0xc2', mapped: true, hidden: false, at: [500, 300], size: [900, 600], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'Dev Panel', pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
      hypr.send('openwindow>>c2,1,atmos,Dev Panel');
      const devIcon = () => shellPage(app, 'taskbar').evaluate(() => document.querySelector('.taskbar-entry[data-id="panel:community:dev-panel"] .atmos-extension-icon')?.getAttribute('style') || null);
      const iconBefore = await waitFor(devIcon, value => typeof value === 'string' && value.includes('data:image/svg'), 60, 150);
      fs.writeFileSync(path.join(devPanel, 'icon.svg.new'), DEV_ICON('<circle cx="12" cy="12" r="8" fill="currentColor"/>'));
      fs.renameSync(path.join(devPanel, 'icon.svg.new'), path.join(devPanel, 'icon.svg'));
      fs.writeFileSync(path.join(devPanel, 'deployed-at'), 'now\n');
      const iconAfter = await waitFor(devIcon, value => typeof value === 'string' && value !== iconBefore, 80, 150);
      const shape = style => { const data = /base64,([A-Za-z0-9+/=]+)/.exec(style || '')?.[1]; return data ? (/<(rect|circle)/.exec(Buffer.from(data, 'base64').toString())?.[1] ?? null) : null; };
      check('a developer folder\'s icon changed (as a deploy puts it): the taskbar shows the new one, no restart',
        shape(iconBefore) === 'rect' && shape(iconAfter) === 'circle', { before: shape(iconBefore), after: shape(iconAfter) });

      await app.evaluate(() => { globalThis.__asked = []; });
      const refusedStart = await secondStart([`--dev-extension=${devClash}`]);
      const told = await waitFor(() => asked(app), list => Array.isArray(list) && list.length > 0, 80, 150);
      const helloPath = await page.evaluate(async () => (await window.atmosCore.listPlugins()).find(item => item.id === 'hello-frame')?.path);
      check('…a folder with an installed extension\'s id is refused, said rather than asked',
        refusedStart.code === 0 && Array.isArray(told) && told.length === 1 && told[0].type === 'info'
          && /an installed extension has the id 'hello-frame'/.test(told[0].detail || '') && helloPath && !helloPath.startsWith(devClash), { told, helloPath });

      // A question left open (out of sight, unanswered) doesn't hold up Settings.
      await app.evaluate(() => { globalThis.__asked = []; globalThis.__hold = true; });
      const held = await secondStart([`--dev-extension=${devThree}`]);
      const heldQuestion = await waitFor(() => asked(app), list => Array.isArray(list) && list.some(item => item.type === 'question'), 80, 150);
      await app.evaluate(() => { globalThis.__asked = []; });
      await choose(app, devTwo);
      const developed = await Promise.race([
        page.evaluate(() => window.atmosCore.extensionManager.developFolder().catch(error => ({ error: error.message }))),
        sleep(8000).then(() => ({ stalled: true })),
      ]);
      const questions = (await asked(app)).filter(item => item.type !== 'open');
      await app.evaluate(() => { globalThis.__hold = false; globalThis.__release?.(); });
      const threeLoaded = await page.evaluate(async () => (await window.atmosCore.listPlugins()).some(item => item.id === 'dev-three'));
      check('Settings\' Develop from a folder: loaded at once, not asked again, even with a question still open',
        held.code === 0 && Array.isArray(heldQuestion) && heldQuestion.some(item => item.type === 'question' && /Dev Three/.test(item.message || ''))
          && developed?.loaded?.[0]?.id === 'dev-two' && questions.length === 0 && threeLoaded === false, { developed, questions, threeLoaded });

      const revoked = await page.evaluate(() => window.atmosCore.revokeExtensionApproval('plugin', 'hello-frame'));
      const closed = await waitFor(async () => !app.windows().some(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=hello-frame')), Boolean, 60);
      const reopened = await page.evaluate(() => window.atmosCore.panelWindow.open('hello-frame'));
      check('its approval removed: its window closes, and doesn\'t open again', revoked?.stopped?.includes('plugin:hello-frame') && closed === true && reopened === false, { revoked, closed, reopened });
    });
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
