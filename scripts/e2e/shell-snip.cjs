// The snipping tool in the Atmos session (snip.cjs's overlay path;
// js/shell/snip.js; hyprland.lua atmosSnip), on a Wayland display (headless
// sway will do: grim takes it for real), against a stand-in for Hyprland in
// this run's own runtime folder (it answers clients, monitors and eval,
// recorded).
//   - "snip-ready" (Super+Shift+S, the pointer already hidden by
//     hyprland.lua): the screen taken once, raw; the pointer shown again
//     (and hyprland.lua told: atmosSnip.shown); Atmos's own overlay ("Atmos
//     Snip") over the whole screen with the keyboard, its frame the screen's
//     own pixels; never hidden or waited for here; no slurp, no hyprpicker;
//   - a drag there: exactly that area saved (at the screen's pixels, 125%)
//     and the overlay gone, the keyboard back;
//   - a click on a window: that window's area;
//   - Esc: nothing saved, the overlay gone;
//   - "snip-screen-ready" (Super+Shift+F): the whole screen, no wait;
//   - "snip" (rev/screenshot, or an older hyprland.lua): the pointer hidden
//     here and waited for, then the same overlay;
//   - the session's log has each snip's timeline: the overlay shown within
//     a few hundred ms of the key (without the 0.6 s wait).
// Usage: node scripts/e2e/shell-snip.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-snip'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-snip.cjs: needs a Wayland display'); process.exit(2); }
if (!fs.existsSync('/usr/bin/grim')) { console.error('shell-snip.cjs: needs grim'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 100) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

const { home, env } = isolatedEnv('atmos-shell-snip-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const shots = path.join(home, 'Pictures', 'Screenshots');
const say = word => fs.writeFileSync(path.join(runtime, 'atmos', 'control'), `${word}\n`);
/** A PNG's size, from its header. */
const pngSize = file => { const head = fs.readFileSync(file).subarray(0, 24); return head.toString('latin1', 1, 4) === 'PNG' ? { width: head.readUInt32BE(16), height: head.readUInt32BE(20) } : null; };
const files = () => (fs.existsSync(shots) ? fs.readdirSync(shots).filter(name => name.endsWith('.png')).sort() : []);

const hypr = { clients: [], evals: [], sockets: new Set() };
const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true, activeWorkspace: { id: 1 }, specialWorkspace: { id: 0 } }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request.startsWith('/eval ')) hypr.evals.push({ at: Date.now(), text: request.slice(6) });
  socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
const send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };

