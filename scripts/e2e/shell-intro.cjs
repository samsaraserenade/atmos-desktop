#!/usr/bin/env node
'use strict';
// The shutdown animation (pages/intro.js), in the Atmos session against a
// stand-in Hyprland. Never a real shutdown: what's around it is
// power.test.cjs's, with stand-ins for the commands.
//   - nothing of it at a start;
//   - rev/intro previews it: the taskbar's window over the whole screen, Hyprland
//     not blurring it, ending with the taskbar as it always is, blur back,
//     nothing left on the page; not twice at once;
//   - run for a shutdown, it says when it's on the splash and stays there;
//   - its page never finishing: the main process gives the screen back regardless.
// How it looks is for a real screen; here, with no GPU, it's the plain fade.
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');
const { _electron: electron } = require('playwright-core');

const repo = path.resolve(__dirname, '../..');
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-intro.cjs: needs a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-shell-intro-');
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
const isBar = place => place.x === 0 && place.y === SCREEN.height - 54 && place.height === 54;
const lastPlace = () => placesOf('0xa2', hypr.evals).at(-1);
const waitFor = async (test, timeout = 8000) => { const end = Date.now() + timeout; while (Date.now() < end) { const got = await test(); if (got) return got; await sleep(50); } return null; };
const told = text => hypr.evals.some(line => line.includes(text));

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
    ];
    current = 'the taskbar\'s window';
    const shell = await waitFor(() => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar')), 20000);
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await sleep(500);
    check('a start: nothing of it', !placesOf('0xa2', hypr.evals).some(isFull) && !told(lua.noBlurWindow('0xa2')) && await shell.evaluate(() => !document.documentElement.hasAttribute('data-intro') && !document.querySelector('.intro-layer')), placesOf('0xa2', hypr.evals));

    current = 'its colour';
    const toneNow = () => shell.evaluate(() => window.atmosCore.shellLink.state().then(state => state['wallpaper-tone'] ?? 'unsaid'));
    check('no wallpaper: the shell\'s told it has no colour', (await waitFor(async () => (await toneNow()) !== 'unsaid' && (await toneNow()), 6000))?.rgb === null, await toneNow());
    // A wallpaper of one colour: its average reaches the taskbar's window.
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(64, 36);
      const brush = canvas.getContext('2d');
      brush.fillStyle = 'rgb(200, 40, 60)';
      brush.fillRect(0, 0, 64, 36);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      await (await import('./system/wallpaper/engine.js')).setWallpaper(new File([blob], 'red.png', { type: 'image/png' }));
    });
    const reddish = await waitFor(async () => { const tone = await toneNow(); return Array.isArray(tone?.rgb) && tone.rgb[0] > 120 && tone.rgb[0] > tone.rgb[1] * 2 ? tone : null; }, 8000);
    check('a wallpaper: its average, as it shows, reaches the taskbar\'s window', !!reddish, await toneNow());

    current = 'rev/intro';
    let mark = hypr.evals.length;
    const asked = await page.evaluate(() => window.atmosCore.playIntro());
    check('rev/intro: the preview, played when asked', asked === true, asked);
    await waitFor(() => placesOf('0xa2', hypr.evals.slice(mark)).some(isFull));
    check('…over the whole screen', placesOf('0xa2', hypr.evals.slice(mark)).some(isFull));
    check('…Hyprland not blurring all that\'s behind it', told(lua.noBlurWindow('0xa2')));
    const again = await page.evaluate(() => window.atmosCore.playIntro());
    check('…not twice at once', again === false, again);
    await waitFor(() => shell.evaluate(() => !!document.querySelector('.intro-layer')), 3000);
    check('…its layers in the page', await shell.evaluate(() => document.querySelectorAll('.intro-layer').length === 2));
    await waitFor(() => shell.evaluate(() => !document.documentElement.hasAttribute('data-intro')), 13000);
    await waitFor(() => isBar(placesOf('0xa2', hypr.evals.slice(mark)).at(-1) || {}));
    check('…and it\'s over: the taskbar where it always is', isBar(placesOf('0xa2', hypr.evals.slice(mark)).at(-1) || {}), placesOf('0xa2', hypr.evals.slice(mark)));
    check('…Hyprland blurring it again', told(lua.blurWindow('0xa2')));
    const left = await shell.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 1700)); return { layers: document.querySelectorAll('.intro-layer').length, clip: document.querySelector('#sidebar-footer').style.clipPath }; });
    check('…nothing of it left in the page', left.layers === 0 && left.clip === '', left);

    current = 'for a shutdown';
    // The page's part alone, in the page: nothing here asks for a real one.
    await waitFor(() => shell.evaluate(() => !document.documentElement.hasAttribute('data-intro')), 3000);
    const out = await shell.evaluate(async () => {
      const { createIntro } = await import('./pages/intro.js');
      window.__said = [];
      window.__intro = createIntro({ bar: document.querySelector('#sidebar-footer'), atSplash: stats => window.__said.push({ atSplash: stats }), done: () => window.__said.push('done') });
      window.__intro.play({ run: 'out' });
      return true;
    });
    const atSplash = await waitFor(() => shell.evaluate(() => window.__said.length > 0), 8000);
    await sleep(500);
    const onSplash = await shell.evaluate(() => ({ said: window.__said, layers: document.querySelectorAll('.intro-layer').length, intro: document.documentElement.hasAttribute('data-intro'), over: window.__intro.over }));
    check('for a shutdown: it says when it\'s on the splash, how it ran, and stays there', out && atSplash && onSplash.said.length === 1 && onSplash.said[0].atSplash?.frames > 0 && onSplash.layers === 2 && onSplash.intro && !onSplash.over, onSplash);
    const stopped = await shell.evaluate(async () => { window.__intro.stop(); await new Promise(resolve => setTimeout(resolve, 1700)); return { layers: document.querySelectorAll('.intro-layer').length, intro: document.documentElement.hasAttribute('data-intro'), clip: document.querySelector('#sidebar-footer').style.clipPath }; });
    check('…told to stop (a shutdown refused), the desktop\'s back', stopped.layers === 0 && !stopped.intro && stopped.clip === '', stopped);

    current = 'it never finishing';
    // Its page stuck (no frames at all): the screen's given back anyway.
    mark = hypr.evals.length;
    await shell.evaluate(() => { window.requestAnimationFrame = () => 0; });
    await page.evaluate(() => window.atmosCore.playIntro());
    await waitFor(() => placesOf('0xa2', hypr.evals.slice(mark)).some(isFull));
    const givenBack = await waitFor(() => isBar(placesOf('0xa2', hypr.evals.slice(mark)).at(-1) || {}), 18000);
    check('its page stuck: the screen given back regardless', !!givenBack, placesOf('0xa2', hypr.evals.slice(mark)));
    check('…and nothing of it left in the page', await waitFor(() => shell.evaluate(() => !document.querySelector('.intro-layer') && !document.documentElement.hasAttribute('data-intro')), 3000));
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
