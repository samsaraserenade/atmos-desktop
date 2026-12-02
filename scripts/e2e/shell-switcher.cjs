// Alt+Tab and Task View as a window of the shell's (switcher.cjs,
// js/shell/switcher.js), in the Atmos session,
// on a Wayland display (headless sway will do), against a stand-in Hyprland
// in this run's own runtime folder, driven as hyprland.lua drives them: lines
// on Atmos's control channel (atmos-control). No compositor is started and no
// real Hyprland is reached.
//   - the window is made once and kept below the screen;
//   - Alt+Tab: shown in the middle without the keyboard; every workspace's
//     windows (another's marked) and the minimised ones, most recent first, Atmos as its
//     panels; the one before lit; Tab on, Shift+Tab back; Alt up chooses
//     (a window, a panel, a minimised one put back); Alt+Esc lets go;
//   - Task View (Super+Tab, the mouse button): every window, other
//     workspaces' marked, with the keyboard; a tile clicked comes to the
//     front; Esc, or the key again, lets go and gives the keyboard back;
//     Alt+Tab while it's open takes over;
//   - by the keyboard alone, through linux/hyprland.lua itself (run by Lua
//     with a stand-in for Hyprland's keys, hypr-keys.lua; its release binds
//     never run, as on Hyprland on 8 October): Alt+Tab, Tab, Alt up switches;
//     the arrows move and Enter switches; Esc lets go; Task View's arrows,
//     Enter and Esc; those keys the apps' again once it's gone; Alt+` in
//     Atmos's own window is the same Alt+Tab.
// Usage: node scripts/e2e/shell-switcher.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const readline = require('readline');
const { spawn } = require('child_process');
const { isolatedEnv, atmosWindow, installCommunityPanel, showCommunityPanel } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-switcher'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-switcher.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-shell-switcher-');
// A panel in Atmos's own window (every bundled one has a window of its own since step 6c).
installCommunityPanel(installRoot);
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
// The window is the size of what it draws: its places, read from the Lua Atmos sent.
const placesOf = (address, evals) => evals.filter(text => text.includes(`'${address}'`)).map(text => {
  const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
  return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], text } : null;
}).filter(Boolean);
const isCentred = place => Math.abs(place.x + place.width / 2 - SCREEN.width / 2) <= 1 && Math.abs(place.y + place.height / 2 - SCREEN.height / 2) <= 1;
const isHidden = place => place.y > SCREEN.height + 1000;

const hypr = { clients: [], evals: [], eventSockets: new Set() };
const client = (address, extra) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
  class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 9, ...extra,
});
const MONITORS = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else if (request === 'j/monitors') socket.end(MONITORS);
  else if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); keysHear(request.slice(6)); socket.end('ok'); }
  else socket.end('unknown request');
}));
const events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const send = line => { for (const socket of hypr.eventSockets) socket.write(`${line}\n`); };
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
/** What hyprland.lua's binds would say, on Atmos's control channel. */
const say = verb => fs.writeFileSync(path.join(runtime, 'atmos', 'control'), `${verb}\n`);

// linux/hyprland.lua's keys, run by Lua (hypr-keys.lua): keys pressed and
// released; what it says goes to Atmos's control channel, as atmos-control
// would; what Atmos tells Hyprland about Alt+Tab's keys goes back to it.
const XKB = { Alt_L: 64, Shift_L: 50, Super_L: 133, Tab: 23, Return: 36, Escape: 9, Left: 113, Right: 114, Up: 111, Down: 116 };
const keys = { proc: null, waiting: [], said: [], on: null };
function keysStart() {
  keys.proc = spawn('lua', [path.join(__dirname, 'hypr-keys.lua'), path.join(repo, 'linux', 'hyprland.lua')], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOME: os.tmpdir(), XDG_STATE_HOME: os.tmpdir() } });
  readline.createInterface({ input: keys.proc.stdout }).on('line', line => {
    const said = /^exec \/usr\/bin\/atmos-control (\S+)$/.exec(line);
    if (said) { keys.said.push(said[1]); say(said[1]); } else if (line === 'done') keys.waiting.shift()?.();
  });
}
const keysLine = text => new Promise(resolve => { keys.waiting.push(resolve); keys.proc.stdin.write(`${text}\n`); });
function keysHear(text) {
  if (!keys.proc) return;
  for (const match of text.matchAll(/if atmosSwitcher and atmosSwitcher\.keys then atmosSwitcher\.keys\((true|false), (true|false)\) end/g)) {
    keys.on = match[1] === 'true' ? (match[2] === 'true' ? 'hold' : 'view') : 'off';
    void keysLine(`eval ${match[0]}`);
  }
}
const keyDown = name => keysLine(`press ${XKB[name]} ${name}`);
const keyUp = name => keysLine(`release ${XKB[name]} ${name}`);
const tap = async name => { await keyDown(name); await keyUp(name); await sleep(120); };
const keysOn = async want => { for (let i = 0; i < 60 && keys.on !== want; i++) await sleep(50); return keys.on === want; };

