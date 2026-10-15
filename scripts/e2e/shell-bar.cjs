// The command bar as a window of its own (js/shell/bar.js; command-bar.js
// mode 'window'; shell-host.cjs showBar/hideBar), in the Atmos session, on a
// Wayland display (headless sway will do), against a stand-in Hyprland in
// this run's own runtime folder (clients, monitors at 3840×2160 ×1.25, eval
// recorded). No compositor is started and no real Hyprland is reached. The
// keyboard handover, as Hyprland is told it:
//   - the bar's window is made once and kept below the screen;
//   - its window exactly as tall as what it draws (nothing empty to blur);
//   - Super (the launcher) over another app: the bar placed above the
//     taskbar and given the keyboard, Atmos's window left where it is;
//   - typed there, the list is the desktop's logic's (rev/theme light), and
//     Enter runs it; the bar goes, the keyboard back to the app;
//   - Esc clears, then closes, the keyboard back;
//   - a command acting in Atmos (rev/settings): the keyboard to its window;
//   - the keyboard gone elsewhere (a click on another window): the bar goes,
//     nothing taken back;
//   - text the desktop sets is taken only over what it was set for;
//   - keys typed in an extension's field before the bar had the keyboard go
//     before what was typed in the bar since (mergeFollow, in the window);
//   - a flash of what a command did: shown without the keyboard, then away;
//   - typing never brings Atmos's window forward.
// Usage: node scripts/e2e/shell-bar.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');


const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-bar'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-bar.cjs: needs a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-shell-bar-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();

const SCREEN = { width: 3072, height: 1728 };
// Each shell window is the size of what it draws: the bar's height is its page's.
// Its places, read from the Lua Atmos sent: shown, anchored 8 points above the taskbar, 720 wide; hidden, below the screen.
const placesOf = (address, evals) => evals.filter(text => text.includes(`'${address}'`)).map(text => {
  const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
  return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], text } : null;
}).filter(Boolean);
const isShown = place => place.width === 720 && place.x === 8 && place.y + place.height === SCREEN.height - 54 - 8 && place.height >= 48;
const isHidden = place => place.y > SCREEN.height + 1000;

const hypr = { clients: [], evals: [], eventSockets: new Set() };
const client = (address, extra) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
  class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 5, ...extra,
});
const MONITORS = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else if (request === 'j/monitors') socket.end(MONITORS);
  else if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); socket.end('ok'); }
  else socket.end('unknown request');
}));
const events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const send = line => { for (const socket of hypr.eventSockets) socket.write(`${line}\n`); };
const setClient = (address, patch) => { hypr.clients = hypr.clients.map(item => (item.address === address ? { ...item, ...patch } : item)); };
/** Hyprland told to place `address` so (`fits`), with `also` in the same Lua, since eval number `from`. */
const placed = async (address, fits, also = '', from = 0, timeout = 4000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (placesOf(address, hypr.evals.slice(from)).some(place => fits(place) && place.text.includes(also))) return true; await sleep(50); }
  return false;
};
const told = async (text, from = 0, timeout = 4000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (hypr.evals.slice(from).some(item => item.includes(text))) return true; await sleep(50); }
  return false;
};

