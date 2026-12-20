// The shell's taskbar as a window of its own (shell-host.cjs, js/shell/
// taskbar.js), in the Atmos session, on a
// Wayland display (headless sway will do), against a stand-in for Hyprland in
// this run's own runtime folder: it answers `clients`, `monitors` (one screen,
// 3840×2160 at 1.25) and `eval` (recorded, "ok"), and sends the events the
// run writes. No compositor is started and no real Hyprland is reached.
//   - the taskbar opens as a window of its own (role shell), the desktop
//     page has no taskbar of its own;
//   - Hyprland is told: the desktop window over the whole screen (its
//     wallpaper under the taskbar's glass), the taskbar pinned, along the
//     bottom (3072×54 points); once it is, nothing more is asked;
//   - the desktop's panels are on it, and a click on one shows it (the
//     desktop window brought to the front);
//   - the desktop window never makes itself fullscreen, and keeps no footer;
//   - other apps are on it, in the order they opened, with their icon
//     (StartupWMClass), a title meant to break out shown as text;
//   - a click, as on Windows: focus; minimise when focused; put back;
//   - a middle click closes an app's windows (never Atmos's own);
//   - an app's two windows: one entry, a click lists them, one chosen there
//     brought to the front;
//   - a fullscreen window has the keyboard: the taskbar goes off the screen,
//     and comes back;
//   - auto-hide: its bottom edge only, the whole of it with the pointer on
//     it;
//   - an app's windows open in a flyout of its own, exactly
//     their size, above their button, the taskbar staying 54 tall;
//   - dragged bigger and aside, it's put back at once;
//   - the theme follows the desktop's;
//   - the shell's window may not do what only the desktop may, nor speak as it;
//   - Settings' switch saves "shell-windows 0" (for the next start);
//   - your order and pinned apps (taskbar-apps.cjs), as on Windows: an
//     app's icon dragged past another's middle goes there (the other
//     sliding aside), no click made, the order kept in taskbar.json; Pin to
//     taskbar from its menu (a program by its desktop file, found by Atmos:
//     the taskbar names none, and one with no desktop file isn't pinned);
//     closed, its entry stays in its place without the running mark, and a
//     click starts it by its desktop file; after a restart, pinned and in
//     its place; Unpin from taskbar, and gone.
// Usage: node scripts/e2e/shell-taskbar.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, installCommunityPanel, showCommunityPanel } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-taskbar'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-taskbar.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-shell-taskbar-');
// An extension waiting for approval: what Settings has to say, on the Atmos button.
const dotProbe = path.join(installRoot, 'plugins', 'dot-probe');
fs.mkdirSync(dotProbe, { recursive: true });
fs.writeFileSync(path.join(dotProbe, 'extension.json'), JSON.stringify({ apiVersion: 4, version: '1.0.0', publisher: 'someone', displayName: 'Dot Probe', contributes: { panel: { label: 'Dot Probe' } } }));
fs.writeFileSync(path.join(dotProbe, 'panel.js'), "document.body.textContent = 'Dot Probe';\n");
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
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 360000).unref();

