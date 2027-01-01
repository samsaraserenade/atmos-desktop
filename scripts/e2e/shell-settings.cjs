// Settings as an app's window of its own (settings-menu.js, surface-window.js,
// panel-window-host.cjs adopt), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will
// do), against a stand-in Hyprland in this run's own runtime folder, with the
// bundled plugins. No compositor is started and no real Hyprland is reached.
//   - opened, Settings is a window of its own ("Settings", a child window of
//     Atmos's page): Core's title bar (its name and icon, minimise, maximise,
//     close), the glass, resizable down to 760×440; not over the desktop;
//   - placed by Hyprland once it has mapped, on the taskbar with its icon
//     (its menu: Quit alone) and in Alt+Tab;
//   - opened again (the page, settings) while open:
//     the same window, brought forward, on the page asked for;
//   - its title bar's maximise and minimise go through Hyprland;
//   - what it changes applies everywhere at once: the look's Glass at all
//     opacity there makes it and the taskbar solid;
//   - Appearance there: the Theme and the wallpaper, then Bars and
//     Windows (each Opacity and Tint); what one thing has otherwise (a shadow
//     made on the taskbar, on an app) told to Hyprland, not listed there;
//   - a plugin's settings page works in it (its frame connected);
//   - Esc in Atmos's window leaves it open; the command bar leaves it open;
//   - closed: it quits (its window and taskbar entry gone), opened again fine;
//   - with the shell's windows off: over Atmos's one window, as before.
// Usage: node scripts/e2e/shell-settings.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalPluginsRoot } = require('./isolate.cjs');
// Location isn't part of the shell (28 Oct: an optional service): where it isn't here, its settings window is left out.
const EXTENSIONS = optionalPluginsRoot();
const LOCATION = fs.existsSync(path.join(EXTENSIONS, 'services', 'location', 'extension.json'));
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
    args: [repo, `--extensions-root=${EXTENSIONS}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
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
const settingsCall = (page, name, ...args) => page.evaluate(async ([name, args]) => (await import('atmos-core/settings/settings-menu.js'))[name](...args), [name, args]);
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
        pages: getComputedStyle(document.querySelector('#sm-main')).backgroundColor,
        opacities: [getComputedStyle(document.documentElement).getPropertyValue('--shell-opacity').trim(), getComputedStyle(document.documentElement).getPropertyValue('--default-panel-opacity').trim()],
        nav: document.querySelectorAll('.sm-nav-item').length,
      })) : null;
      const made = await settingsWindows(app);
      check('opened: a window of its own ("Settings"), not over the desktop window; Core\'s title bar (its name and icon, minimise, maximise, close); the glass (its title bar the Bars\', its page list and pages the Windows\'); resizable down to 760×440',
        !!own && !inDesktop && look?.label === 'Settings' && look.icon && JSON.stringify(look.buttons) === JSON.stringify(['minimise', 'maximise', 'close']) && look.open && look.backdrop === 'none'
        && look.glass === 'rgba(0, 0, 0, 0)' && alphaOf(look.titlebar) === Number(look.opacities[0]) && Math.abs(alphaOf(look.rail) - Number(look.opacities[1])) < 0.011
        && Math.abs(alphaOf(look.pages) - Number(look.opacities[1])) < 0.011 && look.nav > 3 && made.length === 1 && made[0].min.join() === '760,440' && made[0].resizable,
        { own: !!own, inDesktop, look, made });
      await own?.screenshot({ path: path.join(out, 'settings-window.png') }).catch(() => {});

      current = 'placed, the taskbar, Alt+Tab';
      const placed = await told(hypr, 'hl.dsp.window.move', 0) && hypr.evals.some(item => item.includes("'0xc5'") || item.includes('"0xc5"') || item.includes('0xc5'));
      const taskbar = shellPage(app, 'taskbar');
      const onTaskbar = await waitFor(() => taskbar.evaluate(() => [...document.querySelectorAll('.taskbar-entry[data-kind="app"]')].map(entry => ({ id: entry.dataset.id, label: entry.getAttribute('aria-label'), icon: !!entry.querySelector('.atmos-extension-icon[style*="data:image/"]') }))), list => list.some?.(entry => entry.label === 'Settings' && entry.icon));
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
      check('opened again while it\'s open (settings appearance): the same window, brought forward, on the page asked for', focused && once === 1 && /Appearance/.test(onAppearance), { focused, once, onAppearance, evals: hypr.evals.slice(mark) });

      current = 'its title bar';
      mark = hypr.evals.length;
      await own.click('.atmos-surface-titlebar-buttons [data-action="maximise"]');
      const maximised = await told(hypr, lua.maximiseWindow('0xc5'), mark);
      await own.click('.atmos-surface-titlebar-buttons [data-action="minimise"]');
      const minimised = await told(hypr, lua.toWorkspace('0xc5', 'minimised'), mark);
      check('its title bar: maximise (Atmos\'s, through Hyprland) and minimise', maximised && minimised, hypr.evals.slice(mark));

      current = 'applied everywhere';
      // Settings → Appearance (Bars and Windows): Windows and Bars at 100, the taskbar and Settings both
      // solid at once; back as they were, glass again.
      const opacities = async () => [
        await own.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--default-panel-opacity').trim()).catch(() => null),
        await taskbar.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--taskbar-opacity').trim()).catch(() => null),
      ];
      const glassTo = (key, value) => own.evaluate(([key, to]) => {
        const slider = document.querySelector(`#sm-pages #app-${key}-opacity`);
        const was = slider.value;
        slider.value = String(to ?? was);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        return was;
      }, [key, value]);
      const before = await opacities();
      const was = { windows: await glassTo('windows', 100), bars: await glassTo('bars', 100) };
      const solid = await waitFor(opacities, ([settings, bar]) => Number(settings) === 1 && Number(bar) === 1, 40, 150);
      await glassTo('windows', Number(was.windows));
      await glassTo('bars', Number(was.bars));
      const glassAgain = await waitFor(opacities, ([settings, bar]) => Number(settings) === Number(was.windows) / 100 && Number(bar) === Number(was.bars) / 100, 40, 150);
      check('what it changes applies everywhere at once: Windows and Bars at 100 there make Settings and the taskbar solid, and back (90, 50: what Atmos comes with), glass',
        before.every(value => Number(value) < 1) && was.windows === '90' && was.bars === '50' && !!solid && !!glassAgain, { before, solid, glassAgain, was });

      if (LOCATION) {
        current = 'a plugin\'s settings page';
        // A plugin's
        // settings are its own window's. Location has no panel: its card's Settings (on its page in the store,
        // 6 Dec) opens a window for them alone.
        await settingsCall(page, 'openPluginCard', 'service', 'location');
        const settingsButton = await waitFor(() => own.evaluate(() => !!document.querySelector('.sm-extension-card[data-key="service:location"] [data-extension-settings]')), Boolean, 60, 200);
        await own.click('.sm-extension-card[data-key="service:location"] [data-extension-settings]');
        const locationWindow = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=settings%3Aservice-location')) || null;
        const frame = await waitFor(async () => {
          const found = locationWindow()?.frames().find(f => f.url().includes('ext=service%3Alocation') && f.url().includes('surface=settings'));
          return found ? await found.evaluate(() => document.body.innerText.trim().length).catch(() => 0) : 0;
        }, length => length > 0, 80, 200);
        const windowSeen = await locationWindow()?.evaluate(() => ({ title: document.title, gear: !!document.querySelector('[data-settings]'), sheet: !!document.querySelector('.panel-settings') })).catch(() => null);
        const inSettings = await own.evaluate(() => !!document.querySelector('#sm-pages iframe[src*="ext=service%3Alocation"], .sm-extension-settings iframe'));
        check('a plugin with no window: its card\'s Settings opens a window for its settings alone ("Location settings", its frame drawn there, no ⚙), never in Settings',
          settingsButton && frame > 0 && windowSeen?.title === 'Location settings' && windowSeen.sheet && !windowSeen.gear && !inSettings, { settingsButton, frame, windowSeen, inSettings });
        await locationWindow()?.screenshot({ path: path.join(out, 'location-settings.png') }).catch(() => {});
        await settingsCall(page, 'openSettingsPage', 'appearance');

      }
      current = 'Appearance in its window';
      // 29 Oct: its heading; on the left the Theme and the wallpaper's; on the right Bars and Windows, each Opacity
      // and Tint (Windows its Corners too); nothing listed of what one thing has otherwise (its inspector's), no
      // plugin's, no Display page.
      const appearanceSeen = await own.evaluate(() => {
        const page = document.querySelector('#sm-pages [data-page="__appearance__"]');
        const headings = column => [...column.querySelectorAll(':scope > .sa-section > .sa-heading')].map(heading => heading.textContent.trim());
        const columns = [...page.querySelectorAll('.sm-look > .sm-look-column')];
        return {
          heading: page.querySelector('.sm-page-title')?.textContent.trim(),
          columns: columns.map(headings),
          rows: Object.fromEntries([...page.querySelectorAll('.sa-section[data-card]')].map(section => [section.dataset.card, [...section.querySelectorAll('.sa-row > .sa-label')].map(label => label.textContent.trim())])),
          mode: [...page.querySelectorAll('#app-mode button')].map(button => `${button.dataset.value}${button.classList.contains('active') ? '*' : ''}`),
          extensions: [...page.querySelectorAll('.sm-appearance-contribution')].map(card => card.dataset.card),
          exceptions: !!document.querySelector('[data-section="exceptions"], [data-exception]'),
          display: [...document.querySelectorAll('#settings-menu-panel .sm-nav-label')].map(label => label.textContent.trim()).includes('Display'),
        };
      });
      check('Appearance in its window: its heading; on the left the Theme (Mode, Font, Accent, Positive, Negative, Blur) and the wallpaper\'s; on the right Bars and Windows (Opacity, Tint, Shadow; Windows its Edge light and Corners); nothing listed of one thing\'s own, no Display page',
        appearanceSeen.heading === 'Appearance' && JSON.stringify(appearanceSeen.columns) === JSON.stringify([['Theme', 'Wallpaper'], ['Bars', 'Windows']])
        && appearanceSeen.rows.theme?.join() === 'Mode,Font,Accent,Positive,Negative,Blur' && appearanceSeen.rows.bars?.join() === 'Opacity,Tint,Shadow'
        && appearanceSeen.rows.windows?.join() === 'Edge light,Opacity,Tint,Corners,Shadow'
        && appearanceSeen.mode.join() === 'dark*,light,amoled' && appearanceSeen.extensions.join() === 'contribution:wallpaper'
        && !appearanceSeen.exceptions && !appearanceSeen.display, appearanceSeen);
      await own.screenshot({ path: path.join(out, 'settings-appearance.png') }).catch(() => {});

      current = 'Backdrop Shadow on the taskbar';
      // Made on the taskbar (its inspector's switch: the same call): Hyprland told by role (hyprland.lua
      // atmosShadow); off again the same way.
      let shadowMark = hypr.evals.length;
      await page.evaluate(async () => { const look = await import('atmos-core/theme/appearance.js'); look.setShadowTargets([...look.getShadowTargets(), 'taskbar']); });
      const shadowOn = await told(hypr, 'atmosShadow.set({ taskbar = true }, {})', shadowMark);
      check('Backdrop Shadow on the taskbar: Hyprland told by role', shadowOn, hypr.evals.slice(shadowMark));
      shadowMark = hypr.evals.length;
      await page.evaluate(async () => { const look = await import('atmos-core/theme/appearance.js'); look.setShadowTargets(look.getShadowTargets().filter(id => id !== 'taskbar')); });
      const shadowOff = await told(hypr, 'atmosShadow.set({ taskbar = false }, {})', shadowMark);
      check('…off again: Hyprland told', shadowOff, hypr.evals.slice(shadowMark));

      current = 'every window\'s shadow';
      // Appearance → Windows → Shadow (29 Oct): every window that isn't one of the shell's, Hyprland told; off again.
      shadowMark = hypr.evals.length;
      await own.click('#sm-pages #app-windows-shadow');
      const everyOn = await told(hypr, 'atmosShadow.set({ taskbar = false }, {}, true)', shadowMark);
      const markOn = hypr.evals.length;
      await own.click('#sm-pages #app-windows-shadow');
      const everyOff = await told(hypr, 'atmosShadow.set({ taskbar = false }, {})', markOn);
      check('Appearance → Windows → Shadow: every window\'s, Hyprland told; off again', everyOn && everyOff, hypr.evals.slice(shadowMark));

      current = 'Backdrop Shadow on an app';
      // An app opens (another process's window): the shadow on it, Hyprland told its class; off again.
      hypr.clients = [...hypr.clients, hypr.client('0xd1', 'Notes', { class: 'org.example.Notes', pid: 4242, size: [800, 600] })];
      hypr.send('openwindow>>d1,1,org.example.Notes,Notes');
      shadowMark = hypr.evals.length;
      await page.evaluate(async () => { const look = await import('atmos-core/theme/appearance.js'); look.setShadowTargets([...look.getShadowTargets(), 'app:org.example.Notes']); });
      const toApp = await told(hypr, "['org.example.Notes'] = true", shadowMark);
      check('an app open: Backdrop Shadow on it, Hyprland told its class', toApp, hypr.evals.slice(shadowMark));
      shadowMark = hypr.evals.length;
      await page.evaluate(async () => { const look = await import('atmos-core/theme/appearance.js'); look.setShadowTargets(look.getShadowTargets().filter(id => id !== 'app:org.example.Notes')); });
      const undone = await told(hypr, 'atmosShadow.set({ taskbar = false }, {})', shadowMark);
      check('…off it again, Hyprland told', undone, hypr.evals.slice(shadowMark));

      current = 'Esc and the command bar';
      await page.keyboard.press('Escape');
      await page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).openCommandBar?.());
      await sleep(500);
      await page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).closeBar());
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

      current = 'a reload';
      await settingsCall(page, 'openSettingsPage', 'desktop');
      await sleep(300);
      await page.evaluate(() => { window.beforeReload = true; window.atmosCore.reloadAtmos(); });
      await page.waitForFunction(() => window.__atmosBootComplete === true && !window.beforeReload, null, { timeout: 30000 });
      const fresh = await settingsPage(app, page);
      const only = (await settingsWindows(app)).length;
      const on = await fresh?.evaluate(() => document.querySelector('.sm-nav-item.active')?.textContent.trim());
      await fresh?.click('.atmos-surface-titlebar-buttons [data-action="close"]');
      const closes = await waitFor(() => settingsWindows(app), list => list.length === 0);
      check('Atmos reloaded with Settings open: one Settings, the new page\'s, on the same page, and its close button closes it',
        !!fresh && fresh !== again && only === 1 && on === 'Desktop' && closes.length === 0, { fresh: !!fresh, same: fresh === again, only, on, closes });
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
