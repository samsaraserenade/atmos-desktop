// Atmos's own keys whichever window has the keyboard (window-keys.js):
// each shortcut Settings → Keyboard
// shortcuts lists, pressed from inside a panel's own window, in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will
// do), against a stand-in Hyprland in this run's own runtime folder, with the
// bundled extensions. No compositor is started and no real Hyprland is reached.
//   from inside Finance's panel (its frame has the keyboard):
//   - Alt+\ opens the command bar, and again closes it;
//   - Ctrl+` opens Settings (its own window; the desktop window not brought over the apps), and closes it;
//   - Ctrl+Shift+` shows the sidebar, and hides it;
//   - Alt+` held shows Alt+Tab's switcher, Alt up chooses;
//   - Space (outside a field) is the window's own: it reaches nothing of Now
//     Playing's (Atmos's Space for whatever plays went in Now Playing 1.3.0);
//   - Ctrl+R reloads the panel's frame, and nothing else;
//   - Esc closes a menu the panel opened;
//   from inside the Terminal (its shell has the keyboard):
//   - Alt+\, Ctrl+`, Ctrl+Shift+` the same; Ctrl+R stays the shell's;
//   from the command bar's own window: Alt+\ closes it.
// Usage: node scripts/e2e/shell-keys.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-keys'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-keys.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 50, every = 120) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

