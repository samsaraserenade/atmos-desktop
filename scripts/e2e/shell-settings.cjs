// Settings as an app's window of its own (settings-menu.js, surface-window.js,
// panel-window-host.cjs adopt), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will
// do), against a stand-in Hyprland in this run's own runtime folder, with the
// bundled extensions. No compositor is started and no real Hyprland is reached.
//   - opened, Settings is a window of its own ("Settings", a child window of
//     Atmos's page): Core's title bar (its name and icon, minimise, maximise,
//     close), the glass, resizable down to 760×440; not over the desktop;
//   - placed by Hyprland once it has mapped, on the taskbar with its icon
//     (its menu: Quit alone) and in Alt+Tab;
//   - opened again (the page, the taskbar's gear, rev/settings) while open:
//     the same window, brought forward, on the page asked for;
//   - its title bar's maximise and minimise go through Hyprland;
//   - what it changes applies everywhere at once: Glass Windows off there
//     makes it, the taskbar and a panel's window solid;
//   - an extension's settings page works in it (its frame connected);
//   - Esc in Atmos's window leaves it open; the command bar leaves it open;
//   - closed: it quits (its window and taskbar entry gone), opened again fine;
//   - with the shell's windows off: over Atmos's one window, as before.
// Usage: node scripts/e2e/shell-settings.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-settings'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-settings.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

