// Settings → Display → Scale (display-scale.cjs) in the Atmos session, on a
// Wayland display, against a stand-in for Hyprland: a socket where hyprctl
// looks for one ($XDG_RUNTIME_DIR/hypr/<signature>/.socket.sock, in a runtime
// folder of this run's own), answering `monitors` and `eval` as Hyprland
// 0.56 does. The real hyprctl talks to it; no compositor is started. The
// page shows the screen and the five scales (175% marked ≈166.7% on
// 3840×2160), the one in use chosen; choosing 150% sends Hyprland
// `scale = 180/120` with the mouse's `sensitivity = 120/180 - 1` (one
// count a real pixel) and saves "scale 1.5" in display.conf; 175% sends
// 200/120; Hyprland refusing one says so and saves nothing. And Settings →
// Atmos lists the session's own keys (Desktop) first. And the taskbar's
// auto-hide: Hyprland keeps no space for it, it slides away, the bottom
// edge brings it back, and off again puts all back. And Settings →
// Appearance → Cursor: your cursor themes and the system's listed; one chosen
// with a size goes to Hyprland (`setcursor`, its own arguments) and to the
// apps Atmos starts, and is kept in display.conf; a theme that isn't there is
// refused. (gsettings runs against a memory backend, never your desktop's.)
// Usage: node scripts/e2e/display.cjs [outDir]   (on a Wayland display; see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), net = require('net'), path = require('path');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'display'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('display.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-display-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
fs.mkdirSync(path.join(runtime, 'hypr', 'E2E'), { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const conf = path.join(home, '.config', 'atmos', 'display.conf');
// A cursor theme of yours (XCursor's layout: a cursors/ folder).
fs.mkdirSync(path.join(home, '.local', 'share', 'icons', 'E2E-Cursors', 'cursors'), { recursive: true });
fs.writeFileSync(path.join(home, '.local', 'share', 'icons', 'E2E-Cursors', 'cursors', 'left_ptr'), '');

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => {
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } }, null, 2));
  process.exit(3);
}, 120000).unref();

// The stand-in Hyprland: one screen, 3840×2160 at 1.25; evals recorded.
const hypr = { scale: 1.25, evals: [], refuseNext: false, cursors: [] };
const server = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/monitors') {
    socket.end(JSON.stringify([{ name: 'HDMI-A-1', description: 'GIGA-BYTE TECHNOLOGY CO. LTD. M28U', focused: true, width: 3840, height: 2160, refreshRate: 144, scale: hypr.scale, physicalWidth: 630, physicalHeight: 360 }]));
  } else if (request.startsWith('/eval ')) {
    hypr.evals.push(request.slice(6));
    const steps = /scale = (\d+)\/120 \}\)/.exec(request)?.[1];
    if (hypr.refuseNext) { hypr.refuseNext = false; socket.end('error: a refusal for the test'); return; }
    if (steps) hypr.scale = Number(steps) / 120;
    socket.end('ok');
  } else if (request.startsWith('/setcursor ')) {
    hypr.cursors.push(request.slice(11));
    socket.end('ok');
  } else {
    socket.end('unknown request');
  }
}));

