#!/usr/bin/env node
'use strict';
// The Ctrl+Alt+Delete screen (pages/leave.js), in the Atmos session against a stand-in Hyprland. Never a real
// lock, sleep, restart, shutdown or log-out: child_process.spawn is a stand-in in the main process, checked to be in
// place before anything is chosen, and only Lock is ever chosen.
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');
const { _electron: electron } = require('playwright-core');

const repo = path.resolve(__dirname, '../..');
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-leave.cjs: needs a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-shell-leave-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 180000).unref();

const SCREEN = { width: 3072, height: 1728 };
const hypr = { clients: [], evals: [], eventSockets: new Set() };
const client = (address, extra) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true, class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 5, ...extra });
const MONITORS = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else if (request === 'j/monitors') socket.end(MONITORS);
  else if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); socket.end('ok'); }
  else socket.end('unknown request');
}));
const events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const placesOf = (address, evals) => evals.filter(text => text.includes(`'${address}'`)).map(text => {
  const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
  return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2] } : null;
}).filter(Boolean);
const isFull = place => place.x === 0 && place.y === 0 && place.width === SCREEN.width && place.height === SCREEN.height;
const waitFor = async (test, timeout = 8000) => { const end = Date.now() + timeout; while (Date.now() < end) { const got = await test(); if (got) return got; await sleep(50); } return null; };
const told = text => hypr.evals.some(line => line.includes(text));

const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-leave'));
fs.mkdirSync(out, { recursive: true });

