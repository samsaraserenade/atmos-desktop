// The snipping tool in the Atmos session (snip.cjs's overlay path;
// pages/snip.js; hyprland.lua atmosSnip), on a Wayland display (headless
// sway will do: grim takes it for real), against a stand-in for Hyprland in
// this run's own runtime folder (it answers clients, monitors and eval,
// recorded).
//   - "snip-ready" (Super+Shift+S, the pointer already hidden by
//     hyprland.lua): the screen taken once, raw; the pointer shown again
//     (and hyprland.lua told: atmosSnip.shown); Atmos's own overlay ("Atmos
//     Snip") over the whole screen with the keyboard, its frame the screen's
//     own pixels; never hidden or waited for here;
//   - a drag there: exactly that area saved (at the screen's pixels, 125%)
//     and the overlay gone, the keyboard back;
//   - a click on a window: that window's area;
//   - Esc: nothing saved, the overlay gone;
//   - "snip-screen-ready" (Super+Shift+F): the whole screen, no wait;
//   - the picture after each: a card in the same window, in the corner; gone
//     before the next is taken; clicked, the picture over the screen;
//   - "snip" (rev/screenshot, or an older hyprland.lua): the pointer hidden
//     here and waited for, then the same overlay.
// Usage: node scripts/e2e/shell-snip.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');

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

