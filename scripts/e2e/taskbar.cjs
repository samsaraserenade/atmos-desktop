// The Atmos session's desktop (js/boot/session.js, taskbar.js), on a Wayland
// display, with the bundled extensions (Atmos Browser opens): in the
// session no window header (no #titlebar, nothing with
// -webkit-app-region: drag, the top strip a panel's own) and Atmos
// Browser's room for one gone (--br-top 0); outside it, as an app, the
// header, its drag area and the room as before. Screenshots of both.
// Usage: node scripts/e2e/taskbar.cjs [outDir]   (on a Wayland display; see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'taskbar'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('taskbar.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => {
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } }, null, 2));
  process.exit(3);
}, 240000).unref();

/** Start Atmos (in the session or not), with the bundled extensions; `act(page, app)`, then quit. */
async function withAtmos(session, act) {
  const { home, env, installRoot } = isolatedEnv(`atmos-taskbar-${session ? 'session' : 'app'}-`);
  pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
  const runtime = path.join(home, 'run');
  fs.mkdirSync(runtime, { mode: 0o700 });
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...(session ? { ATMOS_SESSION: '1' } : {}), XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: '' },
  });
  // Its process, taken now: a test that quits Atmos (rev/logout) closes the connection first.
  const child = app.process();
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  try {
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    await act(page, app);
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
}

/** The header's state: the element, anything that drags the window, what's at the top strip, Browser's --br-top. */
async function header(page) {
  // Atmos Browser's panel (its sidebar widgets are frames of it too).
  const browser = page.frames().find(frame => /plugin%3Abrowser&surface=panel/.test(frame.url()));
  for (let i = 0; i < 50 && !(await browser?.evaluate(() => !!document.querySelector('.br-chrome')).catch(() => false)); i++) await sleep(200);
  const brTop = await browser?.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--br-top').trim()).catch(() => null);
  const tabTop = await browser?.evaluate(() => document.querySelector('.br-tab')?.getBoundingClientRect().top ?? null).catch(() => null);
  const page_ = await page.evaluate(() => {
    const at = (x, y) => { const element = document.elementFromPoint(x, y); return element ? (element.id ? `#${element.id}` : String(element.className || element.tagName)) : null; };
    return {
      titlebar: !!document.getElementById('titlebar'),
      drags: [...document.querySelectorAll('*')].filter(element => getComputedStyle(element).webkitAppRegion === 'drag').map(element => element.id || element.className),
      topStrip: at(Math.round(innerWidth / 3), 10),
      session: document.documentElement.dataset.session !== undefined,
    };
  });
  return { ...page_, brTop, tabTop };
}