(async () => {
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid, size: [3072, 1728], focusHistoryID: 1 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid, at: [0, 1674], size: [3072, 54], pinned: true, focusHistoryID: 5 }),
      client('0xa4', { title: 'Atmos Switcher', class: 'atmos', pid, at: [0, 9999], size: [1600, 900], pinned: true, focusHistoryID: 6 }),
      client('0xb2', { title: 'Steam', class: 'steam', pid: 777, focusHistoryID: 0 }),
      client('0xc3', { title: 'Terminal', class: 'foot', pid: 778, focusHistoryID: 2 }),
      client('0xd4', { title: 'Viewer', class: 'imv', pid: 779, workspace: { id: 2, name: '2' }, focusHistoryID: 3 }),
      client('0xe5', { title: 'Notes', class: 'notes', pid: 780, workspace: { id: -98, name: 'special:atmos-minimised' }, focusHistoryID: 4 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await showCommunityPanel(page);
    send('activewindowv2>>b2');

    current = 'the window';
    let view = null;
    for (let i = 0; i < 100 && !view; i++) { view = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=switcher')); if (!view) await sleep(100); }
    await view?.waitForSelector('.switcher-window', { state: 'attached', timeout: 15000 });
    check('Alt+Tab\'s window is made once, as Atmos starts', !!view);
    check('…and kept below the screen', await placed('0xa4', isHidden), hypr.evals);
    // The desktop's panels, as the taskbar has them.
    let panels = [];
    for (let i = 0; i < 50 && !panels.length; i++) { panels = await page.evaluate(() => [...document.querySelectorAll('#media-fullscreen [data-panel-plugin]')].map(element => element.dataset.panelPlugin)); await sleep(200); }
    await sleep(1500);

    const drawn = () => view.evaluate(() => ({
      mode: document.documentElement.dataset.switcher || null,
      labels: [...document.querySelectorAll('.switcher-entry')].map(element => element.querySelector('.switcher-entry-label').textContent),
      where: [...document.querySelectorAll('.switcher-entry')].map(element => element.querySelector('.switcher-entry-where')?.textContent || ''),
      lit: [...document.querySelectorAll('.switcher-entry')].findIndex(element => element.classList.contains('active')),
    }));
    const waitDrawn = async predicate => { let state; for (let i = 0; i < 40; i++) { state = await drawn(); if (predicate(state)) return state; await sleep(100); } return state; };

    current = 'Alt+Tab';
    let mark = hypr.evals.length;
    say('switcher-next');
    let state = await waitDrawn(value => value.mode === 'hold' && value.labels.length > 0);
    const panelCount = state.labels.length - 4;
    check('Alt+Tab: shown in the middle, the keyboard left where it is; its keys on, held', await placed('0xa4', isCentred, `${lua.raiseWindow('0xa4')}; ${lua.switcherKeys(true, { holding: true })}`, mark)
      && !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa4'))), hypr.evals.slice(mark));
    // Every workspace's (8 October 2026: games on a workspace of their own, and Alt+Tab from one must reach the rest), another's marked.
    check('…every window and the minimised ones, most recent first, Atmos as its panels, another workspace\'s marked',
      state.labels[0] === 'Steam' && state.labels.at(-3) === 'Terminal' && state.labels.at(-2) === 'Viewer' && state.where.at(-2) === 'Workspace 2' && state.labels.at(-1) === 'Notes' && panelCount >= 1, state);
    check('…the one before lit', state.lit === 1, state);
    const row = await view.evaluate(() => { const box = document.querySelector('.switcher-window').getBoundingClientRect(); return { width: Math.ceil(box.width), height: Math.ceil(box.height) }; });
    check('…the window exactly its row, in the middle (nothing empty to blur)', await placed('0xa4', place => isCentred(place) && Math.abs(place.width - row.width) <= 1 && Math.abs(place.height - row.height) <= 1, '', mark),
      { row, places: placesOf('0xa4', hypr.evals.slice(mark)).map(({ text, ...place }) => place) });
    await view.screenshot({ path: path.join(out, 'alt-tab.png') }).catch(() => {});
    say('switcher-next'); state = await waitDrawn(value => value.lit === 2);
    say('switcher-previous'); state = await waitDrawn(value => value.lit === 1);
    check('Tab on, Shift+Tab back', state.lit === 1, state);
    // To Terminal, and Alt up.
    while ((await drawn()).labels[(await drawn()).lit] !== 'Terminal') { say('switcher-next'); await sleep(150); }
    mark = hypr.evals.length;
    say('switcher-commit');
    check('Alt up: the window chosen comes to the front with the keyboard; Alt+Tab goes', await told(`${lua.focusWindow('0xc3')}; ${lua.raiseWindow('0xc3')}`, mark) && await placed('0xa4', isHidden, '', mark), hypr.evals.slice(mark));
    check('…its window never had the keyboard', !hypr.evals.some(text => text.includes(lua.focusWindow('0xa4'))));

    current = 'Alt+Tab to a panel';
    say('switcher-next');
    state = await waitDrawn(value => value.mode === 'hold' && value.labels.length > 0);
    const panelLabel = state.labels[1];
    mark = hypr.evals.length;
    say('switcher-commit');
    const desktopUp = await told(lua.focusWindow('0xa1'), mark);
    await sleep(500);
    const showing = await page.evaluate(async () => {
      const registry = await import('atmos-core/core/panel-registry.js');
      const id = registry.getActivePanelPluginId();
      return registry.listPanelPlugins().find(panel => panel.id === id)?.label || id;
    });
    check('a panel chosen: Atmos\'s window to the front, that panel shown', desktopUp && panelCount >= 1 && showing === panelLabel, { panelLabel, showing, evals: hypr.evals.slice(mark) });

    current = 'a minimised one';
    say('switcher-next');
    await waitDrawn(value => value.mode === 'hold');
    while ((await drawn()).labels[(await drawn()).lit] !== 'Notes') { say('switcher-next'); await sleep(150); }
    mark = hypr.evals.length;
    say('switcher-commit');
    check('a minimised one chosen: put back with the keyboard', await told(`${lua.toWorkspace('0xe5', 1, { follow: true })}; ${lua.focusWindow('0xe5')}`, mark), hypr.evals.slice(mark));

    current = 'Alt+Esc';
    say('switcher-next');
    await waitDrawn(value => value.mode === 'hold');
    mark = hypr.evals.length;
    say('switcher-cancel');
    await sleep(500);
    say('switcher-commit'); // Alt comes up after, said too (a second word for one let go just now)
    await sleep(500);
    const letGo = hypr.evals.slice(mark);
    check('Esc lets go: away, nothing chosen (Alt up after it neither); its keys off', placesOf('0xa4', letGo).some(isHidden) && !letGo.some(text => /hl\.dsp\.focus/.test(text))
      && letGo.some(text => text.includes(lua.switcherKeys(false))), letGo);

    current = 'a middle click';
    say('switcher-next');
    state = await waitDrawn(value => value.mode === 'hold' && value.labels.includes('Viewer'));
    const litBefore = state.labels[state.lit];
    mark = hypr.evals.length;
    await view.evaluate(index => document.querySelectorAll('.switcher-entry')[index].dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })), state.labels.indexOf('Viewer'));
    const closeAsked = await told(lua.closeWindow('0xd4'), mark);
    state = await waitDrawn(value => !value.labels.includes('Viewer'));
    check('a tile middle-clicked: its window asked to close (as the taskbar\'s middle click); its tile gone, the rest still open, the same one lit',
      closeAsked && state.mode === 'hold' && !state.labels.includes('Viewer') && state.labels[state.lit] === litBefore
      && !hypr.evals.slice(mark).some(text => /hl\.dsp\.focus/.test(text)), { state, litBefore, evals: hypr.evals.slice(mark) });
    say('switcher-cancel');
    await waitDrawn(value => value.mode === null);
    await sleep(300);

    current = 'Task View';
    send('activewindowv2>>b2');
    await sleep(300);
    mark = hypr.evals.length;
    say('taskview');
    state = await waitDrawn(value => value.mode === 'view');
    check('Task View: shown with the keyboard', await placed('0xa4', isCentred, lua.focusWindow('0xa4'), mark), hypr.evals.slice(mark));
    check('…and Esc, Enter and the arrows are Task View\'s wherever the keyboard is (hyprland.lua\'s binds, on while it\'s open)', await told(lua.switcherKeys(true), mark), hypr.evals.slice(mark));
    check('…every window, another workspace\'s marked', state.labels.includes('Viewer') && state.where[state.labels.indexOf('Viewer')] === 'Workspace 2' && state.labels.includes('Steam'), state);
    await view.screenshot({ path: path.join(out, 'task-view.png') }).catch(() => {});
    mark = hypr.evals.length;
    await view.keyboard.press('Escape');
    check('…Esc lets go, the keyboard back to the window that had it', await placed('0xa4', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    await sleep(300);

    say('taskview');
    state = await waitDrawn(value => value.mode === 'view');
    mark = hypr.evals.length;
    await view.evaluate(index => document.querySelectorAll('.switcher-entry')[index].click(), state.labels.indexOf('Viewer'));
    const chose = await told(`${lua.focusWindow('0xd4')}; ${lua.raiseWindow('0xd4')}`, mark);
    await sleep(300);
    check('…a tile clicked: that window to the front, Task View gone, the keyboard not given back', chose && placesOf('0xa4', hypr.evals.slice(mark)).some(place => isHidden(place) && !place.text.includes(lua.focusWindow('0xb2'))), hypr.evals.slice(mark));

    send('activewindowv2>>b2');
    await sleep(300);
    say('taskview');
    await waitDrawn(value => value.mode === 'view');
    await sleep(500); // pressed again, not the same press said twice
    mark = hypr.evals.length;
    say('taskview');
    check('…the key again lets go, the keyboard back', await placed('0xa4', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    await sleep(300);

    current = 'Task View: Esc wherever the keyboard is, said twice at once';
    send('activewindowv2>>b2');
    await sleep(300);
    say('taskview');
    await waitDrawn(value => value.mode === 'view');
    mark = hypr.evals.length;
    say('taskview-close');
    check('Esc wherever the keyboard is (taskview-close): Task View goes, the keyboard back, Esc yours again',
      await placed('0xa4', isHidden, lua.focusWindow('0xb2'), mark) && await told(lua.switcherKeys(false), mark), hypr.evals.slice(mark));
    await sleep(300);
    say('taskview');
    say('taskview'); // a mouse button's press and release, at once
    await sleep(600);
    const once = await drawn();
    check('said twice at once (a button\'s press and release): opened, not opened and closed', once.mode === 'view', once);
    mark = hypr.evals.length;
    say('taskview');
    check('…and the key again later closes it', await placed('0xa4', isHidden, '', mark), hypr.evals.slice(mark));
    await sleep(300);

    say('taskview');
    await waitDrawn(value => value.mode === 'view');
    say('switcher-next');
    state = await waitDrawn(value => value.mode === 'hold');
    check('Alt+Tab while Task View is open takes over', state.mode === 'hold', state);
    say('switcher-cancel');
    await sleep(500);

    current = 'by the keyboard alone: Alt+Tab, Tab, Alt up';
    keysStart();
    const lit = async () => { const now = await drawn(); return now.labels[now.lit]; };
    send('activewindowv2>>b2');
    await sleep(300);
    await keyDown('Alt_L');
    await tap('Tab');
    state = await waitDrawn(value => value.mode === 'hold');
    for (let i = 0; i < 12 && (await lit()) !== 'Terminal'; i++) await tap('Tab');
    const onTerminal = (await lit()) === 'Terminal';
    mark = hypr.evals.length;
    await keyUp('Alt_L');
    check('by the keyboard alone (hyprland.lua, its release binds shadowed as on Hyprland): Alt+Tab, Tab to a window, Alt up: it comes to the front, Alt+Tab goes',
      onTerminal && await told(`${lua.focusWindow('0xc3')}; ${lua.raiseWindow('0xc3')}`, mark) && await placed('0xa4', isHidden, lua.switcherKeys(false), mark), { onTerminal, said: keys.said, evals: hypr.evals.slice(mark) });
    await sleep(500);

    current = 'by the keyboard alone: the arrows and Enter';
    await keyDown('Alt_L');
    await tap('Tab');
    await waitDrawn(value => value.mode === 'hold');
    const heldOn = await keysOn('hold');
    for (let i = 0; i < 12 && (await lit()) !== 'Terminal'; i++) await tap('Right');
    const arrowed = (await lit()) === 'Terminal';
    await tap('Left'); const back = await lit(); await tap('Right');
    mark = hypr.evals.length;
    await tap('Return');
    const entered = await told(`${lua.focusWindow('0xc3')}; ${lua.raiseWindow('0xc3')}`, mark) && await placed('0xa4', isHidden, '', mark);
    const afterEnter = hypr.evals.length;
    await keyUp('Alt_L');
    await sleep(600);
    check('…the arrows move (Alt held), Enter switches; Alt up after it chooses nothing more',
      heldOn && arrowed && back !== 'Terminal' && entered && !hypr.evals.slice(afterEnter).some(text => /hl\.dsp\.focus/.test(text)), { heldOn, arrowed, back, said: keys.said, evals: hypr.evals.slice(mark) });

    current = 'by the keyboard alone: Esc';
    send('activewindowv2>>b2');
    await sleep(300);
    await keyDown('Alt_L');
    await tap('Tab');
    await waitDrawn(value => value.mode === 'hold');
    await keysOn('hold');
    mark = hypr.evals.length;
    await tap('Escape');
    await keyUp('Alt_L');
    await sleep(600);
    const escaped = hypr.evals.slice(mark);
    check('…Esc lets go: away, nothing chosen, Alt up after it neither', placesOf('0xa4', escaped).some(isHidden) && !escaped.some(text => /hl\.dsp\.focus/.test(text)), escaped);

    current = 'by the keyboard alone: Task View';
    send('activewindowv2>>b2');
    await sleep(300);
    await keyDown('Super_L');
    await tap('Tab');
    await keyUp('Super_L');
    state = await waitDrawn(value => value.mode === 'view');
    const viewOn = await keysOn('view');
    for (let i = 0; i < 12 && (await lit()) !== 'Viewer'; i++) await tap('Right');
    const onViewer = (await lit()) === 'Viewer';
    mark = hypr.evals.length;
    await tap('Return');
    check('Task View by the keyboard alone: Super+Tab, the arrows to a tile, Enter: that window to the front',
      viewOn && onViewer && await told(`${lua.focusWindow('0xd4')}; ${lua.raiseWindow('0xd4')}`, mark) && await placed('0xa4', isHidden, '', mark), { viewOn, onViewer, said: keys.said, evals: hypr.evals.slice(mark) });
    await sleep(500);
    send('activewindowv2>>b2');
    await sleep(300);
    await keyDown('Super_L'); await tap('Tab'); await keyUp('Super_L');
    await waitDrawn(value => value.mode === 'view');
    await keysOn('view');
    await sleep(500);
    mark = hypr.evals.length;
    await tap('Escape');
    check('…and Esc lets go, the keyboard back', await placed('0xa4', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    await sleep(500);

    current = 'by the keyboard alone: the keys the apps\' again';
    const before = keys.said.length;
    for (const name of ['Return', 'Escape', 'Right', 'Left']) await tap(name);
    await keyDown('Alt_L'); await keyUp('Alt_L');
    check('…closed: Esc, Enter, the arrows and Alt are the apps\' again (hyprland.lua says nothing)', keys.on === 'off' && keys.said.length === before, keys.said.slice(before));

    current = 'Alt+` in Atmos\'s window';
    await sleep(300);
    await page.keyboard.down('Alt');
    await page.keyboard.press('Backquote');
    state = await waitDrawn(value => value.mode === 'hold');
    const firstLit = state.lit;
    await page.keyboard.press('Backquote');
    state = await waitDrawn(value => value.lit !== firstLit);
    const target = state.labels[state.lit];
    const heldFromPage = await keysOn('hold');
    mark = hypr.evals.length;
    await page.keyboard.up('Alt');
    const expected = target === 'Terminal' ? lua.focusWindow('0xc3') : target === 'Notes' ? lua.focusWindow('0xe5') : target === 'Steam' ? lua.focusWindow('0xb2') : lua.focusWindow('0xa1');
    check('Alt+` in Atmos\'s own window is the shell\'s Alt+Tab (with its panels): held, ` moves on, Alt up there switches',
      state.mode === 'hold' && heldFromPage && await told(expected, mark) && await placed('0xa4', isHidden, '', mark), { firstLit, state, target, evals: hypr.evals.slice(mark) });
    const oldOpen = await page.evaluate(() => document.querySelector('#task-view')?.classList.contains('open') === true);
    check('…and Atmos\'s old in-window switcher stays shut', !oldOpen);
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
    if (keys.proc && keys.proc.exitCode === null) keys.proc.kill();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
