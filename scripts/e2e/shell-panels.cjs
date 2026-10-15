// Panels as windows of their own (panel-window-host.cjs, panel.html,
// js/panel/panel-window.js), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will
// do), against a stand-in Hyprland in this run's own runtime folder, with the
// bundled extensions. No compositor is started and no real Hyprland is reached.
//   - the Terminal and Finance open as windows of their own (the desktop's
//     panel unchanged), Core's title bar on each, with its name and icon;
//   - a window opened after the tints are set draws with them;
//   - the Terminal's window runs a shell (a command typed, its output);
//     neither the desktop window nor Finance's may start one;
//   - placed by Hyprland where it goes (centred, cascaded), and where it was
//     moved to the next time it opens;
//   - its title bar's buttons: minimise, maximise (Atmos's), close;
//   - an app on the taskbar and in Alt+Tab, with its icon;
//   - rev/terminal new: another tab in its window;
//   - Finance's panel in its window reaches its engine (the background
//     window) and its state; the window speaks for Finance alone;
//   - against a VPS with a long history (a snapshot of several MB, as a real
//     portfolio's: 8 October, past the relay's 1 MB, the charts were empty),
//     the Finance window charts it;
//   - the memory each window takes, measured;
//   - glass windows: see-through with Hyprland's blur, which follows
//     Appearance's interface blur; Glass Windows off, solid; the glass
//     measured on request (atmos-control measure-glass), its report written;
//   - the sidebar's width kept clear on its side while it's shown (Hyprland's
//     reserved area, with the taskbar's), told again as it's resized, moved
//     to the other side or hidden; a panel window opened meanwhile placed beside it;
//   - with the shell's windows off: the Terminal in Atmos's one window.
// Usage: node scripts/e2e/shell-panels.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');
const FAKE_VPS = path.join(__dirname, 'fake-vps.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-panels'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-panels.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 360000).unref();

// The screen above the taskbar: 3840×2160 at 125%, less 54.
const AREA = { width: 3072, height: 1728 - 54 };
const centred = { x: Math.round((AREA.width - 1100) / 2), y: Math.round((AREA.height - 700) / 2), width: 1100, height: 700 };