(async () => {
  const { home, env } = isolatedEnv('atmos-shell-keys-');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [] };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) hypr.evals.push(request.slice(6));
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 },
      { address: '0xc3', mapped: true, hidden: false, at: [100, 100], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true, class: 'foot', title: 'foot', pid: 778, pinned: false, fullscreen: 0, focusHistoryID: 1 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    const desktop = fn => page.evaluate(fn);
    const barOpen = () => desktop(async () => (await import('atmos-core/core/command-bar.js')).isCommandBarOpen());
    const settingsOpen = () => desktop(async () => (await import('atmos-core/core/settings-menu.js')).isSettingsMenuOpen());
    const sidebarShown = () => desktop(async () => (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().getElementById('settings-drawer').classList.contains('open'));
    const background = app.windows().find(w => w.url().startsWith('atmos-app://local/background.html'));
    const said = [];
    background?.on('console', message => said.push(message.text()));

    const panelPage = async id => {
      for (let i = 0; i < 100; i++) {
        const found = app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${id}`));
        if (found && await found.evaluate(() => window.__atmosPanelReady === true).catch(() => false)) return found;
        await sleep(100);
      }
      return null;
    };

    current = 'Finance\'s window';
    const financeId = await desktop(async () => (await import('atmos-core/core/panel-registry.js')).listPanelPlugins().find(panel => panel.label === 'Finance')?.id ?? null);
    await desktop(async () => (await import('atmos-core/core/sidebar-shell.js')).closeSidebar());
    await page.evaluate(id => import('atmos-core/core/panel-registry.js').then(registry => registry.activatePanelPlugin(id)), financeId);
    const finance = await panelPage(financeId);
    let frame = null;
    for (let i = 0; i < 100 && finance && !frame; i++) { frame = finance.frames().find(item => item.url().includes('plugin%3Afinance&surface=panel')); if (!frame) await sleep(100); }
    await waitFor(() => frame.evaluate(() => document.readyState), state => state === 'complete');
    await sleep(1500);
    // The keyboard in the panel's frame, outside any field.
    const intoFrame = async () => {
      await finance.bringToFront().catch(() => {});
      await finance.evaluate(() => document.querySelector('iframe')?.focus());
      await frame.evaluate(() => { document.activeElement?.blur?.(); document.body.tabIndex = -1; document.body.focus(); });
    };

    current = 'Alt+\\ from Finance';
    await intoFrame();
    await finance.keyboard.press('Alt+Backslash');
    const barShown = await waitFor(barOpen, Boolean);
    await desktop(async () => (await import('atmos-core/core/command-bar.js')).closeBar({ focus: 'none' }));
    await waitFor(barOpen, value => value === false);
    await intoFrame();
    await finance.keyboard.press('Alt+Backslash');
    const barAgain = await waitFor(barOpen, Boolean);
    check('Alt+\\ in Finance\'s window opens the command bar', barShown === true && barAgain === true, { barShown, barAgain });

    current = 'Alt+\\ in the command bar\'s window';
    const barWindow = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=bar'));
    await barWindow.evaluate(() => document.querySelector('input')?.focus());
    await barWindow.keyboard.press('Alt+Backslash');
    const barClosed = await waitFor(barOpen, value => value === false);
    check('…and Alt+\\ in the command bar\'s own window closes it', barClosed === false, barClosed);

    current = 'Ctrl+` from Finance';
    await intoFrame();
    let mark = hypr.evals.length;
    await finance.keyboard.press('Control+Backquote');
    const settings = await waitFor(settingsOpen, Boolean);
    const raised = hypr.evals.slice(mark).some(text => text.includes("c.address == '0xa1'") && text.includes('focus'));
    await intoFrame();
    await finance.keyboard.press('Control+Backquote');
    const settingsShut = await waitFor(settingsOpen, value => value === false);
    check('Ctrl+` in Finance\'s window opens Settings, the desktop window not brought over the apps; again, closes it', settings === true && !raised && settingsShut === false, { settings, raised, settingsShut, evals: hypr.evals.slice(mark) });

    current = 'Ctrl+Shift+` from Finance';
    await intoFrame();
    await finance.keyboard.press('Control+Shift+Backquote');
    const sidebar = await waitFor(sidebarShown, Boolean);
    await intoFrame();
    await finance.keyboard.press('Control+Shift+Backquote');
    const sidebarGone = await waitFor(sidebarShown, value => value === false);
    check('Ctrl+Shift+` in Finance\'s window shows the sidebar, and hides it', sidebar === true && sidebarGone === false, { sidebar, sidebarGone });

    current = 'Alt+` from Finance';
    const switcher = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=switcher'));
    await intoFrame();
    await finance.keyboard.down('Alt');
    await finance.keyboard.press('Backquote');
    const held = await waitFor(() => switcher.evaluate(() => document.documentElement.dataset.switcher || null), mode => mode === 'hold');
    const lit = await switcher.evaluate(() => document.querySelector('.switcher-entry.active .switcher-entry-label')?.textContent ?? null);
    mark = hypr.evals.length;
    await finance.keyboard.up('Alt');
    const chosen = await waitFor(() => switcher.evaluate(() => document.documentElement.dataset.switcher || null), mode => mode === null);
    // What was lit is chosen: a window comes to the front, or a panel of Atmos's shows in its window.
    const showing = await waitFor(() => desktop(async () => {
      const registry = await import('atmos-core/core/panel-registry.js');
      return registry.listPanelPlugins().find(panel => panel.id === registry.getActivePanelPluginId())?.label ?? null;
    }), label => label === lit, 30);
    const focused = hypr.evals.slice(mark).some(text => text.includes('hl.dsp.focus'));
    check('Alt+` held in Finance\'s window shows Alt+Tab\'s switcher; Alt up chooses what\'s lit', held === 'hold' && chosen === null && (showing === lit || focused), { held, lit, showing, chosen, evals: hypr.evals.slice(mark) });

    current = 'Space from Finance';
    await intoFrame();
    said.length = 0;
    await finance.keyboard.press('Space');
    await sleep(1500);
    check('Space in Finance\'s window (outside a field) reaches nothing of Now Playing\'s', !said.some(text => /now-playing/.test(text)), said);

    current = 'Esc from Finance';
    void frame.evaluate(async () => (await import('atmos-sdk')).default.contextMenu.open(40, 40, [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }]));
    const menu = await waitFor(() => finance.evaluate(() => !!document.querySelector('.ctx-menu-surface.visible')), Boolean);
    await finance.evaluate(() => document.querySelector('iframe')?.focus());
    await finance.keyboard.press('Escape');
    const menuGone = await waitFor(() => finance.evaluate(() => !!document.querySelector('.ctx-menu-surface.visible')), value => value === false);
    check('Esc closes a menu Finance\'s panel opened in its window', menu === true && menuGone === false, { menu, menuGone });

    current = 'Ctrl+R from Finance';
    await frame.evaluate(() => { window.__e2eMarker = 1; });
    const titlebarBefore = await finance.evaluate(() => { window.__e2ePage = 1; return true; });
    await intoFrame();
    // As the keyboard sends it (Electron's input, which main's own handling sees; a page's injected key it doesn't).
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Finance');
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers: ['control'] });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'R', modifiers: ['control'] });
    });
    let reloaded = null;
    for (let i = 0; i < 60; i++) {
      frame = finance.frames().find(item => item.url().includes('plugin%3Afinance&surface=panel'));
      reloaded = await frame?.evaluate(() => window.__e2eMarker === undefined && document.readyState === 'complete').catch(() => null);
      if (reloaded) break;
      await sleep(150);
    }
    const pageKept = await finance.evaluate(() => window.__e2ePage === 1);
    check('Ctrl+R in Finance\'s window reloads its panel\'s frame, and only that', titlebarBefore && reloaded === true && pageKept === true, { reloaded, pageKept });

    current = 'the Terminal';
    await desktop(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('terminal'));
    const terminal = await panelPage('terminal');
    await waitFor(() => terminal.evaluate(() => !!document.querySelector('.terminal-view .xterm-helper-textarea')), Boolean);
    const intoShell = async () => {
      await terminal.bringToFront().catch(() => {});
      await terminal.evaluate(() => document.querySelector('.terminal-view:not([hidden]) .xterm-helper-textarea')?.focus());
    };
    await sleep(800);
    await terminal.evaluate(() => { window.__e2ePage = 1; });
    await intoShell();
    await terminal.keyboard.press('Alt+Backslash');
    const tBar = await waitFor(barOpen, Boolean);
    await desktop(async () => (await import('atmos-core/core/command-bar.js')).closeBar({ focus: 'none' }));
    await intoShell();
    await terminal.keyboard.press('Control+Backquote');
    const tSettings = await waitFor(settingsOpen, Boolean);
    await desktop(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());
    await intoShell();
    await terminal.keyboard.press('Control+Shift+Backquote');
    const tSidebar = await waitFor(sidebarShown, Boolean);
    await intoShell();
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Terminal');
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers: ['control'] });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'R', modifiers: ['control'] });
    });
    await sleep(800);
    const tKept = await terminal.evaluate(() => window.__e2ePage === 1).catch(() => false);
    check('in the Terminal\'s window: Alt+\\, Ctrl+` and Ctrl+Shift+` as everywhere; Ctrl+R stays the shell\'s',
      tBar === true && tSettings === true && tSidebar === true && tKept === true, { tBar, tSettings, tSidebar, tKept });
    await finance.screenshot({ path: path.join(out, 'finance.png') }).catch(() => {});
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