(async () => {
  let app = null;
  let logText = '';
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', data => { logText += String(data); });
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 2, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 1 }), client('0xb1', 'Notes', { class: 'notes', pid: 4100, at: [300, 200], size: [800, 600], focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('activewindowv2>>b1');
    const snipWindow = async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=snip')) || null;
    await sleep(1500);
    // One snip at a time (a second while one is still copying is refused, as it should be): wait for each to end.
    const ended = () => (logText.match(/\[snip\] timeline/g) || []).length;
    const untilEnded = async count => { await waitFor(async () => ended(), value => value >= count, 100, 100); };
    const placesOfSnip = from => hypr.evals.filter(item => item.at >= from && item.text.includes("'0xc9'") && item.text.includes('window.move')).map(item => {
      const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(item.text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(item.text);
      return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], at: item.at } : null;
    }).filter(Boolean);
    const hides = from => hypr.evals.filter(item => item.at >= from && item.text.includes('invisible = true')).length;
    const shows = from => hypr.evals.filter(item => item.at >= from && item.text.includes('invisible = false') && item.text.includes('atmosSnip.shown')).length;

    // Atmos Light: Atmos comes with no wallpaper, and its dark is too near black to tell a drawn frame from an empty one.
    await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setAppTheme('atmos-light'));
    await sleep(800);
    current = 'snip-ready: the overlay';
    check('no overlay window until a snip is taken', await snipWindow() === null);
    let from = Date.now();
    say('snip-ready');
    const snipPage = await waitFor(snipWindow, Boolean, 80, 25);
    // Hyprland lists it once it's mapped (below the screen, as hyprland.lua sends it).
    hypr.clients.push(client('0xc9', 'Atmos Snip', { at: [0, 1728 + 4000], pinned: true, focusHistoryID: 9 }));
    send('openwindow>>c9,1,atmos,Atmos Snip');
    const shown = await waitFor(async () => placesOfSnip(from).find(place => place.y === 0) || null, Boolean, 80, 50);
    const drawn = await snipPage.evaluate(() => {
      const canvas = document.querySelector('.snip-frame');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let lit = 0; for (let i = 0; i < data.length; i += 4 * 4099) if (data[i] + data[i + 1] + data[i + 2] > 30) lit += 1;
      return { width: canvas.width, height: canvas.height, lit, cursor: getComputedStyle(document.body).cursor };
    });
    check('snip-ready (Super+Shift+S): Atmos\'s overlay over the whole screen (3072×1728 points), with the keyboard, its frame the screen\'s own pixels (3840×2160), drawn',
      shown && shown.width === 3072 && shown.height === 1728 && shown.x === 0 && hypr.evals.some(item => item.at >= from && item.text.includes(lua.focusWindow('0xc9'))) && drawn.width === 3840 && drawn.height === 2160 && drawn.lit > 0,
      { shown, drawn });
    check('…the pointer never hidden or waited for here (hyprland.lua did), shown again once the frame was taken, and hyprland.lua told (atmosSnip.shown)', hides(from) === 0 && shows(from) === 1, { hides: hides(from), shows: shows(from) });

    current = 'a drag';
    await snipPage.mouse.move(100, 100);
    await snipPage.mouse.down();
    await snipPage.mouse.move(300, 250, { steps: 4 });
    await snipPage.mouse.move(500, 400, { steps: 4 });
    await snipPage.mouse.up();
    const saved = await waitFor(async () => files(), list => list.length === 1, 60, 100);
    const size = saved.length ? pngSize(path.join(shots, saved[0])) : null;
    const gone = await waitFor(async () => placesOfSnip(from).at(-1), place => place?.y > 1728, 40, 50);
    check('a drag there: exactly that area saved, at the screen\'s pixels (400×300 points at 125%: 500×375), the overlay gone, the keyboard back to Notes',
      size?.width === 500 && size?.height === 375 && gone?.y > 1728 && hypr.evals.some(item => item.at >= from && item.text.includes(lua.focusWindow('0xb1'))), { saved, size, gone });

    current = 'a window clicked';
    await untilEnded(1);
    from = Date.now();
    say('snip-ready');
    await waitFor(async () => placesOfSnip(from).find(place => place.y === 0) || null, Boolean, 80, 50);
    await snipPage.mouse.move(600, 500);
    await snipPage.mouse.down(); await snipPage.mouse.up();
    const twoFiles = await waitFor(async () => files(), list => list.length === 2, 60, 100);
    const windowShot = twoFiles.length === 2 ? pngSize(path.join(shots, twoFiles.find(name => name !== saved[0]))) : null;
    check('a click on a window (Notes, 800×600 points): that window\'s area (1000×750)', windowShot?.width === 1000 && windowShot?.height === 750, { twoFiles, windowShot });

    current = 'Esc';
    await untilEnded(2);
    from = Date.now();
    say('snip-ready');
    await waitFor(async () => placesOfSnip(from).find(place => place.y === 0) || null, Boolean, 80, 50);
    await snipPage.keyboard.press('Escape');
    const escGone = await waitFor(async () => placesOfSnip(from).at(-1), place => place?.y > 1728, 40, 50);
    await sleep(400);
    check('Esc: nothing saved, the overlay gone', escGone?.y > 1728 && files().length === 2, { escGone, files: files() });

    current = 'the whole screen';
    await untilEnded(3);
    from = Date.now();
    say('snip-screen-ready');
    const three = await waitFor(async () => files(), list => list.length === 3, 60, 100);
    const screenShot = three.length === 3 ? pngSize(path.join(shots, three.filter(name => !twoFiles.includes(name))[0])) : null;
    check('snip-screen-ready (Super+Shift+F): the whole screen (3840×2160), no hiding or wait here, no overlay', screenShot?.width === 3840 && screenShot?.height === 2160 && hides(from) === 0 && !placesOfSnip(from).some(place => place.y === 0), { screenShot, hides: hides(from) });

    current = 'asked another way';
    await untilEnded(4);
    from = Date.now();
    say('snip');
    const late = await waitFor(async () => placesOfSnip(from).find(place => place.y === 0) || null, Boolean, 80, 50);
    const hid = hypr.evals.find(item => item.at >= from && item.text.includes('invisible = true'));
    await snipPage.keyboard.press('Escape');
    await waitFor(async () => placesOfSnip(from).at(-1), place => place?.y > 1728, 40, 50);
    check('snip (rev/screenshot, an older hyprland.lua): the pointer hidden here and waited for (~0.6 s), then the same overlay',
      !!hid && late && late.at - hid.at >= 550, { hidAt: hid?.at, shownAt: late?.at });

    current = 'the timeline';
    await sleep(1500);
    const timelines = logText.split('\n').filter(line => line.includes('[snip] timeline'));
    const toOverlay = timelines.filter(line => /overlay shown/.test(line)).map(line => Number(/overlay shown (\d+)/.exec(line)[1]));
    console.log('timelines:', timelines.map(line => line.slice(0, 400)).join('\n'));
    check(`the session's log has each snip's timeline; the overlay shown ${toOverlay.slice(0, 3).join(', ')} ms after the key (snip-ready, the first making its window), ${toOverlay[3]} ms for plain "snip" (with the wait)`,
      toOverlay.length >= 4 && toOverlay[0] < 1500 && toOverlay.slice(1, 3).every(ms => ms < 450) && toOverlay[3] >= 600, { toOverlay, timelines });
    await snipPage.screenshot({ path: path.join(out, 'overlay.png') }).catch(() => {});
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) {
      const exited = new Promise(resolve => app.process().once('exit', resolve));
      app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) { try { app.process().kill('SIGKILL'); } catch { /* gone */ } }
    }
    requests.close(); events.close();
    fs.writeFileSync(path.join(out, 'atmos.log'), logText);
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
