// The command bar as a window of its own (launcher/bar.js; command-bar.js
// mode 'window'; shell-host.cjs showBar/hideBar), in the Atmos session, on a
// Wayland display (headless sway will do), against a stand-in Hyprland in
// this run's own runtime folder (clients, monitors at 3840×2160 ×1.25, eval
// recorded). No compositor is started and no real Hyprland is reached. The
// keyboard handover, as Hyprland is told it:
//   - the bar's window is made once and kept below the screen;
//   - its window exactly as tall as what it draws (nothing empty to blur);
//   - Super (the launcher) over another app: the bar placed above the
//     taskbar and given the keyboard, Atmos's window left where it is;
//   - typed there, the list is the desktop's logic's (settings desk), and
//     Enter runs it; the bar goes, the keyboard back to the app;
//   - Esc clears, then closes, the keyboard back;
//   - a command acting in Atmos (settings): the keyboard to its window;
//   - the keyboard gone elsewhere (a click on another window): the bar goes,
//     nothing taken back;
//   - text the desktop sets is taken only over what it was set for;
//   - a flash of what a command did: shown without the keyboard, then away;
//   - typing never brings Atmos's window forward.
// Usage: node scripts/e2e/shell-bar.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');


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
// The bar's window is one size while it's open (what's in it moves without Hyprland); a flash, the taskbar's row.
// Its places, read from the Lua Atmos sent: shown, at the screen's bottom left with its field in the taskbar's row, 560 wide; hidden, below the screen.
const placesOf = (address, evals) => evals.filter(text => text.includes(`'${address}'`)).map(text => {
  const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
  return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], text } : null;
}).filter(Boolean);
const isShown = place => place.width === 560 && place.x === 0 && place.y + place.height === SCREEN.height && place.height >= 54;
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