(async () => {
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${path.join(home, 'none')}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    // Steam has the keyboard; Atmos's windows as Hyprland would list them, the bar where its rule put it.
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid, size: [3072, 1728], focusHistoryID: 1 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid, at: [0, 1674], size: [3072, 54], pinned: true, focusHistoryID: 3 }),
      client('0xa3', { title: 'Atmos Command Bar', class: 'atmos', pid, at: [0, 9999], size: [720, 480], pinned: true, focusHistoryID: 4 }),
      client('0xb2', { title: 'Steam', class: 'steam', pid: 777, workspace: { id: 2, name: '2' }, floating: false, focusHistoryID: 0 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('activewindowv2>>b2');

    current = 'the bar\'s window';
    let bar = null;
    for (let i = 0; i < 100 && !bar; i++) { bar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=bar')); if (!bar) await sleep(100); }
    await bar?.waitForSelector('.bar-window input', { state: 'attached', timeout: 15000 });
    check('the command bar\'s window is made once, as Atmos starts', !!bar);
    check('…drawing nothing until it\'s first opened (it maps on the screen and is moved away)', await bar.evaluate(() => document.querySelector('.bar-window').hidden === true));
    check('…and kept below the screen', await placed('0xa3', isHidden), hypr.evals);
    setClient('0xa3', { at: [8, 9999] });

    const barState = () => bar.evaluate(() => ({
      value: document.querySelector('.bar-window input').value,
      focused: document.activeElement === document.querySelector('.bar-window input'),
      rows: [...document.querySelectorAll('.command-bar-item')].map(item => item.querySelector('.command-bar-item-title')?.textContent.trim()),
    }));
    const toggle = () => page.evaluate(async () => (await import('atmos-core/core/command-bar.js')).toggleCommandBar());
    const isOpen = () => page.evaluate(async () => (await import('atmos-core/core/command-bar.js')).isCommandBarOpen());

    current = 'Super over Steam';
    let mark = hypr.evals.length;
    await toggle();
    const opened = await placed('0xa3', isShown, lua.focusWindow('0xa3'), mark);
    check('Super over another app: the bar placed above the taskbar and given the keyboard', opened, hypr.evals.slice(mark));
    check('…Atmos\'s own window left where it is', !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1'))), hypr.evals.slice(mark));
    setClient('0xa3', { at: [8, 1100], focusHistoryID: 0 }); setClient('0xb2', { focusHistoryID: 1 });
    send('activewindowv2>>a3');
    await bar.waitForFunction(() => document.activeElement === document.querySelector('.bar-window input'), null, { timeout: 4000 }).catch(() => {});
    check('…its field has the keyboard in the window', (await barState()).focused);

    current = 'typing';
    mark = hypr.evals.length;
    await bar.keyboard.type('rev/theme light', { delay: 15 });
    await bar.waitForFunction(() => document.querySelectorAll('.command-bar-item').length > 0, null, { timeout: 4000 }).catch(() => {});
    let state = await barState();
    check('typed in its window: the list is the desktop\'s logic\'s', state.value === 'rev/theme light' && state.rows.length > 0, state);
    const drawnHeight = await bar.evaluate(() => Math.ceil(document.querySelector('.bar-window').getBoundingClientRect().height));
    check('…the window exactly as tall as the field and its list (nothing empty to blur)', drawnHeight > 48 && await placed('0xa3', place => isShown(place) && Math.abs(place.height - drawnHeight) <= 1, '', mark), { drawnHeight, places: placesOf('0xa3', hypr.evals.slice(mark)).map(({ text, ...place }) => place) });
    await bar.screenshot({ path: path.join(out, 'bar.png') }).catch(() => {});
    await bar.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.appTheme === 'atmos-light', null, { timeout: 4000 }).catch(() => {});
    check('…Enter runs it (the theme is light)', await page.evaluate(() => document.documentElement.dataset.appTheme) === 'atmos-light');
    check('…and the bar goes, the keyboard back to the app', !(await isOpen()) && await placed('0xa3', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    check('typing never brought Atmos\'s window forward', !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1'))), hypr.evals.slice(mark));
    setClient('0xa3', { at: [8, 9999], focusHistoryID: 4 }); setClient('0xb2', { focusHistoryID: 0 });
    send('activewindowv2>>b2');
    await sleep(300);

    current = 'Esc';
    await toggle();
    await sleep(300);
    setClient('0xa3', { at: [8, 1100] });
    await bar.keyboard.type('abc');
    await sleep(200);
    await bar.keyboard.press('Escape');
    await sleep(300);
    state = await barState();
    check('Esc clears what\'s typed, the bar still open', state.value === '' && await isOpen(), state);
    mark = hypr.evals.length;
    await bar.keyboard.press('Escape');
    check('…Esc again closes it, the keyboard back to the app', await placed('0xa3', isHidden, lua.focusWindow('0xb2'), mark) && !(await isOpen()), hypr.evals.slice(mark));
    await sleep(300);

    current = 'a command acting in Atmos';
    await toggle();
    await sleep(300);
    await bar.keyboard.type('rev/settings', { delay: 15 });
    await sleep(500);
    mark = hypr.evals.length;
    await bar.keyboard.press('Enter');
    const settingsHidden = await placed('0xa3', isHidden, '', mark);
    await sleep(500);
    const desktopRaised = hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1')));
    // Settings is a window of its own (step 7b): Atmos's window, which covers the screen, stays behind the apps (12 Oct: it hid them all).
    check('rev/settings: the bar goes, and Atmos\'s desktop window isn\'t brought over the apps (Settings\' own window comes forward)', settingsHidden && !desktopRaised, hypr.evals.slice(mark));
    await page.evaluate(async () => { const menu = await import('atmos-core/core/settings-menu.js'); if (menu.isSettingsMenuOpen()) menu.closeSettingsMenu(); });
    await sleep(300);

    current = 'the keyboard gone elsewhere';
    await toggle();
    // Past the bar's first moments (bar.js: the keyboard lost then is taken back, Hyprland settling).
    await sleep(800);
    mark = hypr.evals.length;
    await bar.evaluate(() => window.dispatchEvent(new Event('blur')));
    await sleep(500);
    const awayEvals = hypr.evals.slice(mark);
    check('the keyboard gone to another window: the bar goes, nothing taken back', !(await isOpen()) && placesOf('0xa3', awayEvals).some(isHidden)
      && !awayEvals.some(text => /hl\.dsp\.focus/.test(text)), awayEvals);

    current = 'text the desktop sets';
    await toggle();
    await sleep(300);
    await bar.keyboard.type('rev/the');
    await sleep(300);
    const barContents = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Command Bar')?.webContents.id);
    const sendToBar = payload => app.evaluate(({ webContents }, { id, payload }) => webContents.fromId(id).send('shell:message', 'bar', payload), { id: barContents, payload });
    await sendToBar({ type: 'value', value: 'stale', caret: 5, base: 2 });
    await sleep(200);
    const stale = (await barState()).value;
    await sendToBar({ type: 'value', value: 'rev/theme ', caret: 10, base: 7 });
    await sleep(200);
    const fresh = (await barState()).value;
    check('text the desktop sets is taken only over what it was set for (typed since: kept)', stale === 'rev/the' && fresh === 'rev/theme ', { stale, fresh });
    await bar.keyboard.press('Escape'); await bar.keyboard.press('Escape');
    await sleep(300);

    current = 'typed fast in an extension\'s field';
    await page.evaluate(() => {
      window.__opener = document.createElement('div');
      window.dispatchEvent(new CustomEvent('atmos:command-bar-open', { detail: { text: 'rev/the', from: window.__opener, extension: 'plugin:finance' } }));
    });
    await sleep(300);
    await bar.keyboard.type('X');
    await sleep(150);
    const accepted = await page.evaluate(() => {
      const detail = { from: window.__opener, text: 'rev/theme' }; // the field's text by then
      window.dispatchEvent(new CustomEvent('atmos:command-bar-follow', { detail }));
      return detail.accepted === true;
    });
    await sleep(300);
    state = await barState();
    check('keys typed in an extension\'s field go before what was typed in the bar since', accepted && state.value === 'rev/themeX', { accepted, state });
    await bar.keyboard.press('Escape'); await bar.keyboard.press('Escape');
    await sleep(300);

    current = 'a flash';
    mark = hypr.evals.length;
    await page.evaluate(() => window.atmosCore.shellLink.send('bar', { type: 'flash', text: 'Wallpaper changed', ms: 600 }));
    const shownFlash = await placed('0xa3', place => place.x === 8 && place.width === 720 && place.y + place.height === SCREEN.height - 54 - 8, lua.raiseWindow('0xa3'), mark);
    const flashText = await bar.evaluate(() => !document.querySelector('.bar-window-flash').hidden && document.querySelector('.bar-window-flash').textContent);
    const flashEvals = hypr.evals.slice(mark);
    check('a flash of what a command did: shown without the keyboard', shownFlash && flashText === 'Wallpaper changed' && !flashEvals.some(text => text.includes(lua.focusWindow('0xa3'))), { flashText, flashEvals });
    setClient('0xa3', { at: [8, 1100] });
    mark = hypr.evals.length;
    check('…then away', await placed('0xa3', isHidden, '', mark, 3000), hypr.evals.slice(mark));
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
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