/** Atmos against a stand-in Hyprland; act(app, page, hypr). */
async function withAtmos({ shellWindows }, act) {
  const { home, env, installRoot } = isolatedEnv('atmos-shell-settings-');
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


const told = (hypr, text, from) => waitFor(async () => hypr.evals.slice(from).some(item => item.includes(text)), Boolean, 40, 100);
const settingsWindows = app => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(win => !win.isDestroyed() && win.getTitle() === 'Settings').map(win => ({ min: win.getMinimumSize(), resizable: win.isResizable() })));
const shellPage = (app, surface) => app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/shell.html?surface=${surface}`));
/** Settings' own window's page (the child window that holds #settings-menu). */
async function settingsPage(app, page, { timeout = 15000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const candidate of app.windows()) {
      if (candidate.isClosed() || candidate === page) continue;
      if (await candidate.evaluate(() => document.documentElement.classList.contains('atmos-surface-settings') && !!document.getElementById('settings-menu')).catch(() => false)) return candidate;
    }
    await sleep(150);
  }
  return null;
}
/** A computed colour's alpha: rgba(…, a), color(srgb … / a), or 1 (rgb(…)). */
const alphaOf = colour => { const match = /^rgba\(.*,\s*([\d.]+)\)$|^color\(.*\/\s*([\d.]+)\)$/.exec(String(colour || '')); return match ? Number(match[1] ?? match[2]) : 1; };
const settingsCall = (page, name, ...args) => page.evaluate(async ([name, args]) => (await import('atmos-core/core/settings-menu.js'))[name](...args), [name, args]);
/** Settings' window as Hyprland would list it once mapped. */
const mapSettings = hypr => {
  hypr.clients = [...hypr.clients.filter(item => item.address !== '0xc5').map(item => ({ ...item, focusHistoryID: 1 })), hypr.client('0xc5', 'Settings', { at: [100, 100], size: [1100, 720], focusHistoryID: 0 })];
  hypr.send('openwindow>>c5,1,atmos,Settings');
  hypr.send('activewindowv2>>c5');
};

(async () => {
  try {
    current = 'the shell\'s windows on';
    await withAtmos({ shellWindows: true }, async (app, page, hypr) => {
      current = 'opened';
      await settingsCall(page, 'openSettingsMenu');
      const own = await settingsPage(app, page);
      mapSettings(hypr);
      const inDesktop = await page.evaluate(() => !!document.getElementById('settings-menu'));
      const look = own ? await own.evaluate(() => ({
        label: document.querySelector('.atmos-surface-titlebar-label')?.textContent,
        icon: !!document.querySelector('.atmos-surface-titlebar-icon svg'),
        buttons: [...document.querySelectorAll('.atmos-surface-titlebar-buttons button')].map(button => button.dataset.action),
        open: document.getElementById('settings-menu')?.classList.contains('open'),
        backdrop: getComputedStyle(document.getElementById('settings-menu-backdrop')).display,
        // The glass: its title bar and page list the interface's, its pages the panels' (the window itself clear).
        glass: getComputedStyle(document.body).backgroundColor,
        titlebar: getComputedStyle(document.querySelector('.atmos-surface-titlebar')).backgroundColor,
        rail: getComputedStyle(document.querySelector('.sm-sidebar')).backgroundColor,
        pages: getComputedStyle(document.querySelector('.sm-main')).backgroundColor,
        opacities: [getComputedStyle(document.documentElement).getPropertyValue('--shell-opacity').trim(), getComputedStyle(document.documentElement).getPropertyValue('--default-panel-opacity').trim()],
        nav: document.querySelectorAll('.sm-nav-item').length,
      })) : null;
      const made = await settingsWindows(app);
      check('opened: a window of its own ("Settings"), not over the desktop window; Core\'s title bar (its name and icon, minimise, maximise, close); the glass (title bar and page list at Interface Opacity, the pages at Panel Opacity); resizable down to 760×440',
        !!own && !inDesktop && look?.label === 'Settings' && look.icon && JSON.stringify(look.buttons) === JSON.stringify(['minimise', 'maximise', 'close']) && look.open && look.backdrop === 'none'
        && look.glass === 'rgba(0, 0, 0, 0)' && alphaOf(look.titlebar) === Number(look.opacities[0]) && alphaOf(look.rail) === Number(look.opacities[0])
        && Math.abs(alphaOf(look.pages) - Number(look.opacities[1])) < 0.011 && look.nav > 3 && made.length === 1 && made[0].min.join() === '760,440' && made[0].resizable,
        { own: !!own, inDesktop, look, made });
      await own?.screenshot({ path: path.join(out, 'settings-window.png') }).catch(() => {});

      current = 'placed, the taskbar, Alt+Tab';
      const placed = await told(hypr, 'hl.dsp.window.move', 0) && hypr.evals.some(item => item.includes("'0xc5'") || item.includes('"0xc5"') || item.includes('0xc5'));
      const taskbar = shellPage(app, 'taskbar');
      const onTaskbar = await waitFor(() => taskbar.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => ({ id: entry.dataset.id, label: entry.getAttribute('aria-label'), icon: !!entry.querySelector('img') }))), list => list.some?.(entry => entry.label === 'Settings'));
      check('placed by Hyprland once it has mapped; on the taskbar with its icon', placed && onTaskbar.some?.(entry => entry.label === 'Settings' && entry.icon), { onTaskbar, evals: hypr.evals.filter(item => item.includes('0xc5')).slice(0, 3) });
      fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), 'switcher-next\n');
      const switcher = shellPage(app, 'switcher');
      const listed = await waitFor(() => switcher.evaluate(() => [...document.querySelectorAll('.switcher-entry-label')].map(element => element.textContent)), list => list.includes?.('Settings'));
      fs.writeFileSync(path.join(hypr.runtime, 'atmos', 'control'), 'switcher-cancel\n');
      check('…and in Alt+Tab', listed.includes?.('Settings'), listed);

      current = 'opened again';
      let mark = hypr.evals.length;
      await settingsCall(page, 'openSettingsPage', 'appearance');
      const focused = await told(hypr, '0xc5', mark);
      await sleep(400);
      const once = (await settingsWindows(app)).length;
      const onAppearance = await own.evaluate(() => document.querySelector('.sm-nav-item.active')?.textContent.trim() || '');
      check('opened again while it\'s open (rev/settings appearance): the same window, brought forward, on the page asked for', focused && once === 1 && /Appearance/.test(onAppearance), { focused, once, onAppearance, evals: hypr.evals.slice(mark) });
      mark = hypr.evals.length;
      await taskbar.click('#sidebar-footer-settings');
      const gear = await told(hypr, '0xc5', mark);
      await sleep(400);
      check('…the taskbar\'s gear too: brought forward, no second window', gear && (await settingsWindows(app)).length === 1, hypr.evals.slice(mark));

      current = 'its title bar';
      mark = hypr.evals.length;
      await own.click('.atmos-surface-titlebar-buttons [data-action="maximise"]');
      const maximised = await told(hypr, lua.maximiseWindow('0xc5'), mark);
      await own.click('.atmos-surface-titlebar-buttons [data-action="minimise"]');
      const minimised = await told(hypr, lua.toWorkspace('0xc5', 'minimised'), mark);
      check('its title bar: maximise (Atmos\'s, through Hyprland) and minimise', maximised && minimised, hypr.evals.slice(mark));

      current = 'applied everywhere';
      const glassOf = async target => target.evaluate(() => document.documentElement.dataset.glass || null).catch(() => null);
      await own.evaluate(() => { const toggle = document.querySelector('#app-glass-windows'); toggle.checked = false; toggle.dispatchEvent(new Event('change', { bubbles: true })); });
      const solid = await waitFor(async () => [await glassOf(own), await glassOf(taskbar)], ([settings, bar]) => settings === 'off' && bar === 'off', 40, 150);
      const solidBody = await own.evaluate(() => getComputedStyle(document.body).backgroundColor);
      await own.evaluate(() => { const toggle = document.querySelector('#app-glass-windows'); toggle.checked = true; toggle.dispatchEvent(new Event('change', { bubbles: true })); });
      const glassAgain = await waitFor(async () => [await glassOf(own), await glassOf(taskbar)], ([settings, bar]) => settings === 'on' && bar === 'on', 40, 150);
      check('what it changes applies everywhere at once: Glass Windows off there makes it and the taskbar solid, and on again',
        solid?.[0] === 'off' && solid[1] === 'off' && /^rgb\(/.test(solidBody) && glassAgain?.[0] === 'on' && glassAgain[1] === 'on', { solid, solidBody, glassAgain });

      current = 'an extension\'s settings page';
      // (Atmos Browser's were the example until its settings moved to its new tab: now Location's, on Appearance.)
      await settingsCall(page, 'openSettingsPage', 'appearance');
      const frame = await waitFor(async () => {
        const found = own.frames().find(f => f.url().includes('ext=service%3Alocation') && f.url().includes('surface=settings'));
        return found ? await found.evaluate(() => document.body.innerText.trim().length).catch(() => 0) : 0;
      }, length => length > 0, 80, 200);
      check('an extension\'s settings work in it (Location\'s, on Appearance: its frame connected and drawn)', frame > 0, { frame, frames: own.frames().map(f => f.url()).slice(0, 6) });

      current = 'Esc and the command bar';
      await page.keyboard.press('Escape');
      await page.evaluate(async () => (await import('atmos-core/core/command-bar.js')).openCommandBar?.());
      await sleep(500);
      await page.evaluate(async () => (await import('atmos-core/core/command-bar.js')).closeBar());
      check('Esc in Atmos\'s window and the command bar leave it open', (await settingsWindows(app)).length === 1 && await settingsCall(page, 'isSettingsMenuOpen'), null);

      current = 'closed';
      await own.click('.atmos-surface-titlebar-buttons [data-action="close"]');
      const gone = await waitFor(() => settingsWindows(app), list => list.length === 0);
      hypr.clients = hypr.clients.filter(item => item.address !== '0xc5');
      hypr.send('closewindow>>c5');
      const back = await page.evaluate(() => { const menu = document.getElementById('settings-menu'); return menu ? { open: menu.classList.contains('open'), frames: menu.querySelectorAll('iframe').length } : null; });
      const offTaskbar = await waitFor(() => taskbar.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => entry.getAttribute('aria-label'))), list => Array.isArray(list) && !list.includes('Settings'));
      const isOpen = await settingsCall(page, 'isSettingsMenuOpen');
      check('closed: it quits (its window and taskbar entry gone; its element back in Atmos\'s page, closed, its frames ended)',
        gone.length === 0 && back && !back.open && back.frames === 0 && !offTaskbar.includes?.('Settings') && isOpen === false, { gone, back, offTaskbar, isOpen });
      await settingsCall(page, 'openSettingsMenu');
      const again = await settingsPage(app, page);
      check('…and opens again as a window of its own', !!again && (await settingsWindows(app)).length === 1 && !(await page.evaluate(() => !!document.getElementById('settings-menu'))), null);
    });

    current = 'the shell\'s windows off';
    await withAtmos({ shellWindows: false }, async (app, page) => {
      await settingsCall(page, 'openSettingsMenu');
      await sleep(600);
      const overlay = await page.evaluate(() => document.getElementById('settings-menu')?.classList.contains('open') === true);
      check('with the shell\'s windows off: over Atmos\'s one window, as before', overlay && (await settingsWindows(app)).length === 0, { overlay });
    });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, String(error.stack || error));
  }
  const names = Object.keys(checks);
  const passed = names.filter(name => checks[name]).length;
  console.log(JSON.stringify({ passed, total: names.length, failed: names.filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === names.length ? 0 : 1);
})();