const { home, env, installRoot } = isolatedEnv('atmos-shell-snip-');
// A session bus of this run's own, for other apps' notifications: never yours.
fs.writeFileSync(path.join(home, 'bus.conf'), `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:path=${home}/bus</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`);
const address = `unix:path=${home}/bus`;
const daemon = require('child_process').spawn('dbus-daemon', [`--config-file=${home}/bus.conf`, '--nofork'], { stdio: 'ignore' });
process.on('exit', () => daemon.kill());
// An extension that shows a notification when it's told to.
const noter = path.join(installRoot, 'plugins', 'noter');
fs.mkdirSync(noter, { recursive: true });
fs.writeFileSync(path.join(noter, 'extension.json'), JSON.stringify({ apiVersion: 4, displayName: 'Noter', contributes: { panel: { label: 'Noter' } }, permissions: { browser: ['notifications'] } }));
fs.writeFileSync(path.join(noter, 'panel.js'), "import atmos from 'atmos-sdk';\nwindow.__note = (title, body, silent) => atmos.notifications.show({ title, body, silent });\n");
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
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', DBUS_SESSION_BUS_ADDRESS: address },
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
    const ended = () => (logText.match(/\[snip\] [a-z]+ over in/g) || []).length;
    const untilEnded = async count => { await waitFor(async () => ended(), value => value >= count, 100, 100); };
    const placesOfSnip = from => placesOf('0xc9', from);
    const placesOf = (address, from) => hypr.evals.filter(item => item.at >= from && item.text.includes(`'${address}'`) && item.text.includes('window.move')).map(item => {
      const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(item.text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(item.text);
      return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], at: item.at } : null;
    }).filter(Boolean);
    const hides = from => hypr.evals.filter(item => item.at >= from && item.text.includes('invisible = true')).length;
    const shows = from => hypr.evals.filter(item => item.at >= from && item.text.includes('invisible = false') && item.text.includes('atmosSnip.shown')).length;

    // Atmos Light: Atmos comes with no wallpaper, and its dark is too near black to tell a drawn frame from an empty one.
    await page.evaluate(async () => (await import('atmos-core/theme/appearance.js')).setAppTheme('atmos-light'));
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
    const goneAfterDrag = () => { const places = placesOfSnip(from); return places.slice(places.findIndex(place => place.y === 0)).find(place => place.y > 1728); };
    const gone = await waitFor(async () => goneAfterDrag(), Boolean, 40, 50);
    check('a drag there: exactly that area saved, at the screen\'s pixels (400×300 points at 125%: 500×375), the overlay gone, the keyboard back to Notes',
      size?.width === 500 && size?.height === 375 && gone?.y > 1728 && hypr.evals.some(item => item.at >= from && item.text.includes(lua.focusWindow('0xb1'))), { saved, size, gone });

    current = 'its picture';
    await untilEnded(1);
    const inCorner = place => place?.y > 0 && place.y < 1728;
    const card = await waitFor(async () => placesOfSnip(from).at(-1), inCorner, 60, 50);
    await snipPage.setViewportSize({ width: card?.width || 400, height: card?.height || 300 }); // the stand-in resizes nothing
    await sleep(400);
    const look = await snipPage.evaluate(() => { const box = document.querySelector('.atmos-toast').getBoundingClientRect(); return { box: [box.x, box.y, box.width, box.height], title: document.querySelector('.atmos-toast-title').textContent, close: !!document.querySelector('.atmos-toast-close'), background: getComputedStyle(document.body).backgroundColor, cursor: getComputedStyle(document.body).cursor, frame: getComputedStyle(document.querySelector('.snip-frame')).display }; });
    await snipPage.screenshot({ path: path.join(out, 'card.png'), omitBackground: true });
    check('its picture: a card in the corner above the windows, 18 from the right and 14 over the taskbar, as big as the window but that gap, clear behind it, "Saved" and no ×',
      inCorner(card) && card.x + card.width === 3072 && card.y + card.height === 1728 - 68 && look.box.every((value, at) => Math.abs(value - [0, 0, card.width - 18, card.height][at]) < 1) && look.title === 'Saved' && !look.close && look.background === 'rgba(0, 0, 0, 0)' && look.cursor === 'default' && look.frame === 'none', { card, look });
    check('…not given the keyboard, and no toast in the desktop behind', !hypr.evals.some(item => item.at >= card.at && item.text.includes(lua.focusWindow('0xc9'))) && !(await page.evaluate(() => !!document.querySelector('.atmos-toast'))));
    const pull = async by => { await snipPage.mouse.move(80, 60); await snipPage.mouse.down(); await snipPage.mouse.move(80 + by, 60, { steps: 5 }); await snipPage.mouse.up(); await sleep(450); };
    await pull(30);
    check('pulled a little, it stays', inCorner(placesOfSnip(from).at(-1)) && await snipPage.evaluate(() => !!document.querySelector('.atmos-toast.is-showing') && !document.querySelector('.atmos-image-view')));
    let mark = Date.now();
    await snipPage.click('.atmos-toast-open');
    const covering = await waitFor(async () => placesOfSnip(mark).at(-1), place => place?.y === 0, 60, 50);
    await snipPage.setViewportSize({ width: 3072, height: 1728 });
    await sleep(200);
    const viewing = await snipPage.evaluate(() => { const image = document.querySelector('.atmos-image-view img'); return image && { width: image.naturalWidth, height: image.naturalHeight, card: !!document.querySelector('.atmos-toast') }; });
    await snipPage.screenshot({ path: path.join(out, 'viewer.png'), omitBackground: true });
    check('clicked: the picture itself over the whole screen, with the keyboard, the desktop left where it is', covering?.width === 3072 && viewing?.width === 500 && viewing.height === 375 && !viewing.card
      && hypr.evals.some(item => item.at >= mark && item.text.includes(lua.focusWindow('0xc9'))) && !hypr.evals.some(item => item.at >= mark && item.text.includes(lua.raiseWindow('0xa1'))), { covering, viewing });
    mark = Date.now();
    await snipPage.keyboard.press('Escape');
    const closed = await waitFor(async () => placesOfSnip(mark).at(-1), place => place?.y > 1728, 40, 50);
    check('Esc closes it, the keyboard back to Notes', closed?.y > 1728 && hypr.evals.some(item => item.at >= mark && item.text.includes(lua.focusWindow('0xb1'))), { closed });

    current = 'a window clicked';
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
    await waitFor(async () => placesOfSnip(from).at(-1), inCorner, 60, 50);
    from = Date.now();
    say('snip-ready');
    const over = await waitFor(async () => placesOfSnip(from).find(place => place.y === 0) || null, Boolean, 80, 50);
    const choosing = await snipPage.evaluate(() => ({ card: !!document.querySelector('.atmos-toast'), background: getComputedStyle(document.body).backgroundColor, cursor: getComputedStyle(document.body).cursor, frame: getComputedStyle(document.querySelector('.snip-frame')).display }));
    const awayAt = placesOfSnip(from).find(place => place.y > 1728)?.at, takenAt = hypr.evals.find(item => item.at >= from && item.text.includes('invisible = false'))?.at;
    check('the next one: the last picture off the screen before it\'s taken, then the overlay as ever', over && awayAt && takenAt - awayAt >= 45 && !choosing.card && choosing.background === 'rgb(0, 0, 0)' && choosing.cursor === 'crosshair' && choosing.frame === 'block', { awayAt, takenAt, choosing });
    await snipPage.keyboard.press('Escape');
    const escGone = await waitFor(async () => placesOfSnip(from).at(-1), place => place?.y > 1728, 40, 50);
    await sleep(400);
    check('Esc: nothing saved, the overlay gone', escGone?.y > 1728 && files().length === 2, { escGone, files: files() });

    current = 'the whole screen';
    await untilEnded(3);
    from = Date.now();
    say('snip-screen-ready');
    const three = await waitFor(async () => files(), list => list.length === 3, 60, 100);
    await untilEnded(4);
    const wide = await waitFor(async () => placesOfSnip(from).at(-1), inCorner, 60, 50);
    check('…and its picture, 340 wide, in the corner', wide?.width === 360 && wide.x + wide.width === 3072, wide);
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

    current = 'a notification on screen';
    await sleep(400);
    await page.evaluate(async () => {
      const entry = (await window.atmosCore.listPlugins()).find(item => item.id === 'noter');
      await window.atmosCore.approveExtension('plugin', 'noter', entry.fingerprint);
      const registry = await import('atmos-core/desktop/panel-registry.js');
      for (let i = 0; i < 50 && !registry.isWindowedPanel('noter'); i++) await new Promise(resolve => setTimeout(resolve, 100));
      registry.activatePanelPlugin('noter');
    });
    const frame = await waitFor(async () => {
      const found = app.windows().flatMap(w => (w.isClosed() ? [] : w.frames())).find(item => item.url().includes('plugin%3Anoter'));
      return found && await found.evaluate(() => typeof window.__note === 'function') ? found : null;
    }, found => !!found && !found.error, 80, 100);
    const bar = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().includes('surface=taskbar')) || null, Boolean, 80, 50);
    await bar.setViewportSize({ width: 1536, height: 54 }).catch(() => {});
    const box = () => bar.evaluate(() => {
      const element = document.querySelector('#sidebar-footer [data-tray="notice"]');
      if (!element || element.hidden) return null;
      const said = name => element.querySelector(`.taskbar-slot-${name}`)?.textContent, rect = element.getBoundingClientRect();
      return { text: said('text'), sub: said('sub'), all: element.textContent, dim: element.classList.contains('is-dim'), width: rect.width, side: element.parentElement.dataset.side, picture: element.querySelector('img')?.naturalWidth ?? null, moving: element.getAnimations().length };
    });
    const says = (text, more = () => true) => waitFor(box, now => now?.text === text && now.moving === 0 && more(now), 100, 100);
    const windowsBefore = app.windows().length;
    const note = (title, body = 'x', silent = false) => frame.evaluate(text => window.__note(...text), [title, body, silent]);
    await note('Tea is ready', 'Two sugars');
    const tea = await says('Tea is ready');
    check('a notification: on the taskbar, at the right, its title and whose it is, never what it says; no window of its own',
      tea?.sub === 'Noter' && tea.side === 'right' && !tea.dim && tea.width > 60 && !/sugars/.test(tea.all) && app.windows().length === windowsBefore, { tea, windows: [windowsBefore, app.windows().length] });
    await bar.screenshot({ path: path.join(out, 'notification.png') }).catch(() => {});
    const rests = await waitFor(box, now => now?.dim, 100, 100);
    check('…its time up, it rests there, faint', rests?.text === 'Tea is ready' && rests.dim, rests);
    await note('Milk');
    const milk = await says('Milk');
    check('…and the next takes its place at once', milk && !milk.dim, milk);
    const at = await bar.evaluate(() => { const rect = document.querySelector('[data-tray="notice"]').getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, middle: innerWidth / 2 }; });
    await bar.mouse.move(at.x, at.y); await bar.mouse.down(); await bar.mouse.move(at.x - 60, at.y, { steps: 4 }); await bar.mouse.move(at.middle, at.y, { steps: 10 }); await bar.mouse.up();
    const dragged = await waitFor(box, now => now?.side === 'centre', 40, 100);
    await bar.click('[data-tray="notice"]', { button: 'right' });
    const away = await waitFor(async () => (await box()) === null, Boolean, 60, 50);
    await note('Eggs', 'Are you coming over tonight? I\'m making the good pasta, and there\'s far too much of it for one person to eat');
    const eggs = await says('Eggs');
    check('dragged to the middle, it\'s where the next one comes too; a right click sends it away', dragged?.side === 'centre' && away === true && eggs?.side === 'centre', { dragged, away, eggs });
    await bar.click('[data-tray="notice"]');
    const read = await waitFor(box, now => now?.sub.startsWith('Are you coming') && now.moving === 0, 40, 50);
    await bar.screenshot({ path: path.join(out, 'notification-long.png') }).catch(() => {});
    check('a click shows what it says, in its place, as wide as it needs', read?.text === 'Eggs' && read.sub.endsWith('…') && read.width > eggs.width * 3 && read.width <= 640, { read, eggs });
    await page.evaluate(() => window.atmosCore.notifications.tryOne());
    await bar.click('[data-tray="notice"]');
    const tried = await says('Drag me anywhere');
    check('a second click opens it and the next one comes; Settings\' Try it shows one', tried?.sub === 'Atmos', tried);
    await bar.click('[data-tray="notice"]', { button: 'right' });

    current = 'its sound';
    await bar.evaluate(() => { window.__sounds = []; const Real = AudioContext; window.AudioContext = class extends Real { constructor() { super(); window.__sounds.push(this); } }; });
    const sounds = () => bar.evaluate(() => window.__sounds.map(context => context.state));
    const noteNow = async (title, silent = false) => { await note(title, 'x', silent); await says(title); await sleep(200); const made = (await sounds()).length; await bar.click('[data-tray="notice"]', { button: 'right' }); return made; };
    await sleep(6000); // its share of notifications (notifications.cjs) back
    const byDefault = { on: (await page.evaluate(() => window.atmosCore.notifications.state())).sound, made: await noteNow('Quiet') };
    await page.evaluate(() => window.atmosCore.notifications.setSound(true));
    const loud = await noteNow('Loud');
    const letGo = await waitFor(sounds, list => list[0] === 'closed', 40, 100);
    const asked = await noteNow('Hush', true);
    check('no sound unless it\'s turned on; then one with each notification, the audio let go after, and none with a silent one',
      byDefault.on === false && byDefault.made === 0 && loud === 1 && letGo[0] === 'closed' && asked === 1, { byDefault, loud, letGo, asked });

    current = 'another app\'s notification';
    if (fs.existsSync('/usr/bin/notify-send')) {
      const { spawn } = require('child_process');
      const sender = spawn('/usr/bin/notify-send', ['-a', 'Chat', '-i', path.join(repo, 'core/assets/atmos-mark-large.png'), '--wait', '--action=default=Open', 'Dinner?', 'At eight'], { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: address }, stdio: ['ignore', 'pipe', 'ignore'] });
      let answer = '';
      sender.stdout.on('data', chunk => { answer += chunk; });
      const dinner = await says('Dinner?', now => now.picture > 0);
      await bar.screenshot({ path: path.join(out, 'notification-app.png') }).catch(() => {});
      await waitFor(box, now => now?.dim, 100, 100);
      await bar.click('[data-tray="notice"]').catch(() => {});
      const words = await waitFor(box, now => now?.sub === 'At eight' && !now.dim && now.moving === 0, 40, 50);
      await bar.screenshot({ path: path.join(out, 'notification-read.png') }).catch(() => {});
      await sleep(200);
      const early = answer.trim();
      await bar.click('[data-tray="notice"]').catch(() => {});
      await waitFor(async () => sender.exitCode, code => code !== null, 40, 100);
      check('another app\'s (org.freedesktop.Notifications): the same, with its picture; read with one click even once it rests, and its app told at the second', words?.sub === 'At eight' && early === '' && dinner?.sub === 'Chat' && dinner.picture > 0 && dinner.picture <= 64 && !/eight/.test(dinner.all) && answer.trim() === 'default', { dinner, words, early, answer, code: sender.exitCode });
      sender.kill();
      const sent = await app.evaluate(({ Notification }) => { new Notification({ title: 'From a page', body: 'x' }).show(); return Notification.isSupported(); });
      const page2 = await says('From a page');
      check('…and so does one Electron sends, as a website\'s are', sent && !!page2, { sent, page2 });
    }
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