(async () => {
  try {
    current = 'the session';
    await withAtmos(true, async (page, app) => {
      await sleep(1500);
      const state = await header(page);
      check('in the session: no window header', state.session && !state.titlebar, state);
      check('…nothing that drags the window', state.drags.length === 0, state.drags);
      check('…the top strip is the panel\'s own (a click there reaches it)', /atmos-extension-frame/.test(state.topStrip || ''), state.topStrip);
      check('…Atmos Browser leaves no room for a header (--br-top 0px)', state.brTop === '0px', state.brTop);
      check('…its tabs meet the top of the screen (no gap above them)', state.tabTop === 0, state.tabTop);
      await page.screenshot({ path: path.join(out, 'after-session.png') });

      // ── The bar: the footer, along the bottom; space above it; the tray's order ──
      const layout = await page.evaluate(() => {
        const box = element => { const r = element?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) } : null; };
        const bar = document.getElementById('sidebar-footer');
        document.body.classList.contains('drawer-open') || window.dispatchEvent(new Event('atmos:toggle-sidebar'));
        return {
          window: { width: innerWidth, height: innerHeight },
          bar: box(bar), inSidebar: !!bar?.closest('#settings-drawer'), isTaskbar: bar?.classList.contains('is-taskbar'),
          panels: box(document.getElementById('media-fullscreen')),
          tray: [...(bar?.querySelectorAll('.taskbar-tray > [data-tray]') || [])].map(element => element.dataset.tray),
          brand: bar?.querySelector('.sidebar-footer-name')?.textContent,
        };
      });
      await sleep(400);
      const drawer = await page.evaluate(() => { const r = document.getElementById('settings-drawer').getBoundingClientRect(); return { bottom: Math.round(r.bottom), open: document.body.classList.contains('drawer-open') }; });
      const H = layout.window.height;
      check('the taskbar: the footer, out of the sidebar, along the bottom, 54 px', layout.isTaskbar && !layout.inSidebar && layout.bar.bottom === H && layout.bar.height === 54 && layout.bar.left === 0 && layout.bar.right === layout.window.width, layout);
      check('…with ATMOS on its left', layout.brand === 'ATMOS', layout.brand);
      check('panels stop above it', layout.panels.bottom === H - 54, layout.panels);
      check('the sidebar stops above it', drawer.open && drawer.bottom === H - 54, drawer);
      check('the tray, in order: Network, Volume, Notifications, Settings, Clock (no Extensions button)',
        JSON.stringify(layout.tray) === JSON.stringify(['network', 'volume', 'notifications', 'settings', 'clock']), layout.tray);
      await page.screenshot({ path: path.join(out, 'taskbar-sidebar.png') });
      await page.evaluate(() => window.dispatchEvent(new Event('atmos:toggle-sidebar')));
      await sleep(300);

      // ── The command bar in place: the wordmark, Alt+\, Super (launcher) ──
      const commanding = () => page.evaluate(() => {
        const bar = document.getElementById('sidebar-footer');
        const list = document.querySelector('.command-bar-list');
        const input = document.getElementById('sidebar-command-input');
        return {
          on: bar.classList.contains('is-commanding'),
          inBar: !!input && bar.contains(input) && document.activeElement === input,
          listAbove: list ? Math.round(list.getBoundingClientRect().bottom) <= Math.round(bar.getBoundingClientRect().top) : null,
          wordmark: getComputedStyle(bar.querySelector('.sidebar-footer-name')).display !== 'none',
        };
      });
      await page.click('#sidebar-footer .sidebar-footer-name');
      await sleep(400);
      const byWordmark = await commanding();
      check('the wordmark opens the command bar in the taskbar, focused, the list above, ATMOS still there', byWordmark.on && byWordmark.inBar && byWordmark.listAbove === true && byWordmark.wordmark, byWordmark);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await sleep(300);
      check('Esc turns it back', !(await commanding()).on);
      await page.keyboard.press('Alt+Backslash');
      await sleep(400);
      const byKey = await commanding();
      check('Alt+\\ opens it there too', byKey.on && byKey.inBar, byKey);
      await page.screenshot({ path: path.join(out, 'taskbar-command.png') });
      await page.keyboard.press('Alt+Backslash');
      await sleep(300);
      check('…and again closes it', !(await commanding()).on);

      // ── The panels: first-opened order, never reshuffled; closing ──
      const entries = () => page.evaluate(() => [...document.querySelectorAll('#sidebar-footer .taskbar-entry')].map(entry => `${entry.dataset.id}${entry.classList.contains('active') ? '*' : ''}`));
      const go = async name => {
        await page.keyboard.press('Alt+Backslash');
        await sleep(300);
        await page.keyboard.type(`switch ${name}`);
        await sleep(400);
        await page.keyboard.press('Enter');
        await sleep(900);
      };
      const first = await entries();
      check('the bar lists the panel showing', first.length === 1 && first[0].endsWith('*'), first);
      const browserId = first[0].replace('*', '');
      await go('music');
      await go('chat');
      const three = await entries();
      check('opened from the command bar: added at the end', three.length === 3 && three[0] === browserId && three[2].endsWith('*'), three);
      const look = await page.evaluate(() => {
        const bar = document.getElementById('sidebar-footer');
        const mid = bar.getBoundingClientRect().top + bar.getBoundingClientRect().height / 2;
        const buttons = [...bar.querySelectorAll('.taskbar-entry')];
        const name = bar.querySelector('.sidebar-footer-name').getBoundingClientRect();
        return {
          labels: buttons.map(button => button.textContent.trim()).filter(Boolean),
          titles: buttons.map(button => button.title),
          pills: buttons.map(button => getComputedStyle(button, '::after').content !== 'none'),
          active: buttons.map(button => button.classList.contains('active')),
          version: getComputedStyle(bar.querySelector('.sidebar-footer-version')).display,
          wordmarkOff: Math.abs((name.top + name.height / 2) - mid),
          glass: { bar: [getComputedStyle(bar).backgroundColor, getComputedStyle(bar).backdropFilter], sidebar: [getComputedStyle(document.getElementById('settings-drawer')).backgroundColor, getComputedStyle(document.getElementById('settings-drawer')).backdropFilter] },
        };
      });
      check('panels as icons only, each named on hover', look.labels.length === 0 && look.titles.every(Boolean) && look.titles.length === 3, look);
      check('a pill under the one showing, and only it', JSON.stringify(look.pills) === JSON.stringify(look.active), look);
      check('ATMOS alone, on the bar\'s midline (no version)', look.version === 'none' && look.wordmarkOff <= 0.5, look);
      check('the shell\'s glass, as the sidebar\'s', JSON.stringify(look.glass.bar) === JSON.stringify(look.glass.sidebar), look.glass);
      const live = await page.evaluate(() => {
        document.documentElement.style.setProperty('--shell-blur', '12px');
        document.documentElement.style.setProperty('--shell-opacity', '0.6');
        const style = getComputedStyle(document.getElementById('sidebar-footer'));
        return [style.backdropFilter, style.backgroundColor];
      });
      check('…following Appearance\'s blur and opacity live', live[0] === 'blur(12px) saturate(1.8)' && /0\.6\)$/.test(live[1]), live);
      await page.evaluate(() => { document.documentElement.style.removeProperty('--shell-blur'); document.documentElement.style.removeProperty('--shell-opacity'); });
      const [musicId, chatId] = [three[1], three[2].replace('*', '')];
      await page.click(`#sidebar-footer .taskbar-entry[data-id="${browserId}"]`);
      await sleep(800);
      await page.click(`#sidebar-footer .taskbar-entry[data-id="${musicId}"]`);
      await sleep(800);
      const after = await entries();
      check('switching (clicks): the order stays (click by position)', JSON.stringify(after.map(e => e.replace('*', ''))) === JSON.stringify([browserId, musicId, chatId]) && after[1].endsWith('*'), after);
      await page.keyboard.down('Alt');
      await page.keyboard.press('Backquote');
      await sleep(400);
      const switcher = await page.evaluate(() => [...document.querySelectorAll('.task-view-card')].map(card => card.dataset.pluginId));
      await page.keyboard.press('Escape'); // with Alt held: closes without switching
      await page.keyboard.up('Alt');
      await sleep(600);
      check('Alt+` lists the open ones, most recent first', JSON.stringify(switcher) === JSON.stringify([musicId, browserId, chatId]), switcher);
      await page.click(`#sidebar-footer .taskbar-entry[data-id="${chatId}"]`, { button: 'right' });
      await sleep(500);
      const closedBehind = await entries();
      check('right-click closes one (not showing: nothing else changes)', JSON.stringify(closedBehind) === JSON.stringify([browserId, `${musicId}*`].map(String)), closedBehind);
      const showing = (await entries()).find(entry => entry.endsWith('*')).replace('*', '');
      await page.click(`#sidebar-footer .taskbar-entry[data-id="${showing}"]`, { button: 'middle' });
      await sleep(900);
      const closedShowing = await entries();
      check('middle-click closes the one showing; the previous comes back', JSON.stringify(closedShowing) === JSON.stringify([`${browserId}*`]), closedShowing);
      await page.keyboard.down('Alt');
      await page.keyboard.press('Backquote');
      await sleep(400);
      const switcherAfter = await page.evaluate(() => [...document.querySelectorAll('.task-view-card')].map(card => card.dataset.pluginId));
      await page.keyboard.press('Escape');
      await page.keyboard.up('Alt');
      await sleep(400);
      check('…and the switcher drops them too', JSON.stringify(switcherAfter) === JSON.stringify([browserId]), switcherAfter);
      await page.click(`#sidebar-footer .taskbar-entry[data-id="${browserId}"]`, { button: 'right' });
      await sleep(400);
      check('the last one open can\'t be closed', JSON.stringify(await entries()) === JSON.stringify([`${browserId}*`]));
      await go('music');
      check('a closed one opened again goes at the end', JSON.stringify(await entries()) === JSON.stringify([browserId, `${musicId}*`]), await entries());
      await page.screenshot({ path: path.join(out, 'taskbar-panels.png') });

      // ── The tray: the clock and its calendar, the network, the placeholders ──
      // (This run's own runtime folder keeps wpctl from your PipeWire: no volume shown, and none changed.)
      const tray = await page.evaluate(() => {
        const item = name => document.querySelector(`#sidebar-footer [data-tray="${name}"]`);
        const visible = element => !!element && !element.hidden && getComputedStyle(element).display !== 'none';
        return {
          clock: { time: item('clock').querySelector('.taskbar-clock-time')?.textContent, date: item('clock').querySelector('.taskbar-clock-date')?.textContent },
          expected: { time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date()) },
          volume: visible(item('volume')),
          network: { shown: visible(item('network')), title: item('network').title },
          notifications: item('notifications').title,
          clockRight: Math.round(item('clock').querySelector('button').getBoundingClientRect().right),
          barRight: Math.round(document.getElementById('sidebar-footer').getBoundingClientRect().right),
        };
      });
      check('the clock: the time now, and the date, in the far-right corner', tray.clock.time === tray.expected.time && !!tray.clock.date && tray.barRight - tray.clockRight <= 10, tray);
      check('the network from NetworkManager, said on hover', tray.network.shown && /^(Wi-Fi|Wired): |^Not connected$|^Connecting to /.test(tray.network.title), tray.network.shown);
      check('no volume where PipeWire can\'t be reached (none shown, none changed)', tray.volume === false, tray.volume);
      check('notifications: a placeholder', /later version/.test(tray.notifications), tray.notifications);
      await page.click('#sidebar-footer .taskbar-clock');
      await sleep(300);
      const calendar = await page.evaluate(() => {
        const pop = document.querySelector('.taskbar-calendar');
        const today = pop?.querySelector('.is-today')?.textContent;
        const r = pop?.getBoundingClientRect(), bar = document.getElementById('sidebar-footer').getBoundingClientRect();
        return pop ? { today: Number(today), cells: pop.querySelectorAll('.taskbar-calendar-day').length, above: r.bottom <= bar.top } : null;
      });
      check('a click on the clock: this month\'s calendar, today marked, above the bar', calendar && calendar.today === new Date().getDate() && calendar.cells === 42 && calendar.above, calendar);
      await page.screenshot({ path: path.join(out, 'taskbar-calendar.png') });
      await page.keyboard.press('Escape');
      await sleep(200);
      check('Esc closes it', await page.evaluate(() => !document.querySelector('.taskbar-calendar')));
      check('Appearance has no command-bar placement to choose in the session', await page.evaluate(() => {
        const row = document.createElement('div');
        row.className = 'sa-row';
        row.innerHTML = '<span id="app-command-bar"></span>';
        document.body.append(row);
        const hidden = getComputedStyle(row).display === 'none';
        row.remove();
        return hidden;
      }));

      // ── Logging out, with no header: rev/logout quits with 0 (the session ends) ──
      const exitCode = new Promise(resolve => app.process().once('exit', code => resolve(code)));
      await page.evaluate(() => window.atmosCore.power('logout')).catch(() => {});
      check('rev/logout still logs out (Atmos quits with 0: atmos-run ends the session)', await Promise.race([exitCode, sleep(15000).then(() => 'still running')]) === 0);
    });

    current = 'as an app';
    await withAtmos(false, async page => {
      await sleep(1500);
      const state = await header(page);
      check('as an app: the header as before', !state.session && state.titlebar, state);
      check('…its drag area as before (#titlebar only)', JSON.stringify(state.drags) === '["titlebar"]', state.drags);
      check('…Atmos Browser\'s room for it as before (28px)', state.brTop === '28px', state.brTop);
      check('…and its tabs below it as before', state.tabTop === 33, state.tabTop);
      await page.mouse.move(900, 12);
      await sleep(400);
      await page.screenshot({ path: path.join(out, 'app-header.png') });
    });
  } catch (error) {
    details.error = error.stack || String(error);
  }
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(passed === total && !details.error ? 0 : 1);
})();
