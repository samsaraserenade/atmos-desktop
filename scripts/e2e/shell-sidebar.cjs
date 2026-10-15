// The sidebar as a shell window of its own (surface-window.js, shell-host.cjs
// sidebarPlace), in the Atmos session with
// the shell's windows, on a Wayland display (headless sway will do), against
// a stand-in Hyprland in this run's own runtime folder, with the bundled
// extensions. No compositor is started and no real Hyprland is reached.
//   - the sidebar is a window of its own ("Atmos Sidebar", a child window of
//     Atmos's page), not in the desktop window;
//   - shown: on its side, from the top to the taskbar, fixed at its size
//     (least and greatest the same), its width kept clear (Hyprland's
//     reserved area); hidden: below the screen, nothing kept;
//   - under a fullscreen window it goes below the screen, and comes back;
//     never for a maximised window, a workspace switch, Alt+Tab or Task View;
//     moved away by something else just after Atmos placed it (hyprland.lua's
//     fullscreen hide, say), it's put back; each change in the session's log;
//   - its window is see-through, its look the taskbar's (Hyprland's blur behind);
//   - moved to the left: there;
//   - its widgets work there (Atmos Browser's Tabs, through Atmos); a
//     widget's menu opens in the sidebar's window; Atmos's keys work there;
//   - its window closed (a key, say): made again, with its widgets;
//   - with the shell's windows off: in Atmos's one window, as before.
// Usage: node scripts/e2e/shell-sidebar.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, sidebarPage, pageTaskbar } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-sidebar'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-sidebar.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