(async () => {
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    // Steam has the keyboard; Atmos's windows as Hyprland would list them, the bar where its rule put it.
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid, size: [3072, 1728], focusHistoryID: 1 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid, at: [0, 1674], size: [3072, 54], pinned: true, focusHistoryID: 3 }),
      client('0xa3', { title: 'Atmos Command Bar', class: 'atmos', pid, at: [0, 9999], size: [560, 480], pinned: true, focusHistoryID: 4 }),
      client('0xb2', { title: 'Steam', class: 'steam', pid: 777, workspace: { id: 2, name: '2' }, floating: false, focusHistoryID: 0 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('activewindowv2>>b2');
    check('a start: the taskbar never over the screen (pages/intro.js is intro\'s)', !placesOf('0xa2', hypr.evals).some(place => place.height > 54));

    current = 'the bar\'s window';
    let bar = null;
    for (let i = 0; i < 100 && !bar; i++) { bar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=bar')); if (!bar) await sleep(100); }
    await bar?.waitForSelector('.bar-window input', { state: 'attached', timeout: 15000 });
    check('the command bar\'s window is made once, as Atmos starts', !!bar);
    check('…drawing nothing until it\'s first opened (it maps on the screen and is moved away)', await bar.evaluate(() => document.querySelector('.bar-window').hidden === true));
    check('…and kept below the screen', await placed('0xa3', isHidden), hypr.evals);
    setClient('0xa3', { at: [0, 9999] });

    const barState = () => bar.evaluate(() => ({
      value: document.querySelector('.bar-window input').value,
      focused: document.activeElement === document.querySelector('.bar-window input'),
      rows: [...document.querySelectorAll('.command-bar-item')].map(item => item.querySelector('.command-bar-item-title')?.textContent.trim()),
    }));
    const toggle = () => page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).toggleCommandBar());
    const isOpen = () => page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).isCommandBarOpen());

    current = 'Super over Steam';
    let mark = hypr.evals.length;
    await toggle();
    const opened = await placed('0xa3', isShown, lua.focusWindow('0xa3'), mark);
    check('Super over another app: the bar placed above the taskbar and given the keyboard', opened, hypr.evals.slice(mark));
    check('…Atmos\'s own window left where it is', !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1'))), hypr.evals.slice(mark));
    setClient('0xa3', { at: [0, 1100], focusHistoryID: 0 }); setClient('0xb2', { focusHistoryID: 1 });
    send('activewindowv2>>a3');
    await bar.waitForFunction(() => document.activeElement === document.querySelector('.bar-window input'), null, { timeout: 4000 }).catch(() => {});
    check('…its field has the keyboard in the window', (await barState()).focused);

    await sleep(500);
    await bar.screenshot({ path: path.join(out, 'bar-empty.png') }).catch(() => {});
    // 31 Dec: command-bar.css lost its end, and the strip was Chromium's own grey buttons, icons to the left.
    const plain = await bar.evaluate(() => [...document.querySelectorAll('.bar-window[data-rail] .command-bar-item')].map(item => {
      const look = getComputedStyle(item), box = item.getBoundingClientRect(), icon = item.querySelector('.command-bar-item-icon').getBoundingClientRect();
      return { back: look.backgroundColor, border: look.borderTopWidth, off: Math.abs((icon.left + icon.right) / 2 - (box.left + box.right) / 2) };
    }));
    check('the strip\'s icons stand in the middle, on nothing of their own', plain.length > 1 && plain.every(item => item.back === 'rgba(0, 0, 0, 0)' && item.border === '0px' && item.off <= 1), plain);

    current = 'typing';
    mark = hypr.evals.length;
    await bar.keyboard.type('settings desk', { delay: 15 });
    await bar.waitForFunction(() => document.querySelectorAll('.command-bar-item').length > 0, null, { timeout: 4000 }).catch(() => {});
    let state = await barState();
    check('typed in its window: the list is the desktop\'s logic\'s', state.value === 'settings desk' && state.rows.length > 0, state);
    const shownPlaces = placesOf('0xa3', hypr.evals).filter(isShown);
    // At most the one placing Atmos does anyway, this stand-in never moving the window: not one for each key.
    check('…the window one size while it\'s open, Hyprland not told as you type', shownPlaces.length > 0 && shownPlaces.every(place => place.height === 480) && placesOf('0xa3', hypr.evals.slice(mark)).length <= 1, { shown: shownPlaces.map(({ text, ...place }) => place), sinceTyping: placesOf('0xa3', hypr.evals.slice(mark)).map(({ text, ...place }) => place) });
    await bar.screenshot({ path: path.join(out, 'bar.png') }).catch(() => {});
    // Something that leaves you where you were: a sum (Settings takes the keyboard to its window).
    await bar.keyboard.press('Escape');
    await bar.keyboard.type('2*3', { delay: 15 });
    await sleep(300);
    await bar.keyboard.press('Enter');
    check('…and the bar goes, the keyboard back to the app', !(await isOpen()) && await placed('0xa3', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    check('typing never brought Atmos\'s window forward', !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1'))), hypr.evals.slice(mark));
    setClient('0xa3', { at: [8, 9999], focusHistoryID: 4 }); setClient('0xb2', { focusHistoryID: 0 });
    send('activewindowv2>>b2');
    await sleep(300);

    current = 'a sum';
    await toggle();
    await sleep(300);
    setClient('0xa3', { at: [8, 1100] });
    await bar.keyboard.type('62,000*0.35');
    await sleep(400);
    state = await barState();
    check('a sum: its answer, one row', state.rows.length === 1 && /21,700/.test(JSON.stringify(state.rows)), state);
    await bar.screenshot({ path: path.join(out, 'bar-sum.png') }).catch(() => {});
    await bar.keyboard.press('Enter');
    await sleep(500);
    check('…Enter copies it, plain, and the bar goes', await app.evaluate(({ clipboard }) => clipboard.readText()) === '21700' && !(await isOpen()));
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
    await bar.keyboard.type('settings', { delay: 15 });
    await sleep(500);
    mark = hypr.evals.length;
    await bar.keyboard.press('Enter');
    const settingsHidden = await placed('0xa3', isHidden, '', mark);
    await sleep(500);
    const desktopRaised = hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa1')));
    // Settings is a window of its own: Atmos's window, which covers the screen, stays behind the apps (12 Oct: it hid them all).
    check('settings: the bar goes, and Atmos\'s desktop window isn\'t brought over the apps (Settings\' own window comes forward)', settingsHidden && !desktopRaised, hypr.evals.slice(mark));
    await page.evaluate(async () => { const menu = await import('atmos-core/settings/settings-menu.js'); if (menu.isSettingsMenuOpen()) menu.closeSettingsMenu(); });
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
    await bar.keyboard.type('the');
    await sleep(300);
    const barContents = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Command Bar')?.webContents.id);
    const sendToBar = payload => app.evaluate(({ webContents }, { id, payload }) => webContents.fromId(id).send('shell:message', 'bar', payload), { id: barContents, payload });
    await sendToBar({ type: 'value', value: 'stale', caret: 5, base: 2 });
    await sleep(200);
    const stale = (await barState()).value;
    await sendToBar({ type: 'value', value: 'theme ', caret: 6, base: 3 });
    await sleep(200);
    const fresh = (await barState()).value;
    check('text the desktop sets is taken only over what it was set for (typed since: kept)', stale === 'the' && fresh === 'theme ', { stale, fresh });
    await bar.keyboard.press('Escape'); await bar.keyboard.press('Escape');
    await sleep(300);

    current = 'a flash';
    mark = hypr.evals.length;
    await page.evaluate(() => window.atmosCore.shellLink.send('bar', { type: 'flash', text: 'Wallpaper changed', ms: 600 }));
    const shownFlash = await placed('0xa3', place => place.x === 0 && place.width === 560 && place.y + place.height === SCREEN.height, lua.raiseWindow('0xa3'), mark);
    const flashSized = await placed('0xa3', place => place.height === 54 && place.y + place.height === SCREEN.height, '', mark);
    check('…the taskbar\'s row alone, nothing else of it in the way of a click', flashSized, placesOf('0xa3', hypr.evals.slice(mark)).map(({ text, ...place }) => place));
    const flashText = await bar.evaluate(() => !document.querySelector('.bar-window-flash').hidden && document.querySelector('.bar-window-flash').textContent);
    const flashEvals = hypr.evals.slice(mark);
    check('a flash of what a command did: shown without the keyboard', shownFlash && flashText === 'Wallpaper changed' && !flashEvals.some(text => text.includes(lua.focusWindow('0xa3'))), { flashText, flashEvals });
    setClient('0xa3', { at: [8, 1100] });
    mark = hypr.evals.length;
    check('…then away', await placed('0xa3', isHidden, '', mark, 3000), hypr.evals.slice(mark));

    setClient('0xa3', { at: [8, 9999], focusHistoryID: 4 }); setClient('0xb2', { focusHistoryID: 0 });
    send('activewindowv2>>b2');
    await sleep(300);

    current = 'in the taskbar\'s row';
    await bar.evaluate(() => {
      window.__moved = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keys, options) { window.__moved.push({ what: String(this.className), pseudo: options?.pseudoElement || null, delay: options?.delay || 0 }); return animate.call(this, keys, options); };
    });
    await toggle();
    await sleep(900);
    const rose = await bar.evaluate(() => window.__moved.slice());
    const inRow = await bar.evaluate(() => {
      const root = document.querySelector('.bar-window'), field = root.querySelector('.bar-window-field'), input = root.querySelector('input'), box = root.getBoundingClientRect();
      const list = root.querySelector('.bar-window-list');
      const items = [...root.querySelectorAll('.command-bar-item')];
      return {
        onTaskbar: root.dataset.onTaskbar !== undefined, rail: root.hasAttribute('data-rail'),
        fieldHeight: Math.round(field.getBoundingClientRect().height), fieldLast: Math.round(box.bottom - field.getBoundingClientRect().bottom),
        glass: getComputedStyle(field).backgroundColor, listGlass: getComputedStyle(list).backgroundColor,
        wordsAt: Math.round(input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft)),
        listWidth: Math.round(list.getBoundingClientRect().width), listBottom: Math.round(list.getBoundingClientRect().bottom), fieldTop: Math.round(field.getBoundingClientRect().top),
        headings: root.querySelectorAll('.command-bar-heading').length,
        rows: items.map(item => ({ title: item.querySelector('.command-bar-item-title')?.textContent.trim(), app: item.classList.contains('is-app'), active: item.classList.contains('active'), width: Math.round(item.getBoundingClientRect().width), height: Math.round(item.getBoundingClientRect().height), top: Math.round(item.getBoundingClientRect().top), says: getComputedStyle(item.querySelector('.command-bar-item-text')).display !== 'none' })),
      };
    });
    check('the field is in the taskbar\'s row: its height, the window\'s last, no glass over the taskbar\'s, its words at the start', inRow.onTaskbar && inRow.fieldHeight === 54 && inRow.fieldLast === 0 && inRow.glass === 'rgba(0, 0, 0, 0)' && inRow.wordsAt === 15, inRow);
    check('nothing typed: the bar bends, what it starts with (Terminal, Files, Device Monitor, Settings and Power) alone up the screen\'s edge, as wide as the taskbar is tall, resting on the field', inRow.rail && inRow.rows.map(row => row.title).join() === 'Terminal,Files,Device Monitor,Settings,Power' && inRow.headings === 0 && inRow.rows.slice(0, 3).every(row => row.app) && inRow.rows.every(row => row.height === 54) && inRow.listWidth === 54 && inRow.listBottom === inRow.fieldTop, inRow);
    const under = await bar.evaluate(() => { const item = document.querySelector('.command-bar-item'), name = item.querySelector('.command-bar-item-text'); return (name.getBoundingClientRect().bottom - item.getBoundingClientRect().bottom) * devicePixelRatio; });
    check('…its name covering the taskbar\'s one bare pixel under it, no more', Math.abs(under - 1) < 0.1, { under, scale: await bar.evaluate(() => devicePixelRatio) });
    check('…the first next to the typing, chosen, the only one saying its name', inRow.rows[0].active && inRow.rows.every((row, index) => !index || row.top < inRow.rows[index - 1].top) && inRow.rows.every(row => row.says === row.active), inRow.rows);
    const barOpacity = await app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'))
      .evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--taskbar-opacity')));
    const listAlpha = Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(inRow.listGlass)?.[1] ?? 1);
    check('…its own glass over the wallpaper: the taskbar\'s tint and opacity, no stronger', barOpacity > 0 && barOpacity < 1 && Math.abs(listAlpha - barOpacity) < 0.01, { listGlass: inRow.listGlass, barOpacity });
    check('…blurred, as the taskbar (the compositor keeps it to what it draws: glass.cpp drawnOnly)', hypr.evals.some(text => text.includes(lua.blurWindow('0xa3'))) && !hypr.evals.some(text => text.includes(lua.noBlurWindow('0xa3'))), hypr.evals.filter(text => text.includes('0xa3')).slice(-3));
    await bar.screenshot({ path: path.join(out, 'bar-apps.png') }).catch(() => {});
    const activeTitle = () => bar.evaluate(() => document.querySelector('.command-bar-item.active .command-bar-item-title')?.textContent.trim());
    await bar.keyboard.press('ArrowUp');
    await sleep(200);
    const upTitle = await activeTitle();
    await bar.keyboard.press('ArrowDown');
    await sleep(200);
    check('…↑ goes up it, ↓ back down', inRow.rows.length < 2 || (upTitle === inRow.rows[1].title && await activeTitle() === inRow.rows[0].title), { upTitle, rows: inRow.rows.map(row => row.title) });
    const windowed = await bar.evaluate(async () => {
      const { listMarkup, RAIL_ROWS } = await import('./launcher/command-bar-view.js');
      const rows = Array.from({ length: 12 }, (_, index) => ({ title: `Row ${index}`, glyph: 'command' }));
      const shown = activeIndex => { const holder = document.createElement('div'); holder.innerHTML = listMarkup({ rows, activeIndex, rail: true }); return [...holder.querySelectorAll('[data-index]')].map(item => Number(item.dataset.index)); };
      return { RAIL_ROWS, first: shown(0), far: shown(10) };
    });
    const moving = await bar.evaluate(() => window.__moved);
    check('opening it moves it: the rail rises, once, and nothing else waits its turn (no icon, name or field set moving)', rose.filter(item => item.what.includes('bar-window-list')).length === 1 && rose.every(item => item.what.includes('bar-window-list') && !item.delay), rose);
    // Where it stands on the taskbar, halfway up and at rest: the same pixels (31 Dec: a dark line until it had risen).
    const foot = async () => {
      const tall = await bar.evaluate(() => innerHeight);
      const picture = await bar.screenshot({ clip: { x: 0, y: tall - 58, width: 130, height: 8 }, omitBackground: true });
      return app.evaluate(({ nativeImage }, data) => { const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64')); const { width, height } = image.getSize(), bits = image.toBitmap(); return Array.from({ length: height }, (_, y) => [30, width - 30].map(x => bits[(y * width + x) * 4 + 3])); }, picture.toString('base64'));
    };
    await bar.evaluate(() => { for (const move of document.getAnimations()) move.finish(); });
    const atRest = await foot();
    await bar.evaluate(async () => {
      const list = document.querySelector('.bar-window-list'), { railMotion } = await import('./launcher/rail-motion.js');
      railMotion({ root: document.querySelector('.bar-window'), list }).play(null, { opening: true });
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
      for (const move of list.getAnimations()) { move.pause(); move.currentTime = 100; }
    });
    const rising = await foot();
    await bar.evaluate(() => { for (const move of document.querySelector('.bar-window-list').getAnimations()) move.finish(); });
    check('…its foot covered as it rises as it is at rest', atRest.some(([, name]) => name > 0) && JSON.stringify(rising) === JSON.stringify(atRest), { atRest, rising });
    await bar.evaluate(() => { window.__moved = []; });
    await bar.keyboard.press('ArrowUp');
    await sleep(120);
    await bar.keyboard.press('ArrowDown');
    await sleep(350);
    const stepped = await bar.evaluate(() => window.__moved);
    check('…↑ glides the band and the name to the next, nothing else', inRow.rows.length < 2 || (stepped.some(item => item.pseudo === '::before') && stepped.some(item => item.what === 'command-bar-item-text') && !stepped.some(item => item.what.includes('bar-window-list'))), stepped);
    await bar.evaluate(() => { window.__moved = []; });
    const typedFrom = hypr.evals.length;
    // Each frame: how far the icons leaving are drawn above the rail's edge.
    await bar.evaluate(() => { window.__over = 0; const until = performance.now() + 700; const look = () => { const top = document.querySelector('.bar-window-list').getBoundingClientRect().top; for (const box of document.querySelectorAll('.bar-rail-leaving')) if (box.querySelector('.bar-rail-ghost')) window.__over = Math.max(window.__over, top - box.getBoundingClientRect().top); if (performance.now() < until) requestAnimationFrame(look); }; look(); });
    await bar.keyboard.type(inRow.rows[0].title.slice(0, 3), { delay: 15 });
    await sleep(60);
    const leaving = await bar.evaluate(() => document.querySelectorAll('.bar-rail-ghost').length);
    await sleep(500);
    const narrowed = await bar.evaluate(() => ({ moved: window.__moved, rows: document.querySelectorAll('.command-bar-item').length, ghosts: document.querySelectorAll('.bar-rail-ghost').length, height: Math.round(document.querySelector('.bar-window-list').getBoundingClientRect().height) }));
    check('typing: what no longer matches shrinks away, the rail follows, as tall as what\'s left, Hyprland not told for each key', leaving > 0 && narrowed.ghosts === 0 && narrowed.moved.some(item => item.what.includes('bar-window-list')) && narrowed.height === narrowed.rows * 54 + 1 && placesOf('0xa3', hypr.evals.slice(typedFrom)).length <= 1, { leaving, narrowed, places: placesOf('0xa3', hypr.evals.slice(typedFrom)).length });
    const over = await bar.evaluate(() => window.__over);
    check('…cut off by its edge as it comes down, never over the wallpaper', over <= 1.5, over);
    await bar.keyboard.type('zzqq', { delay: 15 });
    await sleep(500);
    const none = await bar.evaluate(() => ({ list: getComputedStyle(document.querySelector('.bar-window-list')).display, says: document.querySelector('.bar-window-list').textContent, ghosts: document.querySelectorAll('.bar-rail-ghost').length }));
    check('nothing matches: nothing shown, no line saying so', none.list === 'none' && none.says === '' && none.ghosts === 0, none);
    for (let i = 0; i < 4; i++) await bar.keyboard.press('Backspace');
    await sleep(500);
    check('…typed back: the rail again', await bar.evaluate(() => document.querySelectorAll('.command-bar-item').length) === narrowed.rows);
    await bar.keyboard.press('Escape');
    await sleep(350);
    check('…as many as fit, the chosen one always among them', windowed.first.length === windowed.RAIL_ROWS && windowed.first[0] === 0 && windowed.far.length === windowed.RAIL_ROWS && windowed.far.at(-1) === 10, windowed);
    const taskbarWindow = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
    const topPixel = async scheme => {
      await taskbarWindow.evaluate(value => { window.__scheme ??= document.documentElement.dataset.appScheme; document.documentElement.dataset.appScheme = value ?? window.__scheme; }, scheme);
      const picture = await taskbarWindow.screenshot({ clip: { x: 600, y: 0, width: 4, height: 8 }, omitBackground: true });
      return app.evaluate(({ nativeImage }, data) => { const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64')); const { width, height } = image.getSize(), bits = image.toBitmap(); return [0, height - 2].map(y => bits[(y * width + 1) * 4 + 3]); }, picture.toString('base64'));
    };
    const tops = { dark: await topPixel('dark'), light: await topPixel('light') };
    await topPixel(null);
    check('the taskbar\'s top pixel: bare on dark, its own glass on light', tops.dark[0] === 0 && tops.dark[1] > 0 && Math.abs(tops.light[0] - tops.light[1]) <= 2, tops);
    const underBar = () => taskbarWindow.evaluate(() => {
      const bar = document.querySelector('#sidebar-footer');
      return { joined: document.documentElement.dataset.barJoin !== undefined, from: getComputedStyle(bar).getPropertyValue('--join-to').trim(), brand: getComputedStyle(bar.querySelector('.sidebar-footer-brand')).visibility, glass: getComputedStyle(bar).backgroundColor };
    });
    const drawn = await underBar();
    check('…the taskbar whole under it, its top line open under the rail alone', drawn.joined && drawn.from === '54px' && drawn.brand === 'hidden', drawn);
    await bar.keyboard.type('files /tmp', { delay: 15 });
    await sleep(400);
    const listed = await bar.evaluate(() => ({ rail: document.querySelector('.bar-window').hasAttribute('data-rail'), width: Math.ceil(document.querySelector('.bar-window-list').getBoundingClientRect().width), says: getComputedStyle(document.querySelector('.command-bar-item .command-bar-item-text')).display !== 'none' }));
    const underList = await underBar();
    check('something to read: a list, the taskbar\'s line open under all of it', !listed.rail && listed.width >= 216 && listed.width <= 560 && listed.says && underList.from === `${listed.width}px`, { listed, underList });
    await bar.keyboard.press('Escape');
    await sleep(200);
    await toggle();
    check('…and closed, it\'s gone', await placed('0xa3', isHidden, '', hypr.evals.length - 2, 4000) && !(await isOpen()), await isOpen());
    const closedField = await bar.evaluate(() => getComputedStyle(document.querySelector('.bar-window-field')).backgroundColor);
    check('…its field still with no glass of its own, or the next opening flashes it over the taskbar (23 Dec)', closedField === 'rgba(0, 0, 0, 0)', closedField);
    const back = await underBar();
    check('…the taskbar as it was at once', !back.joined && back.brand === 'visible' && (back.from === '0px' || back.from === ''), back);
    setClient('0xa3', { at: [8, 9999], focusHistoryID: 4 }); setClient('0xb2', { focusHistoryID: 0 });
    send('activewindowv2>>b2');
    await sleep(300);

    current = 'the sound';
    // output: stand-ins for the main process's handlers (this run has no PipeWire, and never touches yours).
    await app.evaluate(({ ipcMain }) => {
      const outputs = [
        { sink: 'card.analog', port: 'lineout', label: 'Line Out', detail: 'Built-in Audio', current: true },
        { sink: 'card.analog', port: 'headphones', label: 'Headphones', detail: 'Built-in Audio', current: false },
        { sink: 'card.hdmi', port: null, label: 'HDMI', detail: 'Monitor', current: false },
      ];
      let volume = { percent: 30, muted: true };
      globalThis.__sound = [];
      const handle = (name, fn) => { ipcMain.removeHandler(name); ipcMain.handle(name, fn); };
      handle('tray:outputs', () => outputs.map(output => ({ ...output })));
      handle('tray:volume', () => ({ ...volume }));
      handle('tray:set-output', (_event, choice) => {
        globalThis.__sound.push({ output: choice });
        for (const output of outputs) output.current = output.sink === choice.sink && output.port === choice.port;
        return { outputs: outputs.map(output => ({ ...output })), volume: { ...volume } };
      });
      handle('tray:set-volume', (_event, percent) => { globalThis.__sound.push({ percent }); volume = { ...volume, percent }; return { ...volume }; });
      handle('tray:toggle-mute', () => { globalThis.__sound.push('mute'); volume = { ...volume, muted: !volume.muted }; return { ...volume }; });
    });
    await sleep(1000); // the flash above gone
    const sound = () => app.evaluate(() => globalThis.__sound);
    const backToTheApp = async () => {
      await placed('0xa3', isHidden, '', hypr.evals.length, 4000);
      setClient('0xa3', { at: [8, 9999], focusHistoryID: 4 }); setClient('0xb2', { focusHistoryID: 0 });
      send('activewindowv2>>b2');
      await sleep(300);
    };
    const flashed = () => bar.evaluate(() => { const element = document.querySelector('.bar-window-flash'); return element.hidden ? null : element.textContent; });

    await toggle();
    await sleep(400);
    await bar.keyboard.type('output', { delay: 15 });
    await sleep(300);
    await bar.keyboard.press('Enter');
    await sleep(400);
    state = await barState();
    await bar.screenshot({ path: path.join(out, 'bar-output.png') }).catch(() => {});
    check('output: Enter on its name lists the outputs, the one playing last, and changes nothing', state.value === 'output ' && /Headphones/.test(state.rows[0]) && /HDMI/.test(state.rows[1]) && /Line Out/.test(state.rows[2]) && (await sound()).length === 0, state);
    check('…on the strip, each by what it is', await bar.evaluate(() => document.querySelector('.bar-window').hasAttribute('data-rail') && new Set([...document.querySelectorAll('.command-bar-item svg')].map(svg => svg.innerHTML)).size >= 3));
    await bar.keyboard.press('Enter');
    await sleep(300);
    const swappedTo = await sound();
    check('…and Enter again swaps: plays through the next one, its port too', JSON.stringify(swappedTo) === JSON.stringify([{ output: { sink: 'card.analog', port: 'headphones' } }]), swappedTo);
    check('…said where the bar was', await flashed() === 'Playing through Headphones', await flashed());
    await backToTheApp();
    await sleep(1800); // the flash gone

    // Inside Power (`power lock`). The power commands are a stand-in here: nothing is locked, or shut down.
    const stood = await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('power:run'); globalThis.__power = []; ipcMain.handle('power:run', (_event, action) => { globalThis.__power.push(action); return { ok: true }; }); return true; });
    if (stood) {
      await toggle();
      await sleep(400);
      await bar.keyboard.type('power ', { delay: 15 });
      await sleep(300);
      state = await barState();
      check('`power ` lists what is inside it', /^Lock/.test(state.rows[0]) && /^Log out/.test(state.rows.at(-1)) && state.rows.length === 5, state);
      await bar.screenshot({ path: path.join(out, 'bar-power.png') }).catch(() => {});
      const strip = await bar.evaluate(() => ({ rail: document.querySelector('.bar-window').hasAttribute('data-rail'), width: document.querySelector('.bar-window-list').offsetWidth }));
      check('…on the strip still, each its own icon', strip.rail && strip.width === 54, strip);
      await bar.keyboard.type('lock', { delay: 15 });
      await sleep(300);
      await bar.keyboard.press('Enter');
      await sleep(300);
      const asked = await app.evaluate(() => globalThis.__power);
      check('…and `power lock` locks', asked.join() === 'lock', asked);
      await backToTheApp();
    }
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
