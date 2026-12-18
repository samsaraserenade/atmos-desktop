// Extensions' effects (SDK 1.12): a sandboxed extension's effect over the
// windows, in the Atmos session with the shell's windows, on a Wayland
// display (headless sway will do), against a stand-in Hyprland in this
// run's own runtime folder, with Weather (community/weather) installed. No
// compositor is started and no real Hyprland is reached.
//   - not approved: no effects' window;
//   - approved (it asks "Draw effects over your windows…"): the effects'
//     window ("Atmos Effects", a child window of Atmos's page), taking no
//     keyboard, placed over the work area and pinned by the shell, its
//     frame Weather's effect, sandboxed as any community frame;
//   - the frame hears where the windows are (atmos.surface.onWindows), as
//     hyprland.lua says them (atmosEffects.report), and again as they change;
//   - its state set from another of its frames (its background frame's):
//     snow, heavily: drawn; what settles on a
//     window handed to Atmos as art (atmos.surface.setWindowArt): with no
//     plugin to draw it, Weather draws it itself; with one (the stand-in
//     says "atmos-art 1"), written to $XDG_RUNTIME_DIR/atmos/window-art
//     (0600) for the window's stable id, and the compositor told to read it;
//   - under a fullscreen window nothing (shown: false), and back;
//   - rain chosen, drawn; then your weather (a planted forecast: a storm with
//     hail), drawn;
//   - Weather's approval removed: the effect goes, and its window with it, and
//     its art from the windows (the file emptied, the compositor told).
// Usage: node scripts/e2e/shell-effects.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-effects'));
// Weather has a repository of its own.
const weatherRepo = path.join(process.env.ATMOS_EXTENSIONS_DIR || path.join(require('os').homedir(), 'Atmos', 'atmos-extensions'), 'atmos-weather');
if (!fs.existsSync(path.join(weatherRepo, 'extension.json'))) { console.error(`shell-effects.cjs: needs Weather, in ${weatherRepo}`); process.exit(2); }
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-effects.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
const SCREEN = { width: 3072, height: 1728 };