(async () => {
  let app;
  try {
    await new Promise(resolve => server.listen(path.join(runtime, 'hypr', 'E2E', '.socket.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      // gsettings (the cursor) against memory and no session bus: your desktop's settings untouched.
      env: { ...Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('XCURSOR_'))), ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', GSETTINGS_BACKEND: 'memory', DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(home, 'no-bus')}` },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });

    current = 'Settings → Display';
    await page.keyboard.press('Control+Backquote');
    // Settings → Hotkeys first: the session's own keys listed, first.
    await page.locator('#settings-menu .sm-nav-item', { hasText: 'Hotkeys' }).first().click().catch(() => {});
    const keys = await page.waitForFunction(() => {
      // The shortcuts' sections (data-group); the keyboard layout's section (.sm-keyboard) comes above them.
      const sections = [...document.querySelectorAll('.sm-hotkeys .sa-section[data-group]')];
      const headings = sections.map(section => section.querySelector('.sa-heading')?.textContent);
      return headings.length ? { headings, desktop: sections[0]?.textContent.replace(/\s+/g, ' '), keyboard: !!document.querySelector('.sm-hotkeys .sm-keyboard') } : null;
    }, null, { timeout: 10000 }).then(handle => handle.jsonValue()).catch(() => null);
    check('Settings → Hotkeys lists the session\'s keys first (Desktop), under the keyboard layout', keys?.headings?.[0] === 'Desktop' && /Super\+Shift\+F/.test(keys.desktop) && /Ctrl\+Alt\+Delete/.test(keys.desktop), keys);
    const nav = page.locator('#settings-menu .sm-nav-item', { hasText: 'Display' });
    await nav.waitFor({ timeout: 10000 });
    await nav.click();
    await page.waitForSelector('.sm-display-scales [data-percent]', { timeout: 10000 });
    const shown = await page.evaluate(() => ({
      facts: document.querySelector('.sm-display-facts')?.textContent,
      screen: document.querySelector('.sa-section .sa-label')?.textContent,
      pills: [...document.querySelectorAll('.sm-display-scales [data-percent]')].map(button => ({ text: button.textContent.replace(/\s+/g, ' ').trim(), active: button.classList.contains('active') })),
      note: document.querySelector('.sm-display-note')?.textContent,
    }));
    check('the screen: its name, 3840×2160 · 144 Hz', /M28U/.test(shown.screen) && shown.facts === '3840×2160 · 144 Hz', shown);
    check('five scales, 175% marked ≈166.7% on this screen', JSON.stringify(shown.pills.map(pill => pill.text)) === JSON.stringify(['100%', '125%', '150%', '175% ≈166.7%', '200%']), shown.pills);
    check('125%, the one in use, chosen', shown.pills.filter(pill => pill.active).map(pill => pill.text).join() === '125%', shown.pills);
    check('…and said: the desktop 3072×1728', shown.note === 'Now 125%: the desktop is 3072×1728.', shown.note);
    await page.screenshot({ path: path.join(out, '1-display.png') });

    current = 'choosing 150%';
    const pick = async percent => {
      await page.click(`.sm-display-scales [data-percent="${percent}"]`);
      await page.waitForFunction(p => document.querySelector(`.sm-display-scales [data-percent="${p}"]`)?.classList.contains('active') || document.querySelector('.sm-display-note.is-error'), percent, { timeout: 10000 }).catch(() => {});
      return page.evaluate(() => document.querySelector('.sm-display-note')?.textContent);
    };
    const note150 = await pick(150);
    check('150%: Hyprland told scale = 180/120, and the mouse 120/180 - 1 (a count a real pixel)', hypr.evals.at(-1) === 'hl.monitor({ output = "", scale = 180/120 }); hl.config({ input = { sensitivity = 120/180 - 1 } })', hypr.evals);
    check('…saved for the next login as "scale 1.5"', fs.existsSync(conf) && fs.readFileSync(conf, 'utf8') === 'scale 1.5\nshell-windows 0\n');
    check('…and said', note150 === 'Now 150%: the desktop is 2560×1440. Kept for your next login.', note150);

    current = 'choosing 175%';
    const note175 = await pick(175);
    check('175%: Hyprland told 200/120, the nearest it takes, and the mouse 120/200 - 1', hypr.evals.at(-1) === 'hl.monitor({ output = "", scale = 200/120 }); hl.config({ input = { sensitivity = 120/200 - 1 } })', hypr.evals);
    check('…saved as "scale 1.666667", and said ≈166.7%', fs.readFileSync(conf, 'utf8') === 'scale 1.666667\nshell-windows 0\n' && /≈166\.7%/.test(note175 || ''), note175);
    await page.screenshot({ path: path.join(out, '2-chosen.png') });

    current = 'a refusal';
    hypr.refuseNext = true;
    const refused = await pick(200);
    check('Hyprland refusing says so, and nothing is saved', /Hyprland refused it/.test(refused || '') && fs.readFileSync(conf, 'utf8') === 'scale 1.666667\nshell-windows 0\n', refused);

    // ── Auto-hide: Hyprland keeps no space, the bar slides away, the edge brings it back ──
    current = 'auto-hide';
    const layout = () => page.evaluate(() => {
      const bar = document.getElementById('sidebar-footer').getBoundingClientRect();
      return { barTop: Math.round(bar.top), panelsBottom: Math.round(document.getElementById('media-fullscreen').getBoundingClientRect().bottom), height: innerHeight, autohide: document.documentElement.dataset.taskbarAutohide !== undefined };
    });
    // ── The panels centred (Settings → Display → Taskbar) ──
    current = 'centre';
    const centred = () => page.evaluate(() => {
      const bar = document.getElementById('sidebar-footer').getBoundingClientRect();
      const panels = document.querySelector('#sidebar-footer .taskbar-panels').getBoundingClientRect();
      const brand = document.querySelector('#sidebar-footer .sidebar-footer-brand').getBoundingClientRect();
      return { on: document.documentElement.dataset.taskbarCentre !== undefined, offCentre: Math.abs((panels.left + panels.width / 2) - (bar.left + bar.width / 2)), afterBrand: Math.round(panels.left - brand.right) };
    });
    const leftAligned = await centred();
    check('panels after ATMOS by default', !leftAligned.on && leftAligned.afterBrand === 14, leftAligned);
    await page.click('.sm-display-centre .sm-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.taskbarCentre !== undefined, null, { timeout: 5000 }).catch(() => {});
    const middle = await centred();
    check('Centre the panels: in the middle of the bar, saved, Hyprland not told', middle.on && middle.offCentre <= 1 && /taskbar-centre 1/.test(fs.readFileSync(conf, 'utf8')) && !hypr.evals.some(lua => /centre/.test(lua)), middle);
    await page.click('.sm-display-centre .sm-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.taskbarCentre === undefined, null, { timeout: 5000 }).catch(() => {});
    check('…and off again', !(await centred()).on && !/taskbar-centre/.test(fs.readFileSync(conf, 'utf8')));
    const before = await layout();
    check('the taskbar shown, panels above it', !before.autohide && before.barTop === before.height - 54 && before.panelsBottom === before.height - 54, before);
    await page.click('.sm-display-autohide .sm-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.taskbarAutohide !== undefined, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Control+Backquote'); // Settings closed: the workspace in view
    await page.mouse.move(400, 300);
    await sleep(1200);
    const hidden = await layout();
    check('auto-hide on: Hyprland keeps no space (reserved_area 0), saved', hypr.evals.at(-1) === 'hl.monitor({ output = "", reserved_area = { bottom = 0 } })' && /taskbar-autohide 1/.test(fs.readFileSync(conf, 'utf8')), hypr.evals.at(-1));
    check('…the bar slid away, panels take the whole height', hidden.autohide && hidden.barTop >= hidden.height && hidden.panelsBottom === hidden.height, hidden);
    await page.mouse.move(400, hidden.height - 1);
    await sleep(500);
    const revealed = await layout();
    check('the bottom edge brings it back', revealed.barTop === revealed.height - 54, revealed);
    await page.screenshot({ path: path.join(out, '3-revealed.png') });
    await page.mouse.move(400, 300);
    await sleep(1300);
    check('…and it goes again when the pointer leaves', (await layout()).barTop >= hidden.height);
    await page.keyboard.press('Control+Backquote');
    await page.locator('#settings-menu .sm-nav-item', { hasText: 'Display' }).click();
    await page.waitForSelector('.sm-display-autohide .sm-toggle', { timeout: 10000 });
    await page.click('.sm-display-autohide .sm-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.taskbarAutohide === undefined, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Control+Backquote');
    await sleep(500);
    const back = await layout();
    check('off again: Hyprland keeps 54, the bar back, panels above it', hypr.evals.at(-1) === 'hl.monitor({ output = "", reserved_area = { bottom = 54 } })' && !/taskbar-autohide/.test(fs.readFileSync(conf, 'utf8')) && back.barTop === back.height - 54 && back.panelsBottom === back.height - 54, { back, last: hypr.evals.at(-1) });

    current = 'Settings → Appearance → Cursor';
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance'));
    await page.waitForSelector('.sa-pick[data-for~="sm-cursor-theme"] .sa-pick-button', { timeout: 10000 });
    const listed = await page.evaluate(() => ({ themes: [...document.querySelectorAll('.sm-cursor-theme option')].map(option => option.value), sizes: [...document.querySelectorAll('.sm-cursor-size option')].map(option => option.value), theme: document.querySelector('.sm-cursor-theme').value }));
    check('Settings → Appearance → Cursor: your themes and the system\'s, the sizes; XCursor\'s default in use with none saved', listed.themes.includes('E2E-Cursors') && listed.themes.includes('Adwaita') && !listed.themes.includes('hicolor') && listed.sizes.join() === '24,32,40,48' && listed.theme === 'default', listed);
    // Settings' drop-downs are pickers (select-picker.js): its button, then the option in its list.
    const choose = async (select, value) => { await page.click(`.sa-pick[data-for~="${select}"] .sa-pick-button`); await page.click(`.sa-font-pop:popover-open .sa-font-option[data-value="${value}"]`); };
    await choose('sm-cursor-size', '32');
    await page.waitForFunction(() => !document.querySelector('.sm-cursor-size').disabled, null, { timeout: 5000 });
    await choose('sm-cursor-theme', 'E2E-Cursors');
    await page.waitForFunction(() => /E2E-Cursors at 32/.test(document.querySelector('.sm-cursor-note').textContent), null, { timeout: 5000 }).catch(() => {});
    const chosen = {
      told: hypr.cursors.slice(), note: await page.textContent('.sm-cursor-note'),
      saved: fs.readFileSync(conf, 'utf8'), env: await app.evaluate(() => [process.env.XCURSOR_THEME, process.env.XCURSOR_SIZE]),
    };
    check('…one chosen with a size: Hyprland told (setcursor), the apps Atmos starts after get it, kept in display.conf with the rest', chosen.told.at(-1) === 'E2E-Cursors 32' && /changed everywhere/.test(chosen.note) && /cursor-theme E2E-Cursors\ncursor-size 32\n/.test(chosen.saved) && !/taskbar-autohide/.test(chosen.saved) && chosen.env.join() === 'E2E-Cursors,32', chosen);
    const toldBefore = hypr.cursors.length;
    const cursorRefused = await page.evaluate(async () => [await window.atmosCore.cursor.set({ theme: '../E2E-Cursors', size: 24 }), await window.atmosCore.cursor.set({ theme: 'Nope', size: 24 }), await window.atmosCore.cursor.set({ theme: 'E2E-Cursors', size: 25 })]);
    check('…a theme that isn\'t there, a path, or a size not offered: refused, Hyprland not told', cursorRefused.every(result => result.ok === false) && hypr.cursors.length === toldBefore, { cursorRefused, told: hypr.cursors });
  } catch (error) {
    details.error = error.stack || String(error);
  }
  current = 'quitting';
  if (app) {
    const exited = new Promise(resolve => app.process().once('exit', resolve));
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      details.quit = 'Atmos did not quit within 15 s';
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
  }
  server.close();
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(passed === total && !details.error ? 0 : 1);
})();