// A native app with an icon: its .desktop file says its windows' class (StartupWMClass).
const apps = path.join(home, '.local', 'share', 'applications');
fs.mkdirSync(apps, { recursive: true });
fs.writeFileSync(path.join(apps, 'org.e2e.Viewer.desktop'), ['[Desktop Entry]', 'Type=Application', 'Name=E2E Viewer', 'Icon=e2e-viewer', 'Exec=/bin/true', 'StartupWMClass=e2eviewer'].join('\n'));
const icons = path.join(home, '.local', 'share', 'icons', 'hicolor', '48x48', 'apps');
fs.mkdirSync(icons, { recursive: true });
fs.writeFileSync(path.join(icons, 'e2e-viewer.png'), Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex'));

// The stand-in Hyprland.
const HOSTILE = '<img src=x onerror="window.__pwned=1">';
const hypr = { clients: [], evals: [], requests: [], eventSockets: new Set() };
const client = (address, extra) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
  class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 5, ...extra,
});
const MONITORS = JSON.stringify([{ name: 'DP-1', description: 'E2E', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  hypr.requests.push(request);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else if (request === 'j/monitors') socket.end(MONITORS);
  else if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); socket.end('ok'); }
  else socket.end('unknown request');
}));
const events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const send = line => { for (const socket of hypr.eventSockets) socket.write(`${line}\n`); };
const setClient = (address, patch) => { hypr.clients = hypr.clients.map(item => (item.address === address ? { ...item, ...patch } : item)); };
/** Whether Hyprland was told `text` since eval number `from`, within `timeout`. */
const told = async (text, from = 0, timeout = 4000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (hypr.evals.slice(from).some(lua => lua === text || lua.includes(text))) return true; await sleep(50); }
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
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const atmosLog = fs.createWriteStream(path.join(out, 'atmos.log'));
    app.process().stdout.on('data', data => atmosLog.write(data));
    app.process().stderr.on('data', data => atmosLog.write(data));
    const atmosPid = await app.evaluate(() => process.pid);
    // As Atmos's compositor would list them as they map: floating (every window does), the taskbar not yet pinned or placed.
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid: atmosPid, floating: true, focusHistoryID: 0 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid: atmosPid, floating: true, size: [1200, 54], focusHistoryID: 1 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await showCommunityPanel(page);
    send('openwindow>>a2,1,atmos,Atmos Taskbar');

    current = 'the taskbar window';
    let shell = null;
    for (let i = 0; i < 100 && !shell; i++) { shell = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar')); if (!shell) await sleep(100); }
    await shell?.waitForSelector('#sidebar-footer.is-taskbar .taskbar-clock', { timeout: 15000 });
    const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.getTitle()));
    const desktop = await page.evaluate(() => ({ shell: document.documentElement.dataset.shell !== undefined, ownTaskbar: !!document.querySelector('#sidebar-footer.is-taskbar'), height: getComputedStyle(document.documentElement).getPropertyValue('--taskbar-height').trim() }));
    check('the taskbar opens as a window of its own, titled for hyprland.lua\'s rules', !!shell && titles.includes('Atmos Taskbar'), titles);
    check('…and the desktop page has no taskbar of its own; its panels stop above the taskbar window', desktop.shell && !desktop.ownTaskbar && desktop.height === '54px', desktop);
    const footer = await page.evaluate(() => { const element = document.getElementById('sidebar-footer'); return element ? getComputedStyle(element).display : 'none'; });
    check('…nor a footer (ATMOS: the taskbar has it)', footer === 'none', footer);
    // Never fullscreen of itself (it would hide the taskbar, as a game does): it covers the screen as a window.
    const desktopFullscreen = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'ATMOS')?.isFullScreen());
    check('the desktop window doesn\'t make itself fullscreen', desktopFullscreen === false, desktopFullscreen);
    const tray = await shell?.evaluate(() => [...document.querySelectorAll('.taskbar-tray > [data-tray]')].map(element => element.dataset.tray));
    check('…with ATMOS, and the tray in its order: the recorder\'s slot, the clock, no Settings of its own', JSON.stringify(tray) === JSON.stringify(['record', 'clock']), tray);
    let dot = null;
    for (let i = 0; i < 80 && !dot; i++) {
      dot = await shell?.evaluate(() => (document.querySelector('.sidebar-footer-brand').classList.contains('has-attention') ? document.querySelector('.sidebar-footer-name').title : null));
      if (!dot) await sleep(150);
    }
    check('what Settings has to say is a dot on the Atmos button, said on hover (an extension waiting for approval)', /Dot Probe needs your approval/.test(dot || ''), dot);
    await shell?.screenshot({ path: path.join(out, 'taskbar-dot.png') }).catch(() => {});

    current = 'Hyprland told where';
    const place = { x: 0, y: 1728 - 54, width: 3072, height: 54 };
    const asked = {
      desktopWhole: await told(lua.placeWindow('0xa1', { x: 0, y: 0, width: 3072, height: 1728 })),
      taskbarPinned: await told(lua.pinWindow('0xa2')),
      taskbarPlaced: await told(lua.placeWindow('0xa2', place)),
    };
    check('Hyprland told: the desktop window over the whole screen (the wallpaper under the taskbar); the taskbar pinned, along the bottom (3072×54)', Object.values(asked).every(Boolean), { asked, evals: hypr.evals });
    // Hyprland did as told.
    setClient('0xa1', { floating: true, at: [0, 0], size: [3072, 1728] });
    setClient('0xa2', { floating: true, pinned: true, at: [0, 1674], size: [3072, 54] });
    send('changefloatingmode>>a2,1');
    await sleep(1500);
    const settled = hypr.evals.length;
    send('movewindowv2>>a2,1,1');
    await sleep(1500);
    check('…and once it is so, nothing more is asked', hypr.evals.length === settled, hypr.evals.slice(settled));
    // Left maximised by an older Atmos (which had Hyprland maximise it): not any more.
    const unmaximised = hypr.evals.length;
    setClient('0xa1', { fullscreen: 1 });
    send('fullscreen>>0');
    check('a desktop window an older Atmos left maximised is put back over the whole screen', await told(lua.fullscreen('0xa1', 'maximized', 'unset'), unmaximised), hypr.evals.slice(unmaximised));
    setClient('0xa1', { fullscreen: 0 });
    send('fullscreen>>0');
    await sleep(1200);
    check('Hyprland is sent only Lua built by hypr.cjs (by address, no titles)', hypr.evals.every(text => !/Atmos Taskbar|ATMOS/.test(text)), hypr.evals);

    current = 'panels';
    const panelEntries = () => shell.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="panel"]')].map(entry => ({ id: entry.dataset.id, label: entry.title, active: entry.classList.contains('active') })));
    let panels = [];
    for (let i = 0; i < 50 && !panels.length; i++) { panels = await panelEntries(); if (!panels.length) await sleep(200); }
    check('the desktop\'s open panels are on the taskbar window', panels.length >= 1 && panels.every(panel => panel.id && panel.label), panels);
    const from = hypr.evals.length;
    await shell.evaluate(id => document.querySelector(`.taskbar-entry[data-kind="panel"][data-id="${CSS.escape(id)}"]`).click(), panels[0].id);
    check('a click on a panel brings the desktop window to the front', await told(lua.focusWindow('0xa1'), from) && await told(lua.raiseWindow('0xa1'), from), hypr.evals.slice(from));

    current = 'native windows';
    hypr.clients = [...hypr.clients,
      client('0xb2', { title: 'Viewer', class: 'e2eviewer', pid: 777, focusHistoryID: 2 }),
      client('0xc3', { title: HOSTILE, class: 'foot', pid: 778, focusHistoryID: 3 }),
    ];
    send('openwindow>>b2,1,e2eviewer,Viewer');
    send('openwindow>>c3,1,foot,x');
    const windowEntries = () => shell.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => ({
      id: entry.dataset.id, title: entry.title, active: entry.classList.contains('active'), minimised: entry.classList.contains('is-minimised'), icon: entry.querySelector('img')?.getAttribute('src') || null,
    })));
    let natives = [];
    for (let i = 0; i < 50 && natives.length < 2; i++) { natives = await windowEntries(); if (natives.length < 2) await sleep(100); }
    check('other apps are on it, after the panels, in the order they opened', natives.map(entry => entry.id).join(' ') === 'class:e2eviewer class:foot', natives);
    check('…each with its app\'s icon (StartupWMClass), a stand-in without one', /^data:image\/png;base64,/.test(natives[0]?.icon || '') && natives[1]?.icon === null, natives);
    const hostile = await shell.evaluate(() => ({ pwned: window.__pwned === 1, imgs: document.querySelectorAll('.taskbar-entry img:not([src^="data:"])').length }));
    check('…a title meant to break out shown as text', natives[1]?.title === HOSTILE && !hostile.pwned && hostile.imgs === 0, { natives, hostile });

    current = 'clicks';
    const click = key => shell.evaluate(id => document.querySelector(`.taskbar-entry[data-id="${id}"]`).click(), key);
    let mark = hypr.evals.length;
    await click('class:e2eviewer');
    check('a click on a window: focused and brought to the front', await told(`${lua.focusWindow('0xb2')}; ${lua.raiseWindow('0xb2')}`, mark), hypr.evals.slice(mark));
    setClient('0xb2', { focusHistoryID: 0 }); setClient('0xa1', { focusHistoryID: 2 });
    send('activewindowv2>>b2');
    await shell.waitForFunction(() => document.querySelector('.taskbar-entry[data-id="0xb2"]')?.classList.contains('active'), null, { timeout: 4000 }).catch(() => {});
    check('…lit, as the window with the keyboard', (await windowEntries())[0]?.active === true, await windowEntries());
    mark = hypr.evals.length;
    await click('class:e2eviewer');
    check('a click on the focused one minimises it', await told(lua.toWorkspace('0xb2', 'minimised'), mark), hypr.evals.slice(mark));
    setClient('0xb2', { workspace: { id: -98, name: 'special:atmos-minimised' }, focusHistoryID: 4 });
    send('activewindowv2>>a1');
    send('movewindowv2>>b2,-98,special:atmos-minimised');
    await shell.waitForFunction(() => document.querySelector('.taskbar-entry[data-id="0xb2"]')?.classList.contains('is-minimised'), null, { timeout: 4000 }).catch(() => {});
    check('…shown dim while minimised', (await windowEntries())[0]?.minimised === true, await windowEntries());
    mark = hypr.evals.length;
    await click('class:e2eviewer');
    check('a click on a minimised one puts it back where it was, with the keyboard',
      await told(`${lua.toWorkspace('0xb2', 1, { follow: true })}; ${lua.focusWindow('0xb2')}; ${lua.raiseWindow('0xb2')}`, mark), hypr.evals.slice(mark));
    setClient('0xb2', { workspace: { id: 1, name: '1' }, focusHistoryID: 0 }); setClient('0xa1', { focusHistoryID: 2 });
    send('activewindowv2>>b2');

    current = 'an app with two windows';
    // The flyouts' window, where Atmos keeps it until one is asked for.
    hypr.clients = [...hypr.clients, client('0xa5', { title: 'Atmos Flyout', class: 'atmos', pid: atmosPid, at: [8, 1728 + 4000], size: [240, 120], pinned: true, focusHistoryID: 8 })];
    send('openwindow>>a5,1,atmos,Atmos Flyout');
    let flyout = null;
    for (let i = 0; i < 100 && !flyout; i++) { flyout = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=flyout')); if (!flyout) await sleep(100); }
    const flyoutPlaces = from => hypr.evals.slice(from).filter(text => text.includes("'0xa5'")).map(text => {
      const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
      return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], text } : null;
    }).filter(Boolean);
    const flyoutShown = place => place.y + place.height === 1728 - 54 - 8 && place.y > 0;
    const until = async (predicate, timeout = 4000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await predicate()) return true; await sleep(50); } return false; };
    hypr.clients = [...hypr.clients,
      client('0xd4', { title: 'Steam', class: 'steam', pid: 779, workspace: { id: 2, name: '2' }, focusHistoryID: 5 }),
      client('0xd5', { title: 'Friends List', class: 'steam', pid: 779, workspace: { id: 2, name: '2' }, focusHistoryID: 6 }),
    ];
    send('openwindow>>d4,2,steam,Steam');
    send('openwindow>>d5,2,steam,Friends List');
    let apps = [];
    for (let i = 0; i < 50 && apps.length < 3; i++) { apps = await windowEntries(); if (apps.length < 3) await sleep(100); }
    const steamEntry = apps.find(entry => entry.id === 'class:steam');
    check('an app\'s two windows: one entry, as on Windows', apps.length === 3 && apps.filter(entry => entry.id === 'class:steam').length === 1 && / · 2 windows$/.test(steamEntry?.title || ''), apps);
    mark = hypr.evals.length;
    await click('class:steam');
    await flyout?.waitForSelector('.taskbar-window-list .taskbar-window-item', { timeout: 4000 }).catch(() => {});
    const list = await flyout.evaluate(() => [...document.querySelectorAll('.taskbar-window-list .taskbar-window-item')].map(item => ({ address: item.dataset.address, title: item.textContent.trim() })));
    const listBox = await flyout.evaluate(() => { const box = document.querySelector('.flyout-window').getBoundingClientRect(); return { width: Math.ceil(box.width), height: Math.ceil(box.height) }; });
    const entryLeft = await shell.evaluate(() => Math.round(document.querySelector('.taskbar-entry[data-id="class:steam"]').getBoundingClientRect().left));
    await flyout.screenshot({ path: path.join(out, 'window-list.png') }).catch(() => {});
    check('…a click lists its windows in a flyout of its own, with the keyboard', list.map(item => `${item.address}:${item.title}`).join(' ') === '0xd4:Steam 0xd5:Friends List'
      && await until(() => flyoutPlaces(mark).some(place => flyoutShown(place) && place.text.includes(lua.focusWindow('0xa5')))), { list, places: flyoutPlaces(mark).map(({ text, ...place }) => place) });
    check('…the flyout exactly the list, above the entry (nothing empty to blur); the taskbar still 54 tall',
      await until(() => flyoutPlaces(mark).some(place => flyoutShown(place) && place.x === entryLeft && Math.abs(place.width - listBox.width) <= 1 && Math.abs(place.height - listBox.height) <= 1))
      && !hypr.evals.slice(mark).some(text => text.includes("'0xa2'") && /resize\(\{ x = 3072, y = (?!54 )/.test(text)), { listBox, entryLeft, places: flyoutPlaces(mark).map(({ text, ...place }) => place) });
    mark = hypr.evals.length;
    await flyout.evaluate(() => document.querySelector('.taskbar-window-item[data-address="0xd5"]').click());
    check('…and one chosen there is brought to the front, the flyout gone', await told(`${lua.focusWindow('0xd5')}; ${lua.raiseWindow('0xd5')}`, mark) && await until(() => flyoutPlaces(mark).some(place => place.y > 1728 + 1000)), hypr.evals.slice(mark));
    current = 'a middle click';
    mark = hypr.evals.length;
    await shell.evaluate(() => document.querySelector('.taskbar-entry[data-id="class:steam"]').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })));
    const closed = await told(lua.closeWindow('0xd4'), mark) && await told(lua.closeWindow('0xd5'), mark);
    const desktopSpared = !hypr.evals.slice(mark).some(text => text.includes(lua.closeWindow('0xa1')) || text.includes(lua.closeWindow('0xa2')));
    const notClosed = await shell.evaluate(() => Promise.all(['0xa1', '0xa2', '0xdead'].map(address => window.atmosCore.windows.close(address))));
    check('a middle click on an app\'s entry asks each of its windows to close (as its own close button does); the desktop\'s and the shell\'s windows are never closed so',
      closed && desktopSpared && notClosed.every(value => value === false), { evals: hypr.evals.slice(mark), notClosed });
    hypr.clients = hypr.clients.filter(item => !['0xd4', '0xd5'].includes(item.address));
    send('closewindow>>d4'); send('closewindow>>d5');

    current = 'fullscreen';
    mark = hypr.evals.length;
    setClient('0xb2', { fullscreen: 2 });
    send('fullscreen>>1');
    check('a fullscreen window with the keyboard: the taskbar goes off the screen (never unmapped)', await told(lua.placeWindow('0xa2', { ...place, y: 1728 + 4000 }), mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 5728] });
    mark = hypr.evals.length;
    setClient('0xb2', { fullscreen: 0 });
    send('fullscreen>>0');
    check('…and back once it isn\'t', await told(lua.placeWindow('0xa2', place), mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 1674] });

    current = 'auto-hide';
    mark = hypr.evals.length;
    await page.evaluate(() => window.atmosCore.display.setAutohide(true));
    check('auto-hide: only its bottom edge on the screen', await told(lua.placeWindow('0xa2', { ...place, y: 1726 }), mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 1726] });
    mark = hypr.evals.length;
    await shell.evaluate(() => document.getElementById('sidebar-footer').dispatchEvent(new PointerEvent('pointerenter')));
    check('…the pointer on it: all of it', await told(lua.placeWindow('0xa2', place), mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 1674] });
    mark = hypr.evals.length;
    await shell.evaluate(() => document.getElementById('sidebar-footer').dispatchEvent(new PointerEvent('pointerleave')));
    check('…gone again a moment after the pointer leaves', await told(lua.placeWindow('0xa2', { ...place, y: 1726 }), mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 1726] });
    await page.evaluate(() => window.atmosCore.display.setAutohide(false));
    setClient('0xa2', { at: [0, 1674] });

    current = 'the clock';
    mark = hypr.evals.length;
    await shell.evaluate(() => document.querySelector('.taskbar-clock').click());
    await sleep(400);
    check('the clock is only the date and time: a click opens nothing', !flyoutPlaces(mark).some(flyoutShown), flyoutPlaces(mark).map(({ text, ...place }) => place));
    await page.screenshot({ path: path.join(out, 'desktop.png') }).catch(() => {});

    current = 'a flyout';
    const openFlyout = () => shell.evaluate(() => window.atmosCore.flyout.open({ kind: 'windows', anchor: 200, align: 'left', data: { title: 'Steam', windows: [{ address: '0xb2', label: 'Steam', icon: null, active: true, minimised: false }] } }));
    await openFlyout();
    await flyout?.waitForSelector('.taskbar-window-item', { timeout: 4000 }).catch(() => {});
    await sleep(300);
    mark = hypr.evals.length;
    await flyout.keyboard.press('Escape');
    check('Esc closes a flyout, the keyboard back', await until(() => flyoutPlaces(mark).some(place => place.y > 1728 + 1000)), hypr.evals.slice(mark));

    current = 'a flyout as it opens';
    // 9 October 2026 (on the volume, then): it opened and closed at once. Hyprland moved the keyboard back to the taskbar under the
    // pointer as it opened (focus following the mouse), and the flyout closed on losing it. Now, as the command
    // bar: the keyboard doesn't move with the mouse while it's open, and lost in its first moments it's taken back.
    await sleep(500);
    mark = hypr.evals.length;
    await openFlyout();
    await flyout?.waitForSelector('.taskbar-window-item', { timeout: 4000 }).catch(() => {});
    const blurAt = hypr.evals.length;
    await flyout.evaluate(() => window.dispatchEvent(new Event('blur'))); // the keyboard moved as it opens
    const heldOpen = await told(lua.barOpen(true), mark);
    const takenBack = await told(`${lua.focusWindow('0xa5')}; ${lua.raiseWindow('0xa5')}`, blurAt);
    await sleep(300);
    const stillOpen = await flyout.evaluate(() => !!document.querySelector('.taskbar-window-item'))
      && !flyoutPlaces(blurAt).some(place => place.y > 1728 + 1000);
    check('a flyout stays open when the keyboard is moved as it opens: taken back, once; the keyboard not moving with the mouse meanwhile',
      heldOpen && takenBack && stillOpen, { heldOpen, takenBack, stillOpen, evals: hypr.evals.slice(mark) });
    await sleep(700); // past its first moments: losing the keyboard now is a click elsewhere
    mark = hypr.evals.length;
    await flyout.evaluate(() => window.dispatchEvent(new Event('blur')));
    const closedLater = await until(() => flyoutPlaces(mark).some(place => place.y > 1728 + 1000));
    check('…a click elsewhere later closes it, and the keyboard moves with the mouse as you have it again', closedLater && await told(lua.barOpen(false), mark), hypr.evals.slice(mark));

    current = 'a drag';
    // Grabbed at its edge: dragged bigger and aside, as you did, a moment
    // after Atmos last placed it (what was just asked isn't asked again
    // within 600 ms: shell-host.cjs SAME_COMMAND_MS; hyprland.lua's keeper
    // covers that moment). The stand-in doesn't move windows: it's put where
    // Atmos placed it first.
    setClient('0xa2', { at: [0, 1674], size: [3072, 54] });
    await sleep(700);
    mark = hypr.evals.length;
    setClient('0xa2', { at: [400, 1300], size: [3400, 428] });
    send('changefloatingmode>>a2,1');
    check('the taskbar dragged bigger and aside: put back at once, and kept (hyprland.lua\'s keeper too)',
      await told(`${lua.placeWindow('0xa2', place)}; ${lua.keepWindow('0xa2', place)}`, mark), hypr.evals.slice(mark));
    setClient('0xa2', { at: [0, 1674], size: [3072, 54] });

    current = 'fixed sizes';
    // Each shell window's least and greatest size are its size (Hyprland
    // treats it as fixed: no drag resizes it, nor squeezes it to nothing:
    // 8 October, a drag up from the taskbar's corner ended Atmos).
    const limits = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .filter(win => /^Atmos (Taskbar|Command Bar|Switcher|Flyout)$/.test(win.getTitle()))
      .map(win => ({ title: win.getTitle(), min: win.getMinimumSize(), max: win.getMaximumSize() })));
    const fixed = await limits();
    const taskbarLimits = fixed.find(item => item.title === 'Atmos Taskbar');
    check('each shell window is fixed at its size (its least and greatest size the same), the taskbar at 3072×54',
      fixed.length === 4 && fixed.every(item => item.min[0] > 0 && item.min[1] > 0 && item.min[0] === item.max[0] && item.min[1] === item.max[1])
        && taskbarLimits?.min.join() === '3072,54', fixed);
    // Its size changing (a popover making it taller): the limits first, then Atmos places it, and back.
    mark = hypr.evals.length;
    await shell.evaluate(() => window.atmosCore.taskbar.place({ grow: 120 }));
    const taller = { x: 0, y: 1728 - 174, width: 3072, height: 174 };
    const placedTaller = await told(lua.placeWindow('0xa2', taller), mark);
    const grown = (await limits()).find(item => item.title === 'Atmos Taskbar');
    setClient('0xa2', { at: [0, 1554], size: [3072, 174] });
    mark = hypr.evals.length;
    await shell.evaluate(() => window.atmosCore.taskbar.place({ grow: 0 }));
    const placedBack = await told(lua.placeWindow('0xa2', place), mark);
    const back = (await limits()).find(item => item.title === 'Atmos Taskbar');
    setClient('0xa2', { at: [0, 1674], size: [3072, 54] });
    check('…its size changing (taller for a popover, and back): its limits follow and Atmos still places it',
      placedTaller && placedBack && grown?.min.join() === '3072,174' && grown?.max.join() === '3072,174' && back?.min.join() === '3072,54' && back?.max.join() === '3072,54',
      { placedTaller, placedBack, grown, back });

    current = 'the theme';
    const ink = () => shell.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-rgb').replace(/\s+/g, ''));
    const before = await ink();
    await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setAppTheme?.('atmos-light'));
    let after = before;
    for (let i = 0; i < 30 && after === before; i++) { await sleep(100); after = await ink(); }
    const desktopInk = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink-rgb').replace(/\s+/g, ''));
    check('the theme follows the desktop\'s', after === desktopInk && after !== before, { before, after, desktopInk });

    current = 'what the shell may not do';
    const refused = await shell.evaluate(async () => {
      const core = window.atmosCore;
      const attempt = async call => { try { const value = await call(); return value === null || value === undefined || value?.ok === false ? 'refused' : JSON.stringify(value).slice(0, 80); } catch { return 'refused'; } };
      return {
        setAutohide: await attempt(() => core.display.setAutohide(true)),
        setScale: await attempt(() => core.display.set(150)),
        shellWindows: await attempt(() => core.display.setShellWindows(false)),
        launch: await attempt(() => core.apps?.launch?.('org.e2e.Viewer.desktop')),
        appsList: await attempt(() => core.apps?.list?.()),
        power: await attempt(() => core.powerAvailable?.()),
      };
    });
    check('the shell\'s window may not change settings, start apps or power off (desktop-only channels)', Object.values(refused).every(value => value === 'refused'), refused);
    // (Not counted: the hook Atmos puts in with its windows' places, once a login, since 12 Oct (hypr.cjs squareSignal,
    // panel-window-host.cjs). Its text holds an exec_cmd, of atmos-control square, that Hyprland runs as a window's
    // corners change: nothing the shell's window asked for.)
    const unasked = text => text.split(lua.squareSignal()).join('').replace(/reserved_area = \{ bottom = (0|54)(, (left|right) = \d+)? \}/, '');
    check('…Atmos told Hyprland nothing for it', !hypr.evals.some(text => /exec_cmd|scale|reserved_area/.test(unasked(text))), hypr.evals.filter(text => /exec_cmd|scale|reserved_area/.test(unasked(text))));
    await page.evaluate(() => { window.__heard = []; window.atmosCore.shellLink.onMessage((topic, payload) => window.__heard.push([topic, payload])); });
    await shell.evaluate(() => {
      const link = window.atmosCore.shellLink;
      link.send('panels', { list: [] });                       // a desktop's message, not the shell's
      link.send('panel-activate', { id: '"><img src=x>' });     // not an id
      link.send('run-command', { name: 'shutdown' });           // no such topic
      link.send('open-settings', { page: 'display' });         // fine
    });
    await sleep(500);
    const heard = await page.evaluate(() => window.__heard);
    check('…and the desktop hears from it only the messages it takes, in their shape', JSON.stringify(heard) === JSON.stringify([['open-settings', { page: 'display' }]]), heard);

    current = 'your order';
    // The viewer and foot are on it, in the order they opened.
    const appKeys = target => target.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-key]')].map(entry => `${entry.dataset.key}${entry.dataset.kind === 'pinned' ? ' (pinned, closed)' : ''}`));
    const middle = (target, key) => target.evaluate(id => { const box = document.querySelector(`.taskbar-entry[data-key="${id}"]`).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }, key);
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
    const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(userData, 'taskbar.json'), 'utf8')); } catch { return null; } };
    const keysBefore = await appKeys(shell);
    const footAt = await middle(shell, 'class:foot');
    const viewerAt = await middle(shell, 'class:e2eviewer');
    mark = hypr.evals.length;
    await shell.mouse.move(footAt.x, footAt.y);
    await shell.mouse.down();
    for (let step = 1; step <= 6; step += 1) await shell.mouse.move(footAt.x + (viewerAt.x - 6 - footAt.x) * step / 6, footAt.y);
    const midDrag = await shell.evaluate(() => ({
      arranging: document.querySelector('.taskbar-panels').classList.contains('is-arranging'),
      viewerShifted: getComputedStyle(document.querySelector('.taskbar-entry[data-key="class:e2eviewer"]')).transform !== 'none',
    }));
    await shell.mouse.up();
    const keysAfter = await until(async () => (await appKeys(shell)).join() === 'class:foot,class:e2eviewer') ? await appKeys(shell) : await appKeys(shell);
    const keptOrder = await until(() => (saved()?.order || []).join() === 'class:foot,class:e2eviewer');
    await sleep(300);
    const clickedFoot = hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xc3')) || text.includes(lua.toWorkspace('0xc3', 'minimised')));
    await shell.screenshot({ path: path.join(out, 'taskbar-reordered.png') }).catch(() => {});
    check('your order: foot\'s icon dragged past the viewer\'s middle goes before it, the viewer sliding aside meanwhile, and no click made',
      keysBefore.join() === 'class:e2eviewer,class:foot' && midDrag.arranging && midDrag.viewerShifted && keysAfter.join() === 'class:foot,class:e2eviewer' && !clickedFoot,
      { keysBefore, midDrag, keysAfter, clickedFoot, evals: hypr.evals.slice(mark) });
    check('…kept, in taskbar.json in Atmos\'s data folder (keys only)', keptOrder, saved());
    // A few pixels is still a click.
    mark = hypr.evals.length;
    await shell.mouse.move(viewerAt.x - 40, viewerAt.y);
    const viewerNow = await middle(shell, 'class:e2eviewer');
    await shell.mouse.move(viewerNow.x, viewerNow.y);
    await shell.mouse.down();
    await shell.mouse.move(viewerNow.x + 3, viewerNow.y);
    await shell.mouse.up();
    // (The viewer has the keyboard: a click minimises it, as on Windows.)
    check('…a press that moves a few pixels is still a click', await until(() => hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xb2')) || text.includes(lua.toWorkspace('0xb2', 'minimised')))), hypr.evals.slice(mark));

    current = 'pinned';
    const menuOf = async key => {
      await shell.evaluate(id => document.querySelector(`.taskbar-entry[data-key="${id}"]`).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), key);
      await flyout.waitForSelector('.taskbar-app-menu [data-pin]', { timeout: 4000 }).catch(() => {});
      return flyout.evaluate(() => ({
        title: document.querySelector('.taskbar-app-menu .taskbar-popover-name')?.textContent || null,
        items: [...document.querySelectorAll('.taskbar-app-menu .taskbar-menu-item')].map(item => item.textContent.trim()),
      }));
    };
    const viewerMenu = await menuOf('class:e2eviewer');
    await flyout.click('.taskbar-app-menu [data-pin="true"]').catch(() => {});
    const pinnedSaved = await until(() => (saved()?.pinned || []).some(pin => pin.key === 'class:e2eviewer'));
    check('Pin to taskbar, in its menu (its name from its desktop file): kept with the desktop file Atmos found for it',
      viewerMenu.title === 'E2E Viewer' && JSON.stringify(viewerMenu.items) === JSON.stringify(['Pin to taskbar', 'Close window']) && pinnedSaved
        && JSON.stringify(saved()?.pinned) === JSON.stringify([{ key: 'class:e2eviewer', desktop: 'org.e2e.Viewer.desktop' }]), { viewerMenu, saved: saved() });
    // A program with no desktop file can't be pinned (nothing would start it), nor a window by itself, nor anything not open.
    hypr.clients = [...hypr.clients, client('0xb9', { title: 'Mystery', class: 'e2e-unknown', pid: 790, focusHistoryID: 9 })];
    send('openwindow>>b9,1,e2e-unknown,Mystery');
    await until(async () => (await appKeys(shell)).includes('class:e2e-unknown'));
    const refusedPins = await shell.evaluate(async () => Promise.all(['class:e2e-unknown', 'window:0xb9', 'class:nothing-open', 'class:Foot', 'panel:no-such-app'].map(key => window.atmosCore.taskbar.pin(key, true))));
    await flyout.waitForSelector('.taskbar-app-menu', { state: 'detached', timeout: 2000 }).catch(() => {});
    await shell.evaluate(() => document.querySelector('.taskbar-entry[data-key="class:e2e-unknown"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    await flyout.waitForSelector('.taskbar-app-menu [data-close-windows]', { timeout: 4000 }).catch(() => {});
    const unknownMenu = await flyout.evaluate(() => [...document.querySelectorAll('.taskbar-app-menu .taskbar-menu-item')].map(item => item.textContent.trim()));
    check('…one with no desktop file isn\'t pinned (its menu only closes its window: 6 Dec), nor a window by itself, nor an app not open, nor a key not one',
      refusedPins.every(value => value === false) && JSON.stringify(unknownMenu) === JSON.stringify(['Close window']) && JSON.stringify(saved()?.pinned) === JSON.stringify([{ key: 'class:e2eviewer', desktop: 'org.e2e.Viewer.desktop' }]),
      { refusedPins, unknownMenu, saved: saved() });
    const closeMark = hypr.evals.length;
    await flyout.click('.taskbar-app-menu [data-close-windows]').catch(() => {});
    check('Close window in another program\'s menu: its window asked to close, as its own close button would',
      await until(() => hypr.evals.slice(closeMark).some(text => text.includes(lua.closeWindow('0xb9')))), hypr.evals.slice(closeMark));
    hypr.clients = hypr.clients.filter(item => item.address !== '0xb9');
    send('closewindow>>b9');
    // Closed: its entry stays where it was, with no running mark.
    hypr.clients = hypr.clients.filter(item => item.address !== '0xb2');
    send('closewindow>>b2');
    await until(async () => (await appKeys(shell)).includes('class:e2eviewer (pinned, closed)'));
    const closedKeys = await appKeys(shell);
    const closedLook = await shell.evaluate(() => {
      const entry = document.querySelector('.taskbar-entry[data-key="class:e2eviewer"]');
      return { title: entry?.title, mark: entry ? getComputedStyle(entry, '::after').display : null, icon: entry?.querySelector('img')?.getAttribute('src')?.slice(0, 22) || null };
    });
    await shell.screenshot({ path: path.join(out, 'taskbar-pinned-closed.png') }).catch(() => {});
    check('…closed, its entry stays in its place, its icon and name, without the running mark',
      closedKeys.join() === 'class:foot,class:e2eviewer (pinned, closed)' && closedLook.title === 'E2E Viewer' && closedLook.mark === 'none' && closedLook.icon === 'data:image/png;base64,', { closedKeys, closedLook });
    mark = hypr.evals.length;
    await click('class:e2eviewer');
    check('…a click starts it by its desktop file (Hyprland runs gtk-launch, as the command bar\'s apps)', await told(lua.launchApp('org.e2e.Viewer.desktop'), mark), hypr.evals.slice(mark));
    hypr.clients = [...hypr.clients, client('0xb7', { title: 'Viewer', class: 'e2eviewer', pid: 791, focusHistoryID: 1 })];
    send('openwindow>>b7,1,e2eviewer,Viewer');
    await until(async () => (await appKeys(shell)).join() === 'class:foot,class:e2eviewer');
    const runningAgain = await shell.evaluate(() => {
      const entry = document.querySelector('.taskbar-entry[data-key="class:e2eviewer"]');
      return { kind: entry?.dataset.kind, pinned: entry?.classList.contains('is-pinned'), mark: entry ? getComputedStyle(entry, '::after').display : null };
    });
    check('…and once its window opens, that entry is its window\'s, in the same place, the running mark back',
      (await appKeys(shell)).join() === 'class:foot,class:e2eviewer' && runningAgain.kind === 'app' && runningAgain.pinned && runningAgain.mark !== 'none', runningAgain);

    current = 'the switch';
    const switched = await page.evaluate(() => window.atmosCore.display.setShellWindows(false));
    check('Settings\' switch saves "shell-windows 0" for the next start, the windows staying till then', switched?.ok && switched.running === true && switched.shellWindows === false
      && /shell-windows 0/.test(fs.readFileSync(path.join(installRoot, 'display.conf'), 'utf8')) && !shell.isClosed(), switched);

    current = 'after a restart';
    // The shell's windows again for the next start; the viewer closed; Atmos started again with the same data.
    await page.evaluate(() => window.atmosCore.display.setShellWindows(true));
    hypr.clients = hypr.clients.filter(item => item.address !== '0xb7');
    send('closewindow>>b7');
    const exited = new Promise(resolve => app.process().once('exit', resolve));
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) { try { app.process().kill('SIGKILL'); } catch { /* gone */ } }
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const againLog = fs.createWriteStream(path.join(out, 'atmos-again.log'));
    app.process().stdout.on('data', data => againLog.write(data));
    app.process().stderr.on('data', data => againLog.write(data));
    const againPid = await app.evaluate(() => process.pid);
    hypr.clients = [
      client('0xe1', { title: 'ATMOS', class: 'atmos', pid: againPid, floating: true, at: [0, 0], size: [3072, 1728], focusHistoryID: 1 }),
      client('0xe2', { title: 'Atmos Taskbar', class: 'atmos', pid: againPid, floating: true, pinned: true, at: [0, 1674], size: [3072, 54], focusHistoryID: 2 }),
      ...hypr.clients.filter(item => item.class !== 'atmos'),
    ];
    const pageAgain = await atmosWindow(app);
    await pageAgain.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('openwindow>>e2,1,atmos,Atmos Taskbar');
    let shellAgain = null;
    for (let i = 0; i < 100 && !shellAgain; i++) { shellAgain = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar')); if (!shellAgain) await sleep(100); }
    await shellAgain?.waitForSelector('.taskbar-entry[data-key="class:e2eviewer"]', { timeout: 15000 }).catch(() => {});
    const keysAgain = await appKeys(shellAgain);
    check('after a restart: the viewer pinned, in its place (after foot, as dragged), not running', keysAgain.join() === 'class:foot,class:e2eviewer (pinned, closed)', { keysAgain, saved: saved() });
    hypr.clients = [...hypr.clients, client('0xe5', { title: 'Atmos Flyout', class: 'atmos', pid: againPid, at: [8, 1728 + 4000], size: [240, 120], pinned: true, focusHistoryID: 8 })];
    send('openwindow>>e5,1,atmos,Atmos Flyout');
    let flyoutAgain = null;
    for (let i = 0; i < 100 && !flyoutAgain; i++) { flyoutAgain = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=flyout')); if (!flyoutAgain) await sleep(100); }
    await shellAgain.evaluate(() => document.querySelector('.taskbar-entry[data-key="class:e2eviewer"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    await flyoutAgain?.waitForSelector('.taskbar-app-menu [data-pin="false"]', { timeout: 4000 }).catch(() => {});
    const unpinMenu = await flyoutAgain?.evaluate(() => [...document.querySelectorAll('.taskbar-app-menu .taskbar-menu-item')].map(item => item.textContent.trim()));
    await flyoutAgain?.click('.taskbar-app-menu [data-pin="false"]').catch(() => {});
    const unpinned = await until(async () => !(await appKeys(shellAgain)).some(key => key.startsWith('class:e2eviewer')));
    check('Unpin from taskbar (its menu): gone from the taskbar, and from taskbar.json', JSON.stringify(unpinMenu) === JSON.stringify(['Unpin from taskbar']) && unpinned
      && await until(() => (saved()?.pinned || []).length === 0), { unpinMenu, keys: await appKeys(shellAgain), saved: saved() });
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