/** Atmos in the session against a stand-in Hyprland; `act(app, page, hypr, home)`, then quit. */
async function withAtmos({ shellWindows }, act) {
  const { home, env, installRoot } = isolatedEnv('atmos-shell-panels-');
  if (!shellWindows) pageTaskbar(installRoot);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [], sockets: new Set(), runtime };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) hypr.evals.push(request.slice(6));
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  hypr.send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    // A short glass measurement (atmos-control measure-glass): 3 s, not 30.
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', ATMOS_MEASURE_SECONDS: '3' },
  });
  const child = app.process();
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  try {
    hypr.pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await act(app, page, hypr, home, installRoot);
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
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
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
const told = (hypr, text, from = 0) => waitFor(async () => hypr.evals.slice(from).some(item => item.includes(text)), Boolean, 40, 100);
/** The window as Hyprland would list it once mapped: Atmos's process, its title. */
const mapped = (hypr, address, title, extra = {}) => {
  hypr.clients = [...hypr.clients.filter(item => item.address !== address), {
    address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
    class: 'atmos', title, pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 0, ...extra,
  }];
  hypr.send(`openwindow>>${address.slice(2)},1,atmos,${title}`);
};
const terminalText = page => page.evaluate(() => [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows > div')].map(row => row.textContent).join('\n'));
/** What each Atmos window's renderer takes: { title: MB } (working set), each process type's, and the total, in MB. */
const memory = app => app.evaluate(({ app: electronApp, BrowserWindow }) => {
  const metrics = electronApp.getAppMetrics();
  const byPid = new Map(metrics.map(item => [item.pid, item]));
  const windows = {};
  for (const win of BrowserWindow.getAllWindows()) {
    const process = byPid.get(win.webContents.getOSProcessId());
    if (process) windows[win.getTitle()] = Math.round(process.memory.workingSetSize / 1024);
  }
  const frames = {};
  for (const win of BrowserWindow.getAllWindows()) {
    for (const frame of win.webContents.mainFrame.framesInSubtree) {
      const origin = (() => { try { return new URL(frame.url).origin; } catch { return null; } })();
      if (!origin?.startsWith('atmos-ext://') || frame.osProcessId === win.webContents.getOSProcessId()) continue;
      const process = byPid.get(frame.osProcessId);
      if (!process) continue;
      frames[`${win.getTitle()} ${origin}`] = Math.round(process.memory.workingSetSize / 1024);
    }
  }
  const byType = {};
  for (const item of metrics) byType[item.type] = (byType[item.type] || 0) + Math.round(item.memory.workingSetSize / 1024);
  const renderers = metrics.filter(item => item.type === 'Tab').length;
  return { windows, frames, byType, renderers, total: Math.round(metrics.reduce((sum, item) => sum + item.memory.workingSetSize, 0) / 1024) };
});

(async () => {
  try {
    current = 'the shell\'s windows on';
    await withAtmos({ shellWindows: true }, async (app, page, hypr, home, installRoot) => {
      const windowed = await page.evaluate(() => window.atmosCore.panelWindow.list());
      const financeId = await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).listPanelPlugins().find(panel => panel.label === 'Finance')?.id ?? null);
      check('the desktop window\'s Terminal and Finance open as windows of their own', windowed.includes('terminal') && windowed.includes(financeId), { windowed, financeId });
      // The sidebar hidden to start with (a profile may have it open): its space let go.
      await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).closeSidebar());
      const letGo = await told(hypr, 'hl.monitor({ output = "", reserved_area = { bottom = 54 } })');
      check('as Atmos starts, the screen\'s kept space is told (the taskbar\'s; the sidebar hidden, none for it)', letGo, hypr.evals.filter(text => text.startsWith('hl.monitor')));
      const before = await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).getActivePanelPluginId());
      // Measured once Atmos has settled (within 40 MB over 2 s, 20 s at most): just after it starts its other windows are still growing.
      let memoryBefore = await memory(app);
      for (let tries = 0; tries < 10; tries++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const again = await memory(app);
        const settled = Math.abs(again.total - memoryBefore.total) < 40;
        memoryBefore = again;
        if (settled) break;
      }

      current = 'the Terminal';
      // Interface Tint and Panel Tint set before its window opens: it draws with them (12 Oct: Appearance's own
      // defaults, applied in the new window once it loaded, put the theme's back over them).
      await page.evaluate(async () => { const a = await import('atmos-core/core/appearance.js'); a.setThemeTint('interface', '#204060'); a.setThemeTint('panel', '#402060'); });
      let mark = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('terminal'));
      const terminal = await panelPage(app, 'terminal');
      const tintsOf = () => terminal.evaluate(() => { const style = getComputedStyle(document.documentElement); return `${style.getPropertyValue('--surface-rgb').trim()} | ${style.getPropertyValue('--panel-tint-rgb').trim()}`; });
      await waitFor(tintsOf, value => value === '32,64,96 | 64,32,96');
      await sleep(2000);
      const tintsThere = await tintsOf();
      check('a window opened after Interface Tint and Panel Tint are set draws with them, and keeps them', tintsThere === '32,64,96 | 64,32,96', tintsThere);
      await page.evaluate(async () => { const a = await import('atmos-core/core/appearance.js'); a.setThemeTint('interface', null); a.setThemeTint('panel', null); });
      const after = await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).getActivePanelPluginId());
      const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.getTitle()));
      check('showing the Terminal opens its own window (the desktop\'s panel unchanged)', !!terminal && after === before && titles.includes('Terminal'), { before, after, titles });
      const bar = terminal ? await terminal.evaluate(() => ({ label: document.querySelector('.panel-titlebar-label')?.textContent, icon: !!document.querySelector('.panel-titlebar-icon img'), buttons: [...document.querySelectorAll('.panel-titlebar-buttons button')].map(button => button.dataset.action) })) : null;
      check('…Core\'s title bar on it: its name and icon, minimise, maximise, close', bar?.label === 'Terminal' && bar.icon && JSON.stringify(bar.buttons) === JSON.stringify(['minimise', 'maximise', 'close']), bar);
      await terminal?.screenshot({ path: path.join(out, 'terminal-window.png') }).catch(() => {});

      current = 'the Terminal\'s shell';
      await waitFor(() => terminal.evaluate(() => !!document.querySelector('.terminal-view .xterm-helper-textarea')), Boolean);
      await terminal.evaluate(() => document.querySelector('.terminal-view:not([hidden]) .xterm-helper-textarea')?.focus());
      await sleep(600);
      await terminal.keyboard.type('echo atmos-e2e-$((6*7))');
      await terminal.keyboard.press('Enter');
      const typed = await waitFor(() => terminalText(terminal), text => /atmos-e2e-42/.test(text), 60, 200);
      check('…a shell runs in it: a command typed, its output', /atmos-e2e-42/.test(typed), typed);
      const desktopShell = await page.evaluate(() => window.atmosCore.terminal.open({ cols: 80, rows: 24 }).then(() => 'started', error => String(error.message)));
      check('…and the desktop window may no longer start a shell', /window of its own/.test(desktopShell), desktopShell);

      current = 'placed by Hyprland';
      mapped(hypr, '0xb1', 'Terminal');
      // Told ahead, placed as it maps (hypr.cjs placeOnOpen, 12 Oct); and as Atmos finds it mapped, unless that did.
      const placed = await told(hypr, lua.placeUnlessOpened('0xb1', centred, false), mark);
      const toldAhead = hypr.evals.some(text => text.includes(`['Terminal'] = { x = ${centred.x}, y = ${centred.y}, width = 1100, height = 700, max = false }`));
      check('Hyprland places it once it has mapped: centred, 1100×700 above the taskbar (told ahead, to place it as it maps)', placed && toldAhead, hypr.evals.slice(mark));

      current = 'the taskbar and Alt+Tab';
      const taskbar = shellPage(app, 'taskbar');
      const onTaskbar = await waitFor(() => taskbar.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => ({ id: entry.dataset.id, label: entry.getAttribute('aria-label'), icon: !!entry.querySelector('img') }))), list => list.some(entry => entry.id === 'panel:terminal'));
      check('an app on the taskbar, with its icon', onTaskbar.some?.(entry => entry.id === 'panel:terminal' && entry.label === 'Terminal' && entry.icon), onTaskbar);
      fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), 'switcher-next\n');
      const switcher = shellPage(app, 'switcher');
      const listed = await waitFor(() => switcher.evaluate(() => [...document.querySelectorAll('.switcher-entry-label')].map(element => element.textContent)), list => list.includes('Terminal'));
      fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), 'switcher-cancel\n');
      check('…and in Alt+Tab', listed.includes?.('Terminal'), listed);

      current = 'its title bar';
      mark = hypr.evals.length;
      await terminal.click('.panel-titlebar-buttons [data-action="maximise"]');
      // Atmos's maximise (hyprland.lua atmosMax), not Hyprland's maximised state (8 October 2026).
      const maximised = await told(hypr, lua.maximiseWindow('0xb1'), mark);
      await terminal.click('.panel-titlebar-buttons [data-action="minimise"]');
      const minimised = await told(hypr, lua.toWorkspace('0xb1', 'minimised'), mark);
      check('its title bar: maximise (Atmos\'s, through Hyprland) and minimise', maximised && minimised, hypr.evals.slice(mark));

      current = 'rev/terminal new';
      await page.evaluate(async () => (await import('atmos-core/core/terminal-panel.js')).showTerminal({ newTab: true }));
      const tabs = await waitFor(() => terminal.evaluate(() => document.querySelectorAll('.terminal-tab').length), count => count === 2);
      check('rev/terminal new: another tab in its window', tabs === 2, tabs);

      current = 'the Terminal\'s keys in its window';
      const activeIn = () => terminal.evaluate(() => [...document.querySelectorAll('.terminal-tab')].findIndex(tab => tab.classList.contains('active')));
      const sizeIn = () => terminal.evaluate(() => getComputedStyle(document.querySelector('.terminal-view:not([hidden]) .xterm-rows')).fontSize);
      await terminal.evaluate(() => document.querySelector('.terminal-view:not([hidden]) .xterm-helper-textarea')?.focus());
      await sleep(300);
      const firstActive = await activeIn();
      await terminal.keyboard.press('Control+Tab');
      const tabbed = await waitFor(activeIn, index => index !== firstActive, 20, 100);
      await terminal.keyboard.press(`Alt+${firstActive + 1}`);
      const numbered = await waitFor(activeIn, index => index === firstActive, 20, 100);
      const usualSize = await sizeIn();
      await terminal.keyboard.press('Control+Equal');
      const biggerSize = await waitFor(sizeIn, size => size !== usualSize, 20, 100);
      await terminal.keyboard.press('Control+0');
      check('…and its keys there: Ctrl+Tab and Alt+n change tab, Ctrl+= the text\'s size', tabbed !== firstActive && numbered === firstActive && parseFloat(biggerSize) > parseFloat(usualSize), { firstActive, tabbed, numbered, usualSize, biggerSize });

      current = 'moved, closed, opened again';
      hypr.clients = hypr.clients.map(item => (item.address === '0xb1' ? { ...item, at: [120, 90], size: [900, 560] } : item));
      hypr.send('movewindowv2>>b1,1,1');
      await sleep(800);
      await terminal.click('.panel-titlebar-buttons [data-action="close"]');
      const closed = await waitFor(async () => app.windows().some(w => !w.isClosed() && w.url().includes('panel.html?panel=terminal')), open => !open);
      check('close: its window goes (its shells with it)', closed === false, closed);
      hypr.clients = hypr.clients.filter(item => item.address !== '0xb1');
      hypr.send('closewindow>>b1');
      await sleep(300);
      mark = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('terminal'));
      const again = await panelPage(app, 'terminal');
      mapped(hypr, '0xb2', 'Terminal');
      const remembered = await told(hypr, lua.placeUnlessOpened('0xb2', { x: 120, y: 90, width: 900, height: 560 }, false), mark);
      const rememberedAhead = hypr.evals.some(text => text.includes("['Terminal'] = { x = 120, y = 90, width = 900, height = 560, max = false }"));
      check('opened again: where it was moved to, its size (told ahead too)', !!again && remembered && rememberedAhead, hypr.evals.slice(mark));

      current = 'Finance';
      await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), financeId);
      const finance = await panelPage(app, financeId);
      let frame = null;
      for (let i = 0; i < 100 && finance && !frame; i++) { frame = finance.frames().find(item => item.url().includes('plugin%3Afinance&surface=panel')); if (!frame) await sleep(100); }
      const inDesktop = page.frames().some(item => item.url().includes('plugin%3Afinance&surface=panel'));
      check('Finance opens in its own window, its panel there and not in the desktop window', !!frame && !inDesktop, { frame: !!frame, inDesktop });
      const ready = frame ? await frame.evaluate(async () => (await import('atmos-sdk')).default.call('plugin:finance', 'ready')).catch(error => String(error.message)) : null;
      check('…its panel reaches its engine (in the background window)', ready === true, ready);
      const background = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/background.html'));
      const engine = background?.frames().find(item => item.url().includes('plugin%3Afinance&surface=boot'));
      await engine?.evaluate(async () => { window.__heardPanel = []; (await import('atmos-sdk')).default.state.onChange(value => window.__heardPanel.push(value?.e2ePanel ?? null)); });
      await frame?.evaluate(async () => (await import('atmos-sdk')).default.state.update({ e2ePanel: 'from its window' }));
      const heard = await waitFor(() => engine.evaluate(() => window.__heardPanel), list => list.includes?.('from its window'));
      check('…and its state: a change in its window reaches its engine', heard?.includes?.('from its window'), heard);
      const others = await finance.evaluate(() => Promise.all([
        window.atmosCore.frameRelay.request('state', 'plugin:browser', 'plugin:browser', { op: 'get' }).then(() => 'answered', error => String(error.message)),
        window.atmosCore.terminal.open({ cols: 80, rows: 24 }).then(() => 'started', error => String(error.message)),
      ]));
      check('…the window speaks for Finance alone, and starts no shell', /may not speak for plugin:browser/.test(others[0]) && /window of its own/.test(others[1]), others);
      await finance?.screenshot({ path: path.join(out, 'finance-window.png') }).catch(() => {});

      current = 'memory';
      const measured = await memory(app);
      fs.writeFileSync(path.join(out, 'memory.json'), JSON.stringify({ before: memoryBefore, after: measured }, null, 2));
      console.log('MEMORY', JSON.stringify(measured));
      // The budget (all in MB, working set): a
      // panel's window's renderer at most 200 (its extension's frames run in
      // it), and the two windows at most 600 more for all of Atmos (the GPU
      // process grows with each window too).
      const own = [measured.windows.Terminal, measured.windows.Finance];
      const added = measured.total - memoryBefore.total;
      check('memory: each panel window within its budget (200 MB), the two within 600 MB more for all of Atmos', own.every(value => Number.isFinite(value) && value <= 200) && added <= 600, { own, added, measured });

      current = 'the sidebar\'s space';
      const reservation = text => `hl.monitor({ output = "", reserved_area = { ${text} } })`;
      let from = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).openSidebar());
      const shownWidth = await page.evaluate(async () => Math.round((await import('atmos-core/core/sidebar-document.js')).sidebarDocument().getElementById('settings-drawer').offsetWidth));
      const kept = await told(hypr, reservation(`bottom = 54, right = ${shownWidth}`), from);
      from = hypr.evals.length;
      await page.evaluate(async () => { (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().getElementById('settings-drawer').style.width = '400px'; });
      const resized = await told(hypr, reservation('bottom = 54, right = 400'), from);
      from = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).flipSidebarSide());
      const flipped = await told(hypr, reservation('bottom = 54, left = 400'), from);
      // A panel window opened now: beside it (the screen less 400 on the left). The Terminal's closed first.
      const open = await panelPage(app, 'terminal', 5);
      await open?.evaluate(() => window.atmosCore.panelWindow.control('close'));
      await waitFor(async () => app.windows().some(w => !w.isClosed() && w.url().includes('panel.html?panel=terminal')), stillOpen => !stillOpen);
      hypr.clients = hypr.clients.filter(item => item.address !== '0xb2');
      hypr.send('closewindow>>b2');
      await sleep(300);
      from = hypr.evals.length;
      await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), 'terminal');
      await panelPage(app, 'terminal');
      mapped(hypr, '0xb3', 'Terminal');
      const placedBeside = await waitFor(async () => hypr.evals.slice(from).find(text => text.includes("'0xb3'") && text.includes('resize')) || null, Boolean, 40, 100);
      const at = placedBeside && /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(placedBeside);
      from = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).closeSidebar());
      const hidden = await told(hypr, reservation('bottom = 54'), from);
      check('the sidebar\'s width is kept clear on its side while it\'s shown, told again as it\'s resized, moved and hidden',
        kept && resized && flipped && hidden, { shownWidth, kept, resized, flipped, hidden, evals: hypr.evals.slice(-12) });
      check('…and a panel window opened meanwhile is placed beside it', !!at && Number(at[1]) >= 400, placedBeside);
      await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).flipSidebarSide());

      current = 'glass windows';
      // On glass, what the window shows (its .panel-body) is the panels' glass; off, the window is solid.
      const look = () => finance.evaluate(() => ({ glass: document.documentElement.dataset.glass,
        background: getComputedStyle(document.documentElement.dataset.glass === 'off' ? document.body : document.querySelector('.panel-body')).backgroundColor }));
      const alpha = colour => { const match = /^rgba\(.*,\s*([\d.]+)\)$|^color\(.*\/\s*([\d.]+)\)$/.exec(String(colour || '')); return match ? Number(match[1] ?? match[2]) : 1; };
      const glassOn = await waitFor(look, value => value?.glass === 'on');
      // The Terminal's window: its terminal see-through too (xterm's viewport painted black itself, 9 October).
      const terminalWindow = await panelPage(app, 'terminal');
      const terminalLook = async () => ({
        page: await terminalWindow.evaluate(() => {
          const view = document.querySelector('.terminal-view:not([hidden]) .xterm-viewport');
          return { glass: document.documentElement.dataset.glass, viewport: view ? getComputedStyle(view).backgroundColor : null, panel: getComputedStyle(document.querySelector('.terminal-panel')).backgroundColor, body: getComputedStyle(document.querySelector('.panel-body')).backgroundColor };
        }),
        pixel: await app.evaluate(async ({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Terminal');
          const image = await win.webContents.capturePage();
          const { width, height } = image.getSize();
          const bitmap = image.toBitmap();
          const at = (Math.floor(height * 0.6) * width + Math.floor(width / 2)) * 4;
          return bitmap[at + 3];
        }),
      });
      const terminalGlass = await waitFor(terminalLook, value => value?.page?.glass === 'on' && value.page.viewport === 'rgba(0, 0, 0, 0)', 40, 150);
      const blurTold = hypr.evals.some(text => text === lua.blur(30));
      from = hypr.evals.length;
      await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setShellBlur(12));
      const blurFollows = await told(hypr, lua.blur(12), from);
      await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setGlassWindows(false));
      const solid = await waitFor(look, value => value?.glass === 'off');
      // Solid once it has drawn again (the attribute changes a frame before the window does).
      const terminalSolid = await waitFor(terminalLook, value => value?.page?.glass === 'off' && value.pixel === 255, 40, 150);
      await page.evaluate(async () => {
        const appearance = await import('atmos-core/core/appearance.js');
        appearance.setGlassWindows(true);
        appearance.setShellBlur(30);
      });
      check('…the Terminal\'s too: nothing behind its text but the window\'s glass (see-through), and with Glass Windows off the theme\'s solid colour',
        terminalGlass?.page?.viewport === 'rgba(0, 0, 0, 0)' && terminalGlass.page.panel === 'rgba(0, 0, 0, 0)' && alpha(terminalGlass.page.body) < 1 && terminalGlass.pixel < 255
        && terminalSolid?.page?.viewport === 'rgb(5, 5, 6)' && terminalSolid.pixel === 255, { terminalGlass, terminalSolid });
      check('glass windows: see-through over Hyprland\'s blur (Appearance\'s, told as it changes); Glass Windows off, solid',
        alpha(glassOn?.background) < 1 && blurTold && blurFollows && solid?.glass === 'off' && alpha(solid?.background) === 1, { glassOn, blurTold, blurFollows, solid });
      const reportFile = path.join(home, '.local', 'state', 'atmos', 'glass-measure.json');
      fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), 'measure-glass\n');
      const glassReport = await waitFor(async () => JSON.parse(fs.readFileSync(reportFile, 'utf8')), value => !!value?.frames?.all, 80, 250);
      const toast = await waitFor(() => page.evaluate(() => [...document.querySelectorAll('.atmos-toast')].map(element => element.textContent.replace(/\s+/g, ' ').trim())), list => list.some?.(text => /Glass windows/.test(text)));
      const testWindowsGone = await app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().some(win => /^Atmos Glass Test/.test(win.getTitle())));
      check('the glass measured on request (atmos-control measure-glass): six windows\' frames, the report written, a toast, the windows gone after',
        glassReport?.windows === 6 && glassReport.frames.all.frames > 0 && Object.keys(glassReport.frames).length === 7 && toast.some?.(text => /fps/.test(text)) && testWindowsGone,
        { measured: glassReport?.frames?.all, toast, testWindowsGone });

      current = 'Finance against a VPS with a long history';
      // A synthetic VPS (fake-vps.cjs) with two years of half-hourly samples; Finance's engine starts again against it.
      fs.writeFileSync(path.join(installRoot, 'portfolio-vps.json'), JSON.stringify({ baseUrl: 'http://100.100.1.1:8080/', token: 'x'.repeat(40) }));
      await app.evaluate((_, { file }) => { globalThis.__fakeVpsPoints = 35000; (process.mainModule?.require ?? globalThis.require)(file); }, { file: FAKE_VPS });
      await finance.evaluate(() => window.atmosCore.panelWindow.control('close'));
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Background')?.destroy());
      await sleep(1500);
      await waitFor(async () => app.windows().some(w => !w.isClosed() && w.url().startsWith('atmos-app://local/background.html')), Boolean);
      await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), financeId);
      const longer = await panelPage(app, financeId);
      let view = null;
      for (let i = 0; i < 100 && longer && !view; i++) { view = longer.frames().find(item => item.url().includes('plugin%3Afinance&surface=panel')); if (!view) await sleep(100); }
      const size = await waitFor(() => view.evaluate(async () => {
        const snapshot = await (await import('atmos-sdk')).default.call('plugin:finance', 'snapshot');
        return { chars: JSON.stringify(snapshot).length, points: snapshot?.portfolio?.remoteTotalHistory?.length ?? 0 };
      }), value => value?.points > 30000, 120, 500);
      const charted = await waitFor(() => view.evaluate(() => ({
        empty: [...document.querySelectorAll('svg text')].filter(text => text.textContent === 'No chart data').length,
        charts: document.querySelectorAll('svg').length,
      })), value => value?.empty === 0 && value?.charts > 0, 80, 250);
      await longer?.screenshot({ path: path.join(out, 'finance-window-history.png') }).catch(() => {});
      check('…against a VPS with a long history (a snapshot past 1 MB): its window gets the snapshot and charts it',
        size?.chars > 1.5 * 1024 * 1024 && size.points > 30000 && charted?.empty === 0, { size, charted });

    });

    current = 'the shell\'s windows off';
    await withAtmos({ shellWindows: false }, async (app, page) => {
      const windowed = await page.evaluate(() => window.atmosCore.panelWindow.list());
      await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('terminal'));
      const inPage = await waitFor(() => page.evaluate(() => !!document.querySelector('#panel-content .terminal-panel')), Boolean);
      const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.getTitle()));
      check('with the shell\'s windows off: the Terminal in Atmos\'s one window, as before', windowed.length === 0 && inPage === true && !titles.includes('Terminal'), { windowed, inPage, titles });
    });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