(async () => {
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${path.join(home, 'none')}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid, size: [3072, 1728], focusHistoryID: 1 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid, at: [0, 1674], size: [3072, 54], pinned: true, focusHistoryID: 3 }),
      client('0xb1', { title: 'notes', class: 'foot', pid: 1, focusHistoryID: 0 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await sleep(500);
    const leavePage = () => app.windows().find(w => !w.isClosed() && w.url().includes('surface=leave'));
    check('a start: its window isn\u2019t made', !leavePage());

    const press = () => fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'leave\n');
    const still = path.join(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), 'lock', 'wallpaper.jpg');
    // This home has no wallpaper, so no still: one of its own (or the JPEG given second, to look at).
    const jpeg = process.argv[3] ? fs.readFileSync(process.argv[3])
      : Buffer.from(await app.evaluate(({ nativeImage }) => nativeImage.createFromBitmap(globalThis.Buffer.alloc(64 * 36 * 4, 0xb0), { width: 64, height: 36 }).toJPEG(90).toString('base64')), 'base64');
    fs.mkdirSync(path.dirname(still), { recursive: true });
    fs.writeFileSync(still, jpeg);
    current = 'the first press';
    press();
    const leave = await waitFor(leavePage);
    hypr.clients.push(client('0xa9', { title: 'Atmos Leave', class: 'atmos', pid, at: [0, 5728], size: [3072, 1728], pinned: true, focusHistoryID: 9 }));
    for (const socket of hypr.eventSockets) socket.write('openwindow>>a9,1,atmos,Atmos Leave\n');
    const isOpen = () => leave.evaluate(() => document.querySelector('.leave')?.classList.contains('is-open') === true);
    check('Ctrl+Alt+Delete: it opens', await waitFor(isOpen));
    check('…over the whole screen', placesOf('0xa9', hypr.evals).some(isFull), placesOf('0xa9', hypr.evals));
    check('…the compositor told, so the key again logs out', told(lua.leaveOpen(true)));
    const litNow = () => leave.evaluate(() => document.activeElement?.dataset?.action ?? null);
    check('…five things to do', (await leave.evaluate(() => [...document.querySelectorAll('.leave-label')].map(el => el.textContent).join('|'))) === 'Lock|Sleep|Restart|Shut down|Log out');
    check('…Lock lit, never Shut down', await litNow() === 'lock', await litNow());
    await leave.setViewportSize({ width: 1600, height: 900 }).catch(() => {});
    await sleep(900);
    const drawn = await leave.evaluate(() => { const img = document.querySelector('.leave-wallpaper'); return { hidden: getComputedStyle(img).display === 'none', width: img.width }; });
    check('…on the wallpaper, not the windows', fs.existsSync(still) && !drawn.hidden && drawn.width > 0, { still: fs.existsSync(still), drawn });
    const middle = await leave.evaluate(() => { const row = document.querySelector('.leave-row').getBoundingClientRect(); return { x: row.x + row.width / 2 - innerWidth / 2, y: row.y + row.height / 2 - innerHeight / 2 }; });
    check('…in the middle of the screen', Math.abs(middle.x) <= 1 && Math.abs(middle.y) <= 1, middle);
    await leave.screenshot({ path: path.join(out, 'open.png'), omitBackground: true });
    check('…each on the taskbar\u2019s blur', await leave.evaluate(() => [...document.querySelectorAll('.leave-icon')].every(el => {
      for (let up = el.parentElement; up; up = up.parentElement) if (getComputedStyle(up).opacity !== '1') return false;
      return getComputedStyle(el).backdropFilter === `blur(${getComputedStyle(document.documentElement).getPropertyValue('--taskbar-blur').trim() || '30px'})`;
    })));
    // How far each is from the middle, in places, left to right.
    const row = () => leave.evaluate(() => [...document.querySelectorAll('.leave-choice')].map(el => { const box = el.getBoundingClientRect(); return [el.dataset.action, Math.round((box.x + box.width / 2 - innerWidth / 2) / parseFloat(getComputedStyle(el).width) * 112 / 134 * 100) / 100]; }).sort((a, b) => a[1] - b[1]).map(([action, at]) => `${action}:${Math.round(at)}${Math.abs(at - Math.round(at)) > .13 ? '?' : ''}`).join(' '));
    check('…Lock in the middle, two on each side', await row() === 'shutdown:-2 logout:-1 lock:0 sleep:1 reboot:2', await row());
    await leave.mouse.move(800 + 210 * 1, 450); await sleep(400);
    check('pointing at another moves nothing', await litNow() === 'lock' && /lock:0/.test(await row()), await row());
    await leave.mouse.move(800, 100);
    await leave.keyboard.press('ArrowRight'); await sleep(120);
    await leave.screenshot({ path: path.join(out, 'moving.png'), omitBackground: true });
    await leave.keyboard.press('Tab');
    check('→ and Tab move', await litNow() === 'reboot', await litNow());
    await sleep(500);
    check('…the row, the one lit in the middle', await row() === 'lock:-2 sleep:-1 reboot:0 shutdown:1 logout:2', await row());
    await leave.screenshot({ path: path.join(out, 'moved.png'), omitBackground: true });
    // Pressed fast: one row all the while, evenly spaced, and whoever changes ends can't be seen as they do.
    await leave.evaluate(() => {
      const all = [...document.querySelectorAll('.leave-choice')], far = el => +el.style.getPropertyValue('--at');
      let before = all.map(far);
      window.__row = { frames: 0, uneven: 0, seenCrossing: 0, on: true };
      const look = () => {
        const now = all.map(far), sorted = [...now].sort((a, b) => a - b);
        window.__row.frames++;
        if (sorted.some((at, i) => i && Math.abs(at - sorted[i - 1] - 1) > .01)) window.__row.uneven++;
        now.forEach((at, i) => { if (Math.abs(at - before[i]) > 2.5 && Math.min(Math.abs(at), Math.abs(before[i])) < 2) window.__row.seenCrossing++; });
        before = now;
        if (window.__row.on) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (let i = 0; i < 6; i++) { await leave.keyboard.press('ArrowRight'); await sleep(45); if (i === 3) await leave.screenshot({ path: path.join(out, 'fast.png'), omitBackground: true }); }
    for (let i = 0; i < 6; i++) { await leave.keyboard.press('ArrowLeft'); await sleep(45); }
    await sleep(500);
    const fast = await leave.evaluate(() => { window.__row.on = false; return window.__row; });
    check('pressed fast: one row, evenly spaced', fast.frames > 20 && !fast.uneven && !fast.seenCrossing && await litNow() === 'reboot' && await row() === 'lock:-2 sleep:-1 reboot:0 shutdown:1 logout:2', { fast, row: await row() });
    await leave.keyboard.press('ArrowLeft'); await leave.keyboard.press('ArrowLeft'); await leave.keyboard.press('ArrowLeft');
    check('← goes round', await litNow() === 'logout', await litNow());

    current = 'Esc';
    let mark = hypr.evals.length;
    await leave.keyboard.press('Escape');
    const away = () => placesOf('0xa9', hypr.evals.slice(mark)).some(place => place.y > SCREEN.height);
    check('Esc: away', await waitFor(away) && !(await isOpen()));
    const since = hypr.evals.slice(mark);
    const freed = since.findIndex(text => text.includes(lua.leaveOpen(false)) && text.includes(lua.focusWindow('0xb1')));
    check('…the keyboard back with the app before it has faded', freed >= 0 && freed < since.findIndex(text => placesOf('0xa9', [text]).some(place => place.y > SCREEN.height)), since);
    check('…the compositor told', hypr.evals.slice(mark).some(text => text.includes(lua.leaveOpen(false))));

    current = 'a click beside them';
    press(); await waitFor(isOpen); await sleep(400);
    mark = hypr.evals.length;
    await leave.mouse.click(800, 100);
    check('again, then a click beside them: away', await waitFor(away));

    current = 'Lock, with a stand-in';
    const stoodIn = await app.evaluate(() => {
      const cp = process.getBuiltinModule('child_process'), { EventEmitter } = process.getBuiltinModule('events'), { PassThrough } = process.getBuiltinModule('stream');
      globalThis.__ran = []; globalThis.__code = 1;
      cp.spawn = (file, args) => {
        const child = new EventEmitter(); child.stderr = new PassThrough(); child.stdout = new PassThrough(); child.pid = 1; child.unref = () => {}; child.kill = () => {};
        globalThis.__ran.push([file, ...(args || [])].join(' '));
        setTimeout(() => { if (globalThis.__code) child.stderr.write('atmos-lock: no locker\\n'); child.stderr.end(); setTimeout(() => child.emit('close', globalThis.__code), 20); }, 20);
        return child;
      };
      return process.getBuiltinModule('child_process').spawn === cp.spawn && String(cp.spawn).includes('__ran');
    });
    if (!stoodIn) throw new Error('the stand-in isn\u2019t in place: nothing chosen');
    press(); await waitFor(isOpen); await sleep(400);
    const ranNow = () => app.evaluate(() => globalThis.__ran.filter(line => /lock|systemctl/.test(line)).length);
    const holdEnter = async () => { await leave.keyboard.down('Enter'); await sleep(750); await leave.keyboard.up('Enter'); };
    await leave.keyboard.press('Enter'); await sleep(700);
    check('Enter tapped: nothing, and it says to hold', await ranNow() === 0 && await isOpen() && await leave.evaluate(() => document.querySelector('.leave-said').textContent) === 'Hold to lock');
    await leave.keyboard.down('Enter'); await sleep(280);
    await leave.screenshot({ path: path.join(out, 'held.png'), omitBackground: true });
    await leave.keyboard.press('ArrowRight'); await sleep(700); await leave.keyboard.up('Enter'); await leave.keyboard.press('ArrowLeft'); await sleep(400);
    check('moved away while held: nothing', await ranNow() === 0 && await litNow() === 'lock');
    await leave.evaluate(() => { document.querySelector('.leave-said').textContent = ''; });
    await holdEnter();
    const said = await waitFor(() => leave.evaluate(() => document.querySelector('.leave-said').textContent));
    check('Lock that fails: said, and it stays open', /couldn.t be locked: no locker/.test(said) && await isOpen(), said);
    await app.evaluate(() => { globalThis.__code = 0; });
    mark = hypr.evals.length;
    await holdEnter();
    check('Lock that works: away after it', await waitFor(away));
    current = 'from the launcher';
    const inBar = work => page.evaluate(work);
    hypr.clients.push(client('0xa3', { title: 'Atmos Command Bar', class: 'atmos', pid, at: [0, 9999], size: [560, 480], pinned: true, focusHistoryID: 8 }));
    for (const socket of hypr.eventSockets) socket.write('openwindow>>a3,1,atmos,Atmos Command Bar\nactivewindowv2>>b1\n');
    await sleep(400);
    await inBar(async () => (await import('atmos-core/launcher/command-bar.js')).toggleCommandBar());
    const launcher = await waitFor(() => app.windows().find(w => !w.isClosed() && w.url().includes('surface=bar')));
    const power = launcher.locator('.command-bar-item', { hasText: 'Power' });
    await power.waitFor({ timeout: 5000 });
    for (const socket of hypr.eventSockets) socket.write('activewindowv2>>a3\n');
    await sleep(300);
    const ranBefore = await ranNow();
    await power.click();
    check('the launcher\u2019s Power: this screen, nothing run', await waitFor(isOpen) && await ranNow() === ranBefore && !(await inBar(async () => (await import('atmos-core/launcher/command-bar.js')).isCommandBarOpen())));
    await sleep(500);
    mark = hypr.evals.length;
    await leave.keyboard.press('Escape');
    check('\u2026Esc: away, the keyboard to the app the launcher was opened over', await waitFor(away) && hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xb1'))) && !hypr.evals.slice(mark).some(text => text.includes(lua.focusWindow('0xa3'))), hypr.evals.slice(mark));
    current = 'Alt+F4 on the desktop';
    fs.writeFileSync(path.join(runtime, 'atmos', 'control'), 'leave-shutdown\n');
    check('Alt+F4 on the desktop: this screen, Shut down lit, nothing run', await waitFor(isOpen) && await litNow() === 'shutdown' && await ranNow() === ranBefore, await litNow());
    await sleep(400);
    await leave.screenshot({ path: path.join(out, 'alt-f4.png'), omitBackground: true });
    mark = hypr.evals.length;
    await leave.keyboard.press('Escape');
    check('\u2026Esc: away', await waitFor(away));
    press();
    check('\u2026Ctrl+Alt+Delete after it: Lock lit again', await waitFor(isOpen) && await litNow() === 'lock', await litNow());
    await sleep(400);
    mark = hypr.evals.length;
    await leave.keyboard.press('Escape'); await waitFor(away);
    current = 'Lock clicked, not in the middle';
    press(); await waitFor(isOpen); await sleep(400);
    await leave.keyboard.press('ArrowRight'); await sleep(400);
    mark = hypr.evals.length;
    const at = await leave.evaluate(() => { const box = document.querySelector('[data-action="lock"] .leave-icon').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
    await leave.mouse.click(at.x, at.y); await sleep(700);
    check('one beside the middle clicked: nothing, and it stays open', await ranNow() === 2 && await isOpen());
    await leave.mouse.move(at.x, at.y); await leave.mouse.down(); await sleep(750); await leave.mouse.up();
    check('…held: that one, away after it', await waitFor(away));
    const ran = await app.evaluate(() => globalThis.__ran.filter(line => /lock|systemctl/.test(line)));
    check('…only the locker was ever run', ran.length === 3 && ran.every(line => line === '/usr/bin/atmos-lock'), ran);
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