(async () => {
  const { home, env, installRoot } = isolatedEnv('atmos-shell-effects-');
  fs.cpSync(weatherRepo, path.join(installRoot, 'plugins', 'weather'), { recursive: true, filter: source => !/[\\/](tests|\.git|node_modules|dist)([\\/]|$)/.test(source.slice(weatherRepo.length)) });
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  // What hyprland.lua's atmosEffects.report would say: changed by the test.
  const hypr = { clients: [], evals: [], sockets: new Set(), report: 'atmos-effects 0 1674 w1 0xb1:402653190,400,300,1000,700', art: '0' };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) hypr.evals.push(request.slice(6));
    const answer = request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors
      : request.startsWith('/eval ') && request.includes('atmosEffects.report') ? `error: ${hypr.report}`
        : request.startsWith('/eval ') && request.includes('hl.atmos.art()') ? `error: atmos-art ${hypr.art}`
          : request.startsWith('/eval ') ? 'ok' : 'unknown request';
    socket.end(answer);
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  hypr.send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const app = await electron.launch({
    executablePath: ELECTRON,
    // E2E_GPU=swiftshader: WebGL in software, so Weather draws as it does on a GPU (else its 2D fallback).
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', ...(process.env.E2E_GPU === 'swiftshader' ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--disable-gpu']), '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const log = fs.createWriteStream(path.join(out, 'atmos.log'));
  app.process().stdout.on('data', data => log.write(data));
  app.process().stderr.on('data', data => log.write(data));
  const exited = new Promise(resolve => app.process().once('exit', resolve));
  const effectsWindow = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && item.getTitle() === 'Atmos Effects');
    return win ? { focusable: win.isFocusable(), bounds: win.getBounds() } : null;
  });
  const effectsPage = async () => {
    for (const candidate of app.windows()) {
      if (candidate.isClosed()) continue;
      if (await candidate.evaluate(() => document.documentElement.classList.contains('atmos-surface-effects')).catch(() => false)) return candidate;
    }
    return null;
  };
  const effectFrame = async () => {
    const page = await effectsPage();
    return page?.frames().find(frame => frame.url().startsWith('atmos-ext://plugin-weather/') && frame.url().includes('surface=effect')) || null;
  };
  /** What the effect heard last of the windows (its SDK keeps it for a listener added later). */
  const heard = frame => frame.evaluate(async () => {
    const { surface } = await import('atmos-sdk');
    return new Promise(resolve => { const off = surface.onWindows(scene => { off(); resolve(JSON.parse(JSON.stringify(scene))); }); setTimeout(() => resolve(null), 2000); });
  });
  /** How many pixels of the effects' window are drawn on (not see-through). */
  const drawn = () => app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && item.getTitle() === 'Atmos Effects');
    if (!win) return -1;
    const bitmap = (await win.webContents.capturePage()).toBitmap();
    let count = 0;
    for (let i = 3; i < bitmap.length; i += 4 * 7) if (bitmap[i] > 24) count += 1;
    return count;
  });
  try {
    hypr.pid = await app.evaluate(() => process.pid);
    hypr.client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [hypr.client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'not approved';
    const listed = await page.evaluate(async () => (await window.atmosCore.listPlugins()).find(item => item.id === 'weather'));
    await sleep(1500);
    check('Weather waits for approval, asking to draw over your windows; no effects\' window meanwhile',
      listed && listed.status !== 'active' && (listed.permissionSummary || []).some(line => /Draw effects over your windows/.test(line)) && !(await effectsWindow()),
      { status: listed?.status, permissions: listed?.permissionSummary });

    current = 'approved';
    await page.evaluate(async fingerprint => window.atmosCore.approveExtension('plugin', 'weather', fingerprint), listed.fingerprint);
    const made = await waitFor(effectsWindow, Boolean, 100, 150);
    check('approved: the effects\' window ("Atmos Effects"), which never takes the keyboard', made && made.focusable === false, made);
    hypr.clients = [...hypr.clients, hypr.client('0xa9', 'Atmos Effects', { at: [700, 400], size: [1280, 720] })];
    let mark = hypr.evals.length;
    hypr.send('openwindow>>a9,1,atmos,Atmos Effects');
    // The work area: the screen above the taskbar.
    const area = { x: 0, y: 0, width: SCREEN.width, height: SCREEN.height - 54 };
    const placed = await waitFor(async () => hypr.evals.slice(mark).some(text => text.includes(lua.placeWindow('0xa9', area))), Boolean, 60, 100);
    const pinned = hypr.evals.slice(mark).some(text => text.includes(lua.pinWindow('0xa9')));
    const told = hypr.evals.some(text => text.includes(lua.registerAtmos('0xa9', 'effects')));
    check('the shell places it over the work area (never behind the taskbar\'s glass), pins it, and tells hyprland.lua it\'s Atmos\'s effects\' window', placed && pinned && told, { placed, pinned, told, evals: hypr.evals.slice(mark).slice(-6) });

    current = 'the effect\'s frame';
    const frame = await waitFor(effectFrame, Boolean, 100, 150);
    const sandbox = frame && await (await effectsPage()).evaluate(() => document.querySelector('.atmos-effect iframe')?.getAttribute('sandbox'));
    const isolated = frame && await frame.evaluate(() => {
      let parentReachable = false;
      try { parentReachable = !!window.parent.document; } catch { parentReachable = false; }
      return { parentReachable, core: typeof window.atmosCore };
    });
    check('its frame is Weather\'s effect, sandboxed as any community frame (no parent, no atmosCore)',
      frame && sandbox === 'allow-scripts allow-same-origin allow-forms allow-pointer-lock' && isolated?.parentReachable === false && isolated?.core === 'undefined', { url: frame?.url(), sandbox, isolated });

    current = 'the windows heard';
    const first = frame && await waitFor(() => heard(frame), value => value?.windows?.length === 1, 40, 150);
    check('it hears where the windows are, as hyprland.lua says them (rectangles with an id of its own, never the address), and the floor',
      first?.shown === true && first.floor === 1674 && JSON.stringify(first.windows) === JSON.stringify([{ id: 1, x: 400, y: 300, width: 1000, height: 700 }]), first);
    hypr.report = 'atmos-effects 0 1674 w1 0xb1:402653190,450,300,1000,700;0xb2:402653191,1500,200,900,600';
    const moved = frame && await waitFor(() => heard(frame), value => value?.windows?.length === 2, 40, 150);
    check('and again as they change (one moved keeps its id, one opened gets its own), without a word from Hyprland',
      JSON.stringify(moved?.windows?.map(window => [window.id, window.x])) === '[[1,450],[2,1500]]', moved);

    current = 'drawn';
    // Its state, set from its background frame (a frame doesn't hear its own changes, so not from the
    // effect's): snow, heavily.
    const bootFrame = await waitFor(async () => app.windows().filter(win => !win.isClosed()).flatMap(win => win.frames())
      .find(item => item.url().startsWith('atmos-ext://plugin-weather/') && item.url().includes('surface=boot')) || null, Boolean, 80, 150);
    const choose = patch => bootFrame?.evaluate(async patch => { const { default: atmos } = await import('atmos-sdk'); await atmos.state.update(patch); }, patch);
    await choose({ effect: { mode: 'snow', amount: 1, wind: 0.15, place: 'home' } });
    const snowing = await waitFor(drawn, count => count > 200, 40, 250);
    check('its state set from its background frame: snow, heavily; drawn over the windows', bootFrame && snowing > 200, { frame: bootFrame?.url(), pixels: snowing });
    // What it looks like, for a person to see (out/snow.png, out/rain.png): the effects' window alone.
    const picture = async name => {
      const png = await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && item.getTitle() === 'Atmos Effects');
        return win ? (await win.webContents.capturePage()).toPNG().toString('base64') : null;
      }).catch(() => null);
      if (png) fs.writeFileSync(path.join(out, name), Buffer.from(png, 'base64'));
    };
    await sleep(12000);
    await picture('snow.png');
    // How long a frame takes in Weather's worker, and how it draws (stats it keeps for this).
    const stats = await frame.evaluate(() => globalThis.__weatherStats || null).catch(() => null);
    details.stats = stats;
    console.log(`Weather: ${JSON.stringify(stats)}`);
    current = 'the windows\' snow';
    // What settles on the windows: Atmos asked to draw it; no plugin here yet, so Weather draws it.
    const artFile = path.join(runtime, 'atmos', 'window-art');
    const artSaid = () => frame.evaluate(() => globalThis.__weatherArt || null);
    const unaided = await waitFor(artSaid, value => value?.windows > 0, 240, 250);
    const evalsArt = hypr.evals.filter(text => text.includes('hl.atmos.art()'));
    check('what settles on a window is handed to Atmos as art; with no plugin to draw it, Weather draws it itself',
      unaided?.drawn === false && evalsArt.length > 0 && evalsArt.every(text => text === lua.windowArt()), { unaided, evals: evalsArt.slice(-2) });
    // A plugin (the stand-in says it read it): the file, for the windows' stable ids.
    hypr.art = '1';
    const aided = await waitFor(artSaid, value => value?.drawn === true, 80, 250);
    const read = () => {
      const bytes = fs.readFileSync(artFile);
      const windows = [];
      let at = 12;
      for (let n = bytes.readUInt32LE(8); n > 0; n--) {
        windows.push({ window: String(bytes.readBigUInt64LE(at)), width: bytes.readUInt16LE(at + 8), height: bytes.readUInt16LE(at + 10), scale: bytes[at + 12] });
        at += 16 + bytes[at + 13] * 4 + bytes.readUInt16LE(at + 8) * bytes.readUInt16LE(at + 10);
      }
      return { magic: bytes.subarray(0, 4).toString('latin1'), windows, whole: at === bytes.length, mode: fs.statSync(artFile).mode & 0o777 };
    };
    const file = await waitFor(async () => read(), value => value.windows.length > 0, 20, 250);
    check('with Atmos\'s plugin: drawn by it, from $XDG_RUNTIME_DIR/atmos/window-art (yours alone), the windows named by their stable ids, never the effect\'s',
      aided?.drawn === true && file.magic === 'ATMA' && file.whole && file.mode === 0o600
        && file.windows.every(art => ['402653190', '402653191'].includes(art.window) && art.height === 8 && art.scale >= 3), { aided, file });
    current = 'fullscreen';
    hypr.report = 'atmos-effects 1 -1 ';
    const hidden = await waitFor(() => heard(frame), value => value?.shown === false, 40, 150);
    const cleared = await waitFor(drawn, count => count === 0, 40, 250);
    if (cleared !== 0) await picture('fullscreen-left.png');
    check('under a fullscreen window: told it isn\'t shown, and nothing drawn', hidden?.shown === false && cleared === 0, { hidden, cleared });
    hypr.report = 'atmos-effects 0 1674 w1 0xb1:402653190,450,300,1000,700;0xb2:402653191,1500,200,900,600';
    const back = await waitFor(drawn, count => count > 200, 40, 250);
    check('and back once it\'s gone', back > 200, { pixels: back });

    current = 'the other weather';
    // Rain, chosen; then your weather, from a forecast planted for a place of yours (a storm with hail, fresh, so
    // its background frame doesn't ask Open-Meteo): each drawn.
    await choose({ effect: { mode: 'rain', amount: 1, wind: 0.3, place: 'home' } });
    const raining = await waitFor(drawn, count => count > 100, 60, 250);
    await sleep(1500);
    await picture('rain.png');
    const storm = { code: 99, rain: 6, showers: 0, snowfall: 0, temperature: 4, windSpeed: 30, windDirection: 270, windGusts: 60, isDay: true };
    await choose({
      places: [{ id: 'e2e', name: 'Stormy', sub: '', country: '', lat: 51.5, lon: 0 }],
      'forecast:e2e': { at: Date.now(), lat: 51.5, lon: 0, label: 'Stormy', forecast: { current: storm, hourly: { time: [] }, daily: { time: [] } }, air: null, error: null },
      effect: { mode: 'weather', amount: 0.5, wind: 0, place: 'home' },
    });
    const drawing = await waitFor(() => frame.evaluate(() => globalThis.__weatherDrawn || null), value => value?.mix?.hail > 0, 40, 250);
    const stormy = await waitFor(drawn, count => count > 100, 60, 250);
    await sleep(1500);
    await picture('storm.png');
    check('rain chosen, drawn; then your weather (a storm with hail where you are): told to the worker, drawn',
      raining > 100 && stormy > 100 && drawing?.storm === 1 && drawing?.mix?.rain > 0, { raining, stormy, drawing });
    await choose({ effect: { mode: 'snow', amount: 1, wind: 0.15, place: 'home' } });

    current = 'approval removed';
    await page.evaluate(async () => window.atmosCore.revokeExtensionApproval('plugin', 'weather'));
    const gone = await waitFor(effectsWindow, value => value === null, 60, 150);
    const emptied = await waitFor(async () => read(), value => value.windows.length === 0, 40, 250);
    check('its approval removed: the effect goes, and the effects\' window with it, and its art from the windows', gone === null && emptied.windows.length === 0, { gone, emptied });
  } catch (error) {
    check(`finished (at: ${current})`, false, String(error.stack || error));
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total: Object.keys(checks).length, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed, total: report.total }));
  process.exit(passed === report.total ? 0 : 1);
})();
