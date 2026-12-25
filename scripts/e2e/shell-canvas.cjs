// The desktop as a canvas, from the desktop page's side (js/core/canvas-pan.js; main.js canvas:grab), in the Atmos
// session on a Wayland display (headless sway will do), against a stand-in Hyprland in this run's own runtime folder
// that records what it's sent, with the extensions as you have them (so the desktop page's panel host is there too):
//   - the bare desktop is what's under the pointer in the middle of the screen (nothing of the page's in the way);
//   - the left button pressed there asks Hyprland for the grab (hyprland.lua atmosCanvas.grab, which the compositor
//     follows), on its request socket, the pointer a closed hand until it's let go;
//   - the wheel there asks Hyprland to zoom out (down) or back in (up) a notch (hyprland.lua atmosCanvas.zoom);
//   - pressed on something of the page's (a panel, a menu), or with the right button, it asks nothing.
// What Hyprland does with it is linux/tests/hyprland-canvas.test.cjs's (and the compositor's src/atmos/canvas.cpp's, live).
// Usage: node scripts/e2e/shell-canvas.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, extensionsRoot } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-canvas'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-canvas.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();
const waitFor = async (fn, test, tries = 40, every = 100) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

const { home, env } = isolatedEnv('atmos-shell-canvas-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const hypr = { clients: [], sockets: new Set(), requests: [] };
const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  hypr.requests.push(request);
  socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
const GRAB = `/eval ${lua.canvasGrab()}`;
const grabs = () => hypr.requests.filter(request => request === GRAB).length;

(async () => {
  let app = null;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'starting Atmos';
    app = await electron.launch({
      executablePath: ELECTRON, args: [repo, `--extensions-root=${extensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await sleep(500);

    current = 'the bare desktop';
    const middle = await page.evaluate(() => ({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) }));
    const under = await page.evaluate(({ x, y }) => {
      const found = document.elementFromPoint(x, y);
      const chain = [];
      for (let at = found; at && chain.length < 8; at = at.parentElement) chain.push(`${at.tagName}${at.id ? `#${at.id}` : ''}${at.className && typeof at.className === 'string' ? `.${at.className.trim().split(/\s+/).join('.')}` : ''}`);
      const host = document.getElementById('media-fullscreen');
      const skeleton = el => `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}${el.hidden ? ' hidden' : ''}>${[...el.children].map(skeleton).join('')}`;
      return { tag: found?.tagName ?? null, id: found?.id || null, chain, host: host ? skeleton(host).slice(0, 1500) : null };
    }, middle);
    // In the session the panel host covers the screen with nothing in it (index.html #media-fullscreen): bare too.
    const bare = await page.evaluate(async ({ x, y }) => (await import('atmos-core/core/canvas-pan.js')).bareDesktop(document.elementFromPoint(x, y)), middle);
    check('the middle of the desktop is the bare desktop (the page, or its empty panel host)', bare === true, under);

    current = 'a press there';
    const before = grabs();
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    const asked = await waitFor(async () => grabs(), count => count > before, 30, 100);
    const hand = await page.evaluate(() => ({ marked: document.documentElement.hasAttribute('data-canvas-pan'), cursor: getComputedStyle(document.body).cursor }));
    await page.mouse.move(middle.x + 120, middle.y + 60, { steps: 4 });
    await page.mouse.up();
    const after = await page.evaluate(() => document.documentElement.hasAttribute('data-canvas-pan'));
    check('the left button pressed there asks Hyprland for the grab, once, on its request socket', asked === before + 1, { before, asked, last: hypr.requests.slice(-3) });
    check('…the pointer a closed hand while it\'s held, and not after', hand.marked && hand.cursor === 'grabbing' && after === false, { hand, after });

    current = 'the wheel there';
    const zooms = steps => hypr.requests.filter(request => request === `/eval ${lua.canvasZoom(steps)}`).length;
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.wheel(0, 120);
    const zoomedOut = await waitFor(async () => zooms(1), count => count > 0, 30, 100);
    await page.mouse.wheel(0, -120);
    const back = await waitFor(async () => zooms(-1), count => count > 0, 30, 100);
    check('the wheel there: down asks Hyprland to zoom out a notch, up back in, on its request socket', zoomedOut === 1 && back === 1, { zoomedOut, back, last: hypr.requests.slice(-3) });

    current = 'presses elsewhere';
    const was = grabs();
    await page.mouse.click(middle.x, middle.y, { button: 'right' });
    await page.keyboard.press('Escape');
    // Something of the page's over the desktop, as a panel or a menu is.
    await page.evaluate(() => {
      const thing = document.createElement('div');
      thing.id = 'canvas-e2e-thing';
      Object.assign(thing.style, { position: 'fixed', left: '40%', top: '40%', width: '20%', height: '20%', zIndex: '50', background: '#333' });
      document.body.append(thing);
    });
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x + 80, middle.y, { steps: 3 });
    await page.mouse.up();
    await sleep(400);
    await page.evaluate(() => document.getElementById('canvas-e2e-thing')?.remove());
    // A panel in the desktop window: something in the host, a press beside it on the host asks nothing either.
    await page.evaluate(() => {
      const panel = document.createElement('div');
      panel.className = 'panel-plugin-viewport';
      Object.assign(panel.style, { position: 'absolute', left: '0', top: '0', width: '80px', height: '80px' });
      document.getElementById('panel-content')?.append(panel);
    });
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(400);
    await page.mouse.wheel(0, 120);
    await sleep(400);
    check('the right button, a press on something of the page\'s, or on the panel host with a panel in it, asks nothing (nor the wheel there)', grabs() === was && zooms(1) === 1, { was, now: grabs(), zooms: zooms(1) });
    await page.screenshot({ path: path.join(out, 'desktop.png') }).catch(() => {});

    current = 'the desktop\'s menu';
    // Its Snap to grid, as Settings' (23 Dec): read as the menu opens, on at 64 until you say otherwise.
    await page.evaluate(() => document.querySelectorAll('#panel-content > .panel-plugin-viewport').forEach(panel => panel.remove()));
    const snap = page.locator('#ctx-menu [data-context-menu-item="desktop.grid"]');
    const openMenu = async () => { await page.mouse.click(middle.x, middle.y, { button: 'right' }); await snap.waitFor({ state: 'visible', timeout: 5000 }); return /On$/.test(await snap.innerText()); };
    const gridSaid = () => hypr.requests.filter(request => request.startsWith('/eval atmosGrid.size')).at(-1);
    const onFirst = await openMenu();
    const menuRows = (await page.locator('#ctx-menu').innerText()).split('\n').filter(Boolean);
    await page.screenshot({ path: path.join(out, 'desktop-menu.png') }).catch(() => {});
    await snap.click();
    const off = await waitFor(async () => gridSaid(), said => said === '/eval atmosGrid.size = 0', 30, 100);
    const onNext = await openMenu();
    await snap.click();
    const on = await waitFor(async () => gridSaid(), said => said === '/eval atmosGrid.size = 64', 30, 100);
    check('its Snap to grid: on from the start, off, off the next time it opens, on again at 64', onFirst === true && String(off).endsWith('= 0') && onNext === false && String(on).endsWith('64'), { onFirst, off, onNext, on, menuRows });

    current = 'edge light styles';
    // Edge light's styles (Settings → Desktop → Glass → Edge light → Style; edge-light-presets.cjs): offered, one chosen, saved.
    const styles = await page.evaluate(async () => {
      const display = window.atmosCore.display;
      const before = await display.get();
      const chosen = await display.setEdgeLightStyle('line');
      const refused = await display.setEdgeLightStyle('../../etc');
      const after = await display.get();
      return { offered: (before.edgeLightStyles || []).map(style => style.id), was: before.edgeLightStyle, chosen, refused: refused.ok, now: after.edgeLightStyle };
    });
    const conf = (() => { try { return fs.readFileSync(path.join(env.ATMOS_PROFILE_DIR || '', 'display.conf'), 'utf8'); } catch { return null; } })();
    check('Edge light\'s styles offered (Ambient, the default, then White), one chosen and kept, anything else refused',
      styles.offered.join() === 'ambient,line' && styles.was === 'ambient' && styles.chosen?.ok === true && styles.refused === false && styles.now === 'line', { styles, conf });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    await sleep(500);
    try { app?.process().kill('SIGKILL'); } catch { /* gone */ }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