/** Atmos against a stand-in Hyprland; act(app, page, hypr). */
async function withAtmos({ shellWindows }, act) {
  const { home, env, installRoot } = isolatedEnv('atmos-shell-sidebar-');
  if (!shellWindows) pageTaskbar(installRoot);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [], sockets: new Set(), runtime };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) {
      hypr.evals.push(request.slice(6));
      // As Hyprland does: a window moved or resized where Atmos says, and no event for it (a place isn't evented).
      for (const part of request.slice(6).split(/;\s*(?=local w;)/)) {
        const address = /c\.address == '(0x[0-9a-f]+)'/.exec(part)?.[1];
        if (!address) continue;
        const size = /window\.resize\(\{ x = (-?\d+), y = (-?\d+)/.exec(part);
        const at = /window\.move\(\{ x = (-?\d+), y = (-?\d+)/.exec(part);
        hypr.clients = hypr.clients.map(item => (item.address === address ? { ...item, ...(size ? { size: [Number(size[1]), Number(size[2])] } : {}), ...(at ? { at: [Number(at[1]), Number(at[2])] } : {}) } : item));
      }
    }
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
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const log = fs.createWriteStream(path.join(out, `atmos-${shellWindows ? 'shell' : 'one'}.log`));
  app.process().stdout.on('data', data => log.write(data));
  app.process().stderr.on('data', data => log.write(data));
  const exited = new Promise(resolve => app.process().once('exit', resolve));
  try {
    hypr.pid = await app.evaluate(() => process.pid);
    hypr.client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid: hypr.pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [hypr.client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    hypr.log = () => { try { return fs.readFileSync(path.join(out, `atmos-${shellWindows ? 'shell' : 'one'}.log`), 'utf8'); } catch { return ''; } };
    await act(app, page, hypr);
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const SCREEN = { width: 3072, height: 1728 };
const told = (hypr, text, from) => waitFor(async () => hypr.evals.slice(from).some(item => item.includes(text)), Boolean, 40, 100);
const limits = app => app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Atmos Sidebar');
  return win ? { min: win.getMinimumSize(), max: win.getMaximumSize() } : null;
});
/** The sidebar's window where Atmos put it, as Hyprland would say (its move event). */
const sidebarAt = (hypr, at, size) => {
  hypr.clients = hypr.clients.map(item => (item.address === '0xa7' ? { ...item, at, ...(size ? { size } : {}) } : item));
  hypr.send('movewindowv2>>a7,1,1');
};
const sidebarCall = (page, name) => page.evaluate(async name => (await import('atmos-core/core/sidebar-shell.js'))[name](), name);

(async () => {
  try {
    current = 'the shell\'s windows on';
    await withAtmos({ shellWindows: true }, async (app, page, hypr) => {
      // The sidebar's window as Hyprland lists it once mapped.
      await waitFor(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.getTitle() === 'Atmos Sidebar')), Boolean, 100, 150);
      hypr.clients = [...hypr.clients, hypr.client('0xa7', 'Atmos Sidebar', { at: [1391, 564], size: [290, 600], pinned: true })];
      hypr.send('openwindow>>a7,1,atmos,Atmos Sidebar');
      const sidebar = await sidebarPage(app, page);
      const inDesktop = await page.evaluate(() => !!document.getElementById('settings-drawer'));
      check('the sidebar is a window of its own ("Atmos Sidebar"), not in the desktop window', sidebar !== page && !inDesktop, { inDesktop, own: sidebar !== page });

      current = 'shown';
      await sidebarCall(page, 'closeSidebar');
      await sleep(400);
      let mark = hypr.evals.length;
      await sidebarCall(page, 'openSidebar');
      const shown = { x: SCREEN.width - 290, y: 0, width: 290, height: SCREEN.height - 54 };
      const placedShown = await told(hypr, `${lua.placeWindow('0xa7', shown)}; ${lua.keepWindow('0xa7', shown)}`, mark);
      const kept = await told(hypr, lua.reserved(false, { side: 'right', width: 290 }), mark);
      const fixed = await limits(app);
      check('shown: on its side, from the top to the taskbar, fixed at its size, its width kept clear (Hyprland\'s reserved area)',
        placedShown && kept && fixed?.min.join() === '290,1674' && fixed?.max.join() === '290,1674', { placedShown, kept, fixed, evals: hypr.evals.slice(mark).slice(-4) });
      sidebarAt(hypr, [shown.x, 0], [290, shown.height]);

      current = 'hidden';
      mark = hypr.evals.length;
      await sidebarCall(page, 'closeSidebar');
      const away = { ...shown, y: SCREEN.height + 4000 };
      const placedAway = await told(hypr, lua.placeWindow('0xa7', away), mark);
      const letGo = await told(hypr, lua.reserved(false, null), mark);
      check('hidden: below the screen, its space let go', placedAway && letGo, hypr.evals.slice(mark));
      sidebarAt(hypr, [shown.x, away.y]);

      current = 'fullscreen';
      await sidebarCall(page, 'openSidebar');
      await told(hypr, lua.placeWindow('0xa7', shown), mark);
      sidebarAt(hypr, [shown.x, 0]);
      await sleep(700);
      mark = hypr.evals.length;
      hypr.clients = [...hypr.clients.map(item => ({ ...item, focusHistoryID: 1 })), { ...hypr.client('0xb9', 'A game', { focusHistoryID: 0, fullscreen: 2 }), class: 'steam_app_1', pid: 4242 }];
      hypr.send('openwindow>>b9,1,steam_app_1,A game');
      hypr.send('activewindowv2>>b9');
      hypr.send('fullscreen>>1');
      const underFullscreen = await told(hypr, lua.placeWindow('0xa7', away), mark);
      sidebarAt(hypr, [shown.x, away.y]);
      mark = hypr.evals.length;
      hypr.clients = hypr.clients.filter(item => item.address !== '0xb9').map(item => ({ ...item, focusHistoryID: item.address === '0xa1' ? 0 : 1 }));
      hypr.send('closewindow>>b9');
      hypr.send('activewindowv2>>a1');
      hypr.send('fullscreen>>0');
      const back = await told(hypr, lua.placeWindow('0xa7', shown), mark);
      check('under a fullscreen window it goes below the screen, and comes back after', underFullscreen && back, { underFullscreen, back });
      sidebarAt(hypr, [shown.x, 0]);

      current = 'only a real fullscreen hides it';
      await sleep(800);
      mark = hypr.evals.length;
      const logFrom = hypr.log().length;
      const control = command => fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), `${command}\n`);
      const focus = (address, extra = {}) => {
        hypr.clients = hypr.clients.map(item => ({ ...item, focusHistoryID: item.address === address ? 0 : 1, ...(item.address === address ? extra : {}) }));
        hypr.send(`activewindowv2>>${address.slice(2)}`);
      };
      // An app maximised (Hyprland's maximised is a fullscreen of mode 1).
      hypr.clients = [...hypr.clients.map(item => ({ ...item, focusHistoryID: 1 })), { ...hypr.client('0xc1', 'foot', { focusHistoryID: 0, fullscreen: 1, at: [0, 0], size: [2782, 1674] }), class: 'foot', pid: 4343 }];
      hypr.send('openwindow>>c1,1,foot,foot');
      focus('0xc1');
      hypr.send('fullscreen>>1');
      await sleep(900);
      // Another workspace and back.
      focus('0xc1', { workspace: { id: 2, name: '2' } });
      hypr.send('workspacev2>>2,2');
      await sleep(600);
      hypr.send('workspacev2>>1,1');
      focus('0xa1', {});
      await sleep(600);
      // Alt+Tab: shown, then chosen (the keyboard to foot and back).
      control('switcher-next');
      await sleep(500);
      control('switcher-cancel');
      focus('0xc1', { workspace: { id: 1, name: '1' } });
      await sleep(500);
      focus('0xa1');
      // Task View, opened and closed.
      control('taskview');
      await sleep(700);
      control('taskview-close');
      await sleep(900);
      const sentAway = hypr.evals.slice(mark).filter(text => text.includes(lua.placeWindow('0xa7', away)));
      const saidSince = hypr.log().slice(logFrom);
      check('never hidden for a maximised window, another workspace and back, Alt+Tab or Task View', sentAway.length === 0 && !/sidebar hidden/.test(saidSince), { sentAway: sentAway.length, said: saidSince.split('\n').filter(line => line.includes('[shell] sidebar')) });
      hypr.clients = hypr.clients.filter(item => item.address !== '0xc1');
      hypr.send('closewindow>>c1');
      focus('0xa1');
      await sleep(500);

      current = 'moved away by something else';
      // Atmos places it, and at once something else (hyprland.lua's fullscreen hide, a race) moves it below the screen.
      await sidebarCall(page, 'closeSidebar');
      await told(hypr, lua.placeWindow('0xa7', away), mark);
      sidebarAt(hypr, [shown.x, away.y]);
      await sleep(300);
      mark = hypr.evals.length;
      await sidebarCall(page, 'openSidebar');
      await told(hypr, lua.placeWindow('0xa7', shown), mark);
      sidebarAt(hypr, [shown.x, 0]);
      await sleep(100);
      const before = hypr.evals.length;
      sidebarAt(hypr, [shown.x, away.y]);
      const putBack = await waitFor(async () => hypr.evals.slice(before).some(text => text.includes(lua.placeWindow('0xa7', shown))), Boolean, 30, 100);
      sidebarAt(hypr, [shown.x, 0]);
      await sleep(400);
      const logged = hypr.log().slice(logFrom);
      check('moved away by something else just after Atmos placed it: put back (not held back for good)', putBack, hypr.evals.slice(before));
      check('…every hide and show in the session\'s log, with why (and where it was when put back)',
        /\[shell\] sidebar hidden: closed/.test(logged) && /\[shell\] sidebar shown on the right, 290 wide/.test(logged) && new RegExp(`sidebar placed at ${shown.x},0 .*had it at ${shown.x},${away.y}`).test(logged),
        logged.split('\n').filter(line => line.includes('[shell] sidebar')));

      current = 'closed and opened again, many times';
      // Hyprland's list as it really is (the stand-in applies Atmos's places, unannounced); the model reads it on its own events.
      await sidebarCall(page, 'openSidebar');
      await sleep(600);
      const painted = () => app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Atmos Sidebar');
        if (!win) return null;
        const image = await win.webContents.capturePage();
        const { width, height } = image.getSize();
        const bitmap = image.toBitmap();
        let drawn = 0;
        for (let i = 3; i < bitmap.length; i += 4 * 97) if (bitmap[i] > 0) drawn++;
        return { width, height, drawn, samples: Math.floor(bitmap.length / (4 * 97)) };
      });
      const rounds = [];
      let side = 'right';
      const widths = [290, 360, 420, 290];
      for (let round = 0; round < 30; round++) {
        const width = widths[round % widths.length];
        await sidebarCall(page, 'closeSidebar');
        await sleep([0, 30, 80, 200][round % 4]);
        if (round % 7 === 3) { await sidebarCall(page, 'flipSidebarSide'); side = side === 'right' ? 'left' : 'right'; }
        if (round % 5 === 1) hypr.send('activewindowv2>>a1'); // an event of another kind meanwhile
        await sidebar.evaluate(w => { document.getElementById('settings-drawer').style.width = `${w}px`; }, width);
        await sidebarCall(page, 'openSidebar');
        const expected = { x: side === 'right' ? SCREEN.width - width : 0, y: 0, width, height: SCREEN.height - 54 };
        const state = await waitFor(async () => {
          const client = hypr.clients.find(item => item.address === '0xa7');
          const fixed = await limits(app);
          return { at: client?.at, size: client?.size, min: fixed?.min, max: fixed?.max };
        }, value => value.at?.[0] === expected.x && value.at?.[1] === 0 && value.size?.[0] === width && value.size?.[1] === expected.height && value.min?.join() === `${width},${expected.height}` && value.max?.join() === `${width},${expected.height}`, 30, 100);
        const pixels = await painted();
        const ok = state.at?.[0] === expected.x && state.at?.[1] === 0 && state.size?.[0] === width && state.min?.join() === `${width},${expected.height}` && pixels?.drawn > pixels?.samples * 0.5;
        rounds.push({ round, side, width, ok, at: state.at, size: state.size, min: state.min, drawn: pixels ? `${pixels.drawn}/${pixels.samples}` : null });
      }
      if (side === 'left') await sidebarCall(page, 'flipSidebarSide');
      await sidebar.evaluate(() => { document.getElementById('settings-drawer').style.width = ''; });
      check('closed and opened again 30 times (now and then the other side, other widths, quickly): each time on the screen, at its size (its least and greatest too), and drawn',
        rounds.every(item => item.ok), rounds.filter(item => !item.ok).slice(0, 5));

      current = 'its glass';
      const look = await sidebar.evaluate(() => {
        const drawer = document.getElementById('settings-drawer');
        return { html: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor, drawer: getComputedStyle(drawer).backgroundColor, blur: getComputedStyle(drawer).backdropFilter };
      });
      const taskbarPage = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
      const taskbarLook = await taskbarPage?.evaluate(() => getComputedStyle(document.querySelector('#sidebar-footer.is-taskbar')).backgroundColor).catch(() => null);
      const backgrounds = await app.evaluate(({ BrowserWindow }) => Object.fromEntries(BrowserWindow.getAllWindows().filter(win => ['Atmos Sidebar', 'Atmos Taskbar'].includes(win.getTitle())).map(win => [win.getTitle(), win.getBackgroundColor()])));
      check('its window see-through, as the taskbar\'s: the page clear around the drawer, the drawer the taskbar\'s glass (Hyprland\'s blur behind it, no CSS blur)',
        look.html === 'rgba(0, 0, 0, 0)' && look.body === 'rgba(0, 0, 0, 0)' && /^rgba\(.*, 0\.\d+\)$/.test(look.drawer) && look.drawer === taskbarLook && look.blur === 'none'
        && /^#0{6,8}$/i.test(backgrounds['Atmos Sidebar'] || '') && backgrounds['Atmos Sidebar'] === backgrounds['Atmos Taskbar'],
        { look, taskbarLook, backgrounds });

      current = 'one glass with the taskbar';
      const joinOf = () => taskbarPage.evaluate(() => ({ join: document.documentElement.dataset.sidebarJoin, width: document.documentElement.style.getPropertyValue('--sidebar-join-width'), edge: getComputedStyle(document.querySelector('#sidebar-footer.is-taskbar')).backgroundImage }));
      const joined = await waitFor(joinOf, value => value?.join === 'right');
      const edge = await sidebar.evaluate(() => { const style = getComputedStyle(document.getElementById('settings-drawer')); return { color: style.borderLeftColor, clip: style.backgroundClip, shadow: style.boxShadow }; });
      check('one glass with the taskbar: the taskbar told where it stands on it (no edge drawn there), its inner edge the bare glass and the faint line',
        joined?.join === 'right' && joined.width === '290px' && (joined.edge.match(/gradient/g) || []).length === 2 && edge.color === 'rgba(0, 0, 0, 0)' && edge.clip === 'padding-box' && /inset/.test(edge.shadow),
        { joined, edge });

      // 12 Oct: on the right its edge stopped a device pixel short of the sidebar's line. At 125%, 290 points in
      // from 3072 is 3477.5 pixels, which Hyprland draws from 3478; the sidebar's bare column is that one, its line the next.
      const reach = await taskbarPage.evaluate(() => ({ from: document.documentElement.style.getPropertyValue('--sidebar-join-from'), ratio: window.devicePixelRatio, width: window.innerWidth }));
      check('…on the right, the taskbar\'s edge running on under the sidebar\'s bare column, to its line (as on the left)',
        reach.ratio === 1.25 && reach.width === 3072 && Math.abs(parseFloat(reach.from) * reach.ratio - 3479) < 0.01, reach);

      current = 'the left side';
      mark = hypr.evals.length;
      await sidebarCall(page, 'flipSidebarSide');
      const left = { ...shown, x: 0 };
      const placedLeft = await told(hypr, lua.placeWindow('0xa7', left), mark);
      const keptLeft = await told(hypr, lua.reserved(false, { side: 'left', width: 290 }), mark);
      const joinedLeft = await waitFor(joinOf, value => value?.join === 'left');
      const edgeLeft = await sidebar.evaluate(() => { const style = getComputedStyle(document.getElementById('settings-drawer')); return { color: style.borderRightColor, shadow: style.boxShadow }; });
      await sidebarCall(page, 'flipSidebarSide');
      check('moved to the left: there, its width kept clear on that side; the taskbar told, its edge on its right', placedLeft && keptLeft && joinedLeft?.join === 'left' && edgeLeft.color === 'rgba(0, 0, 0, 0)' && / -1px 0px 0px( 0px)? inset/.test(edgeLeft.shadow),
        { evals: hypr.evals.slice(mark).slice(-4), joinedLeft, edgeLeft });
      sidebarAt(hypr, [shown.x, 0]);

      current = 'its widgets';
      await sidebar.evaluate(() => {
        for (const section of document.querySelectorAll('#settings-drawer .fin-section')) {
          if (/tabs/i.test(section.querySelector('.fin-section-name')?.textContent || '') && !section.classList.contains('open')) section.querySelector('.fin-section-label')?.click();
        }
      });
      const widget = await waitFor(async () => {
        const frame = sidebar.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=sidebar'));
        const rows = frame ? await frame.evaluate(() => document.querySelectorAll('.br-row').length) : 0;
        return rows > 0 ? frame : null;
      }, Boolean, 100, 200);
      const inDesktopFrames = page.frames().some(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=sidebar'));
      const sidebarState = await sidebar.evaluate(() => ({
        sections: [...document.querySelectorAll('#settings-drawer .fin-section')].map(section => `${section.id} ${section.classList.contains('open') ? 'open' : 'shut'} ${section.hidden ? 'hidden' : ''} frames:${section.querySelectorAll('iframe').length}`),
      })).catch(error => error.message);
      check('its widgets work there: Atmos Browser\'s Tabs lists the tabs (its engine in its own window, through Atmos)', !!widget && !inDesktopFrames, { widget: !!widget, inDesktopFrames, sidebarState, frames: sidebar.frames().map(f => f.url().slice(0, 90)) });

      current = 'a widget\'s menu';
      if (widget) await widget.evaluate(async () => { const atmos = (await import('atmos-sdk')).default; void atmos.contextMenu.open(10, 10, [{ id: 'e2e', label: 'A widget row' }]); });
      const menuThere = await waitFor(() => sidebar.evaluate(() => document.querySelector('.ctx-menu-surface')?.textContent.includes('A widget row') ?? false), Boolean, 40, 100);
      const menuInDesktop = await page.evaluate(() => [...document.querySelectorAll('.ctx-menu-surface:not(#ctx-menu)')].some(menu => menu.textContent.includes('A widget row')));
      await sidebar.keyboard.press('Escape');
      check('…a widget\'s menu opens in the sidebar\'s window', menuThere === true && !menuInDesktop, { menuThere, menuInDesktop });

      // A section's own menu (Show in, Dock, its settings): Core's, opened in the desktop page's document until
      // 9 October 2026, so drawn in the desktop window, under every app and at the sidebar's offset from the
      // screen's left. Opened here near the sidebar's left edge, where a flipped menu went past it.
      const sectionMenu = async () => {
        await sidebar.evaluate(() => {
          const section = [...document.querySelectorAll('#settings-drawer .fin-section')].find(item => !item.hidden);
          const box = section.getBoundingClientRect();
          section.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(box.left + 4), clientY: Math.round(box.top + 10) }));
        });
        return waitFor(() => sidebar.evaluate(() => {
          const menu = [...document.querySelectorAll('.ctx-menu-surface')].find(item => item.textContent.includes('Show in'));
          if (!menu) return null;
          const box = menu.getBoundingClientRect();
          return { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), bottom: Math.round(box.bottom), width: innerWidth, height: innerHeight };
        }), Boolean, 40, 100);
      };
      const sectionBox = await sectionMenu();
      const sectionInDesktop = await page.evaluate(() => [...document.querySelectorAll('.ctx-menu-surface:not(#ctx-menu)')].some(menu => menu.textContent.includes('Show in')));
      check('…a section\'s own menu opens in the sidebar\'s window too (on top of apps, beside the section), all of it inside',
        !!sectionBox && !sectionInDesktop && sectionBox.left >= 8 && sectionBox.right <= sectionBox.width - 8 && sectionBox.top >= 8 && sectionBox.bottom <= sectionBox.height - 8,
        { sectionBox, sectionInDesktop });

      current = 'Atmos\'s keys there';
      mark = hypr.evals.length;
      await sidebar.evaluate(() => document.querySelector('#sidebar-footer-settings')?.focus());
      await sidebar.keyboard.press('Control+Shift+Backquote');
      const toggled = await told(hypr, lua.placeWindow('0xa7', away), mark);
      const menuLeftOpen = await sidebar.evaluate(() => [...document.querySelectorAll('.ctx-menu-surface')].some(item => item.textContent.includes('Show in')));
      check('Atmos\'s keys work there: Ctrl+Shift+` hides the sidebar, and the section\'s menu open there with it', toggled && !menuLeftOpen, { evals: hypr.evals.slice(mark).slice(-3), menuLeftOpen });
      await sidebarCall(page, 'openSidebar');

      current = 'its window closed';
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Sidebar')?.close());
      await sleep(1500);
      const again = await waitFor(async () => {
        const next = await sidebarPage(app, page, { timeout: 2000 });
        if (next === page || next === sidebar) return null;
        const frame = next.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=sidebar'));
        return frame && await frame.evaluate(() => document.querySelectorAll('.br-row').length > 0) ? true : null;
      }, Boolean, 40, 250);
      check('its window closed (a key, say): made again, with its widgets', again === true, again);
    });

    current = 'the shell\'s windows off';
    await withAtmos({ shellWindows: false }, async (app, page) => {
      const inDesktop = await page.evaluate(() => !!document.getElementById('settings-drawer'));
      const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.getTitle()));
      check('with the shell\'s windows off: in Atmos\'s one window, as before', inDesktop && !titles.includes('Atmos Sidebar'), { inDesktop, titles });
    });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
