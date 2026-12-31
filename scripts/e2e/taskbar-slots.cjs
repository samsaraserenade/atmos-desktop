// The taskbar's slots (taskbar-slots.cjs, taskbar-tray.js), in the Atmos
// session with the shell's windows, against a stand-in for Hyprland (as
// shell-taskbar.cjs's), with two sandboxed plugins made here: Word Clock,
// a slot and nothing else, and Sky, a panel with a slot and an icon.
//   - at first the clock alone; Word Clock, only a slot, there once approved,
//     kept fresh from its background frame, markup in its words shown as text;
//   - Settings → Plugins → Clock: its one switch takes it off the taskbar
//     and back at once; Sky's page has a second, "Show on the taskbar", off;
//   - Sky's: its icon and text, a click opens its panel; a plugin that
//     declares no slot is refused; Word Clock's opens its small panel, a page
//     that speaks for it alone and goes with Esc or a second click;
//   - dragged past the clock: the order kept in taskbar-slots.json, and
//     after a restart too; to the left, after the apps, and to the centre, in the
//     middle to the pixel, until many apps need the room; centred apps; let go
//     of by the system: back where it was;
//   - the clock off through a restart, then on: started without another;
//   - Word Clock's approval removed: its slot gone.
// Usage: node scripts/e2e/taskbar-slots.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, optionalPluginsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'taskbar-slots'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('taskbar-slots.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-taskbar-slots-');
function extension(id, manifest, files) {
  const dir = path.join(installRoot, 'plugins', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'extension.json'), JSON.stringify({ apiVersion: 4, version: '1.0.0', publisher: 'someone', ...manifest }));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
}
extension('word-clock', { displayName: 'Word Clock', contributes: { taskbar: { popup: 'popup.js', popupWidth: 300 }, boot: true } }, {
  'popup.js': "document.body.innerHTML = '<div id=\"words\" style=\"height:120px\">Half past three</div>';\n",
  'boot.js': `import atmos from 'atmos-sdk';
let beat = 0;
const tick = () => atmos.taskbar.set({ text: 'half past <b>three</b>', sub: 'beat ' + (++beat), title: 'A clock in words' });
tick();
setInterval(tick, 100);
`,
});
extension('sky', { displayName: 'Sky', contributes: { panel: { label: 'Sky' }, boot: true, taskbar: { label: 'Sky now', icon: 'icon.svg' } } }, {
  'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="5"/></svg>',
  'boot.js': "import atmos from 'atmos-sdk';\nlet sub = 'Rain';\nconst say = () => atmos.taskbar.set({ text: '4°', sub, tone: 'up', whenCaptured: { text: 'Weather' } });\nsay();\natmos.taskbar.onRightClick(() => { sub = sub === 'Rain' ? 'Wet' : 'Rain'; say(); });\n",
  'panel.js': "document.body.textContent = 'Sky';\n",
});
// Waits to be asked, or for its place on the taskbar.
extension('moon', { displayName: 'Moon', contributes: { panel: { label: 'Moon' }, boot: { starts: 'when-asked' }, taskbar: { label: 'Moon now' } } }, {
  'boot.js': "import atmos from 'atmos-sdk';\natmos.taskbar.set({ text: 'Full' });\n",
  'panel.js': "document.body.textContent = 'Moon';\n",
});
extension('no-slot', { displayName: 'No Slot', contributes: { boot: true } }, {
  'boot.js': "import atmos from 'atmos-sdk';\natmos.taskbar.set({ text: 'hi' }).then(() => atmos.state.set({ said: 'taken' }), error => atmos.state.set({ said: error.message }));\n",
});

const runtime = path.join(home, 'run'), hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 260000).unref();

const hypr = { clients: [], events: new Set() };
const MONITORS = JSON.stringify([{ name: 'DP-1', description: 'E2E', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? MONITORS : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(socket => { hypr.events.add(socket); socket.on('error', () => {}); socket.on('close', () => hypr.events.delete(socket)); });
const client = (address, title, pid, at, size) => ({ address, mapped: true, hidden: false, at, size, workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1 });

let app;
async function start(name) {
  app = await electron.launch({
    executablePath: ELECTRON, cwd: repo,
    args: [repo, `--extensions-root=${optionalPluginsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const log = fs.createWriteStream(path.join(out, `${name}.log`));
  app.process().stdout.on('data', data => log.write(data));
  app.process().stderr.on('data', data => log.write(data));
  const pid = await app.evaluate(() => process.pid);
  hypr.clients = [client('0xa1', 'ATMOS', pid, [0, 0], [3072, 1728]), client('0xa2', 'Atmos Taskbar', pid, [0, 1674], [3072, 54]), client('0xa3', 'Atmos Flyout', pid, [0, 5000], [240, 160])];
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
  for (const socket of hypr.events) socket.write('openwindow>>a2,1,atmos,Atmos Taskbar\nopenwindow>>a3,1,atmos,Atmos Flyout\n');
  let bar = null;
  for (let i = 0; i < 100 && !bar; i++) { bar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar')); if (!bar) await sleep(100); }
  await bar.waitForSelector('.taskbar-slot:not([hidden])', { timeout: 15000 });
  return { page, bar };
}
async function stop() {
  const exited = new Promise(resolve => app.process().once('exit', resolve));
  app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
  if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) { try { app.process().kill('SIGKILL'); } catch { /* gone */ } }
}
const slots = bar => bar.evaluate(() => [...document.querySelectorAll('.taskbar-slot:not([hidden])')].map(element => ({
  key: element.dataset.tray, text: element.querySelector('.taskbar-slot-text').textContent, sub: element.querySelector('.taskbar-slot-sub').textContent,
  icon: !!element.querySelector('.atmos-extension-icon'), markup: !!element.querySelector('b'), size: getComputedStyle(element.querySelector('.taskbar-slot-text')).fontSize,
})));
const until = async (test, ms = 8000) => { const end = Date.now() + ms; for (;;) { const value = await test(); if (value || Date.now() > end) return value; await sleep(100); } };
const keys = async bar => (await slots(bar)).map(item => item.key).join();
const approve = (page, id) => page.evaluate(async name => { const item = (await window.atmosCore.listPlugins()).find(entry => entry.id === name); return window.atmosCore.approvePlugin('plugin', name, item.fingerprint); }, id);

(async () => {
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    let { page, bar } = await start('first');
    check('at first: the clock alone', await keys(bar) === 'plugin:clock', await slots(bar));
    const clock = (await slots(bar))[0];
    const clockLines = () => bar.evaluate(() => { const slot = document.querySelector('.taskbar-slot[data-tray="plugin:clock"]'), text = slot.querySelector('.taskbar-slot-text'); return { sub: slot.querySelector('.taskbar-slot-sub').textContent, size: parseFloat(getComputedStyle(text).fontSize), tall: slot.getBoundingClientRect().height, bar: innerHeight }; });
    const both = await clockLines();
    await bar.screenshot({ path: path.join(out, 'clock-both.png') });
    await bar.click('.taskbar-slot[data-tray="plugin:clock"]');
    check('the clock clicked: just the time, larger', await until(async () => (await clockLines()).sub === '') && (await clockLines()).size > both.size * 1.3 && (await clockLines()).tall <= both.bar, [both, await clockLines()]);
    await bar.screenshot({ path: path.join(out, 'clock-time.png') });
    await sleep(400);
    await bar.click('.taskbar-slot[data-tray="plugin:clock"]');
    check('…clicked again: the date under it', await until(async () => (await clockLines()).sub === both.sub) && (await clockLines()).size === both.size, await clockLines());
    for (const id of ['word-clock', 'sky', 'moon', 'no-slot']) await approve(page, id);
    const turn = (key, on) => page.evaluate(([name, value]) => window.atmosCore.taskbar.turnSlot(name, value), [key, on]);
    const enable = (id, on) => page.evaluate(([name, value]) => window.atmosCore.setPluginEnabled('plugin', name, value), [id, on]);
    await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock');
    const word = (await slots(bar))[0];
    check('approved: Word Clock, only a slot, is there, left of the clock, its markup only text; Sky, an app, isn\'t', await keys(bar) === 'plugin:word-clock,plugin:clock' && word.text === 'half past <b>three</b>' && !word.markup, await slots(bar));
    const from = Number(word?.sub.split(' ')[1]);
    let changes = 0, last = word?.sub;
    for (const end = Date.now() + 3000; Date.now() < end; await sleep(40)) { const now = (await slots(bar))[0].sub; if (now !== last) { changes += 1; last = now; } }
    check('said again and again from its background frame: kept fresh, at most four times a second', changes >= 2 && changes <= 13, { from, last, changes });

    current = 'Settings';
    // A plugin's own page on Settings → Plugins, wherever Settings is drawn.
    const card = async id => {
      await page.evaluate(async name => (await import('atmos-core/settings/settings-menu.js')).openPluginCard('plugin', name), id);
      return until(async () => { for (const candidate of app.windows()) if (await candidate.evaluate(name => !!document.querySelector(`.sm-extension-card[data-key="plugin:${name}"] input`), id).catch(() => false)) return candidate; return null; });
    };
    const flip = (settings, id, which) => settings?.evaluate(([name, row]) => document.querySelector(`.sm-extension-card[data-key="plugin:${name}"] .sm-card-main${row} input`).click(), [id, which]);
    const says = (settings, id) => settings?.evaluate(name => document.querySelector(`.sm-extension-card[data-key="plugin:${name}"]`).innerText.replace(/\s+/g, ' ').trim(), id);
    let settings = await card('clock');
    check('Clock\'s page: on the taskbar, one switch', /^On the taskbar/.test(await says(settings, 'clock')) && await settings.evaluate(() => document.querySelectorAll('.sm-extension-card input').length) === 1, await says(settings, 'clock'));
    check('…with its icon, in the text colour', await until(() => settings.evaluate(() => { const mark = document.querySelector('.sx-hero-icon .atmos-extension-icon'); return !!mark && getComputedStyle(mark).maskImage.startsWith('url("data:image/svg+xml'); })));
    await settings?.screenshot({ path: path.join(out, 'clock-page.png') }).catch(() => {});
    await flip(settings, 'clock', ':not(.sm-card-slot)');
    check('its switch off: gone at once, Word Clock in its place, drawn the same', await until(async () => await keys(bar) === 'plugin:word-clock') && (await slots(bar))[0].size === clock.size, await slots(bar));
    check('…said plainly, no restart asked for', await until(async () => /^Off/.test(await says(settings, 'clock').catch(() => ''))) && !/restart/i.test(await settings.evaluate(() => document.body.innerText)), await says(settings, 'clock'));
    await bar.screenshot({ path: path.join(out, 'word-clock.png') });
    check('…its icon too, while it\'s off', await until(() => settings.evaluate(() => !!document.querySelector('.sx-hero-icon .atmos-extension-icon'))));
    await flip(settings, 'clock', ':not(.sm-card-slot)');
    check('on again: back in its place, with the time', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock') && /^\d/.test((await slots(bar))[1].text), await slots(bar));

    settings = await card('now-playing');
    await sleep(300);
    await settings?.screenshot({ path: path.join(out, 'now-playing-page.png') }).catch(() => {});

    current = 'Sky';
    settings = await card('sky');
    check('Sky\'s page: its own switch, and one for the taskbar, off', await settings.evaluate(() => [...document.querySelectorAll('.sm-extension-card input')].map(input => input.checked).join()) === 'true,false', await says(settings, 'sky'));
    await flip(settings, 'sky', '.sm-card-slot');
    await until(async () => await keys(bar) === 'plugin:sky,plugin:word-clock,plugin:clock');
    await settings?.screenshot({ path: path.join(out, 'sky-page.png') }).catch(() => {});
    const sky = (await slots(bar))[0];
    check('Sky\'s: its icon and what it said before it was on', sky?.text === '4°' && sky.sub === 'Rain' && sky.icon, await slots(bar));
    await bar.screenshot({ path: path.join(out, 'three.png') });
    current = 'a picture of the screen';
    const skySays = async () => { const item = (await slots(bar)).find(each => each.key === 'plugin:sky'); return `${item?.text}/${item?.sub}`; };
    check('its smaller line in the gain colour', await bar.evaluate(() => { const slot = document.querySelector('[data-tray="plugin:sky"]'); return getComputedStyle(slot.querySelector('.taskbar-slot-sub')).color !== getComputedStyle(document.querySelector('[data-tray="plugin:clock"] .taskbar-slot-sub')).color; }));
    await bar.click('[data-tray="plugin:sky"]', { button: 'right' });
    check('a right click is its own, and opens nothing', await until(async () => await skySays() === '4°/Wet') && !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.getTitle() === 'Sky'))), await skySays());
    await bar.click('[data-tray="plugin:sky"]', { button: 'right' });
    await until(async () => await skySays() === '4°/Rain');
    const recorder = path.join(runtime, 'atmos-record');
    fs.writeFileSync(path.join(recorder, 'starting'), String(process.pid));
    const started = Date.now();
    check('a recording about to start: what it shows instead, before the label is gone', await until(async () => await skySays() === 'Weather/', 3000) && Date.now() - started < 350, [await skySays(), Date.now() - started]);
    fs.rmSync(path.join(recorder, 'starting'));
    check('…over: as it was', await until(async () => await skySays() === '4°/Rain', 5000), await skySays());
    if (fs.existsSync('/usr/bin/grim')) {
      await bar.evaluate(() => { window.__sky = []; const text = document.querySelector('[data-tray="plugin:sky"] .taskbar-slot-text'); new MutationObserver(() => window.__sky.push(text.textContent)).observe(text, { childList: true, characterData: true, subtree: true }); });
      const taken = await page.evaluate(() => window.atmosCore.snip.run('screen')).catch(error => String(error));
      check('a screenshot: the same while it\'s taken, then back', await until(async () => await skySays() === '4°/Rain') && (await bar.evaluate(() => window.__sky.includes('Weather'))), [taken, await bar.evaluate(() => window.__sky)]);
    }
    await bar.click('[data-tray="plugin:sky"]');
    const opened = await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.getTitle() === 'Sky')));
    check('a click on it opens its panel', opened);
    current = 'a small panel';
    const popupPage = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/slot.html'));
    const flyoutPage = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=flyout'));
    const pages = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(item => item.getURL().startsWith('atmos-app://local/slot.html')).length);
    await bar.click('[data-tray="plugin:word-clock"]');
    const popup = await until(async () => popupPage()?.frames().find(frame => frame.url().startsWith('atmos-ext://')));
    check('Word Clock\'s opens its small panel', await until(() => popup?.evaluate(() => document.querySelector('#words')?.textContent === 'Half past three').catch(() => false)));
    const glass = () => flyoutPage()?.evaluate(() => { const box = document.querySelector('.slot-flyout')?.getBoundingClientRect(); return box && [box.width, box.height]; }).catch(() => null);
    check('…the glass its size', await until(async () => JSON.stringify(await glass()) === '[302,122]'), await glass());
    const other = await popupPage()?.evaluate(() => window.atmosCore.taskbar.saySlot('plugin', 'clock', { text: 'mine' }).then(value => value, error => error.message));
    check('…its page speaks for it alone', other === false || /Not allowed/.test(other), other);
    const radius = await popup?.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--window-radius').trim());
    check('…and knows the windows\' corners', /^\d+px$/.test(radius), radius);
    await app.evaluate(({ webContents }) => { webContents.getAllWebContents().find(item => item.getURL().startsWith('atmos-app://local/slot.html')).sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); });
    check('Esc closes it, its page gone with it', await until(async () => await pages() === 0), await pages());
    await sleep(500);
    await bar.click('[data-tray="plugin:word-clock"]');
    await until(async () => await pages() === 1);
    await sleep(700);
    await bar.click('[data-tray="plugin:word-clock"]');
    check('a second click closes it too', await until(async () => await pages() === 0), await pages());
    check('no slot declared: not among them, and refused', !(await turn('plugin:no-slot', true)) && await page.evaluate(() => window.atmosCore.taskbar.saySlot('plugin', 'no-slot', { text: 'hi' })) === false);

    current = 'a drag';
    const box = key => bar.evaluate(name => { const rect = document.querySelector(`[data-tray="${name}"]`).getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; }, key);
    const a = await box('plugin:sky'), b = await box('plugin:clock');
    await bar.mouse.move(a.x, a.y); await bar.mouse.down();
    for (let i = 1; i <= 10; i++) { await bar.mouse.move(a.x + ((b.x + 100 - a.x) * i) / 10, a.y); await sleep(20); }
    await bar.mouse.up();
    const file = path.join(installRoot, 'taskbar-slots.json');
    const saved = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).on.filter(key => key.startsWith('plugin:') && key !== 'plugin:now-playing').join(); } catch { return null; } };
    check('dragged past the others: there, and kept', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock,plugin:sky' && saved() === 'plugin:word-clock,plugin:clock,plugin:sky'), { keys: await keys(bar), saved: saved() });

    current = 'after a restart';
    await stop();
    ({ page, bar } = await start('again'));
    check('after a restart: the same, in that order', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock,plugin:sky'), await slots(bar));

    current = 'one that waits to be asked';
    const moonRuns = () => app.windows().some(w => !w.isClosed() && w.frames().some(frame => frame.url().includes(`${encodeURIComponent('plugin:moon')}&surface=boot`)));
    const inBackground = () => app.windows().some(w => !w.isClosed() && w.url().includes('background.html') && w.frames().some(frame => frame.url().includes(`${encodeURIComponent('plugin:moon')}&surface=boot`)));
    check('Moon waits to be asked: approved and on, it isn\'t started', !moonRuns());
    await page.evaluate(() => window.atmosCore.taskbar.turnSlot('plugin:moon', true));
    check('…its place on the taskbar turned on: it starts, in the background window, and says its words', await until(async () => (await slots(bar)).some(slot => slot.text === 'Full')) && inBackground(), await slots(bar));
    await page.evaluate(() => window.atmosCore.taskbar.turnSlot('plugin:moon', false));
    check('…and off: gone from there', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock,plugin:sky'), await slots(bar));

    current = 'the places';
    const at = key => bar.evaluate(name => { const element = document.querySelector(`[data-tray="${name}"]`), rect = element.getBoundingClientRect(); return { side: element.parentElement.dataset.side, left: rect.left, right: rect.right, middle: rect.left + rect.width / 2 }; }, key);
    const edges = () => bar.evaluate(() => { const rect = name => document.querySelector(name).getBoundingClientRect(); return { width: innerWidth, brand: rect('.sidebar-footer-brand').right, start: rect('.sidebar-footer-name').left, apps: rect('.taskbar-panels').right, appsLeft: rect('.taskbar-panels').left }; });
    const pull = async (key, x, { drop = true, shot = null } = {}) => {
      const from = await box(key);
      await bar.mouse.move(from.x, from.y); await bar.mouse.down();
      for (let i = 1; i <= 14; i++) { await bar.mouse.move(from.x + ((x - from.x) * i) / 14, from.y); await sleep(16); }
      await sleep(250);
      if (shot) await bar.screenshot({ path: path.join(out, shot) });
      const held = await at(key);
      if (drop) { await bar.mouse.up(); await sleep(300); }
      return held;
    };
    const apps = count => { hypr.clients = [...hypr.clients.slice(0, 3), ...Array.from({ length: count }, (_, i) => ({ ...client(`0xb${i}`, `App ${i}`, 90000 + i, [100, 100], [800, 600]), class: `app-${i}` }))]; for (const socket of hypr.events) socket.write(`openwindow>>b0,1,app,App\n`); };
    apps(4);
    await until(async () => await bar.evaluate(() => document.querySelectorAll('.taskbar-entry').length) >= 4);
    const wide = (await edges()).width, startsAt = (await edges()).start;
    const held = await pull('plugin:clock', wide / 2 + 60, { shot: 'held.png' });
    check('held, it is under the pointer, in the centre already', held.side === 'centre' && Math.abs(held.middle - (wide / 2 + 60)) < 2, held);
    let clockAt = await at('plugin:clock');
    check('the clock let go near the middle: in the middle, to the pixel, nothing at the left moved', clockAt.side === 'centre' && Math.abs(clockAt.middle - wide / 2) <= 1 && Math.abs((await edges()).start - startsAt) <= 0.5, { clockAt, wide, startsAt, edges: await edges() });
    await pull('plugin:sky', wide * 0.2);
    const skyAt = await at('plugin:sky');
    check('Sky let go at the left: straight after the apps', skyAt.side === 'left' && Math.abs(skyAt.left - (await edges()).apps - 4) <= 1, { skyAt, edges: await edges() });
    const kept = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).sides; } catch { return null; } };
    check('…both kept', await until(async () => { const now = kept(); return now?.['plugin:clock'] === 'centre' && now['plugin:sky'] === 'left' && !now['plugin:word-clock']; }), kept());
    await bar.screenshot({ path: path.join(out, 'places.png') });
    check('no drag opened anything', await bar.evaluate(() => !document.querySelector('.taskbar-slot[aria-expanded="true"]')));
    await pull('plugin:word-clock', wide * 0.2, { drop: false });
    await bar.evaluate(() => document.getElementById('sidebar-footer').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })));
    check('taken away in the middle of a drag: back where it was', (await at('plugin:word-clock')).side === 'right' && !(await bar.evaluate(() => !!document.querySelector('.is-dragging'))), await at('plugin:word-clock'));
    await bar.mouse.up();
    apps(Math.ceil(wide / 2 / 40) - 2);
    await until(async () => (await edges()).apps > wide / 2 - 150);
    await sleep(200);
    clockAt = await at('plugin:clock');
    const crowd = { clockAt, sky: await at('plugin:sky'), word: await at('plugin:word-clock'), edges: await edges() };
    check('many apps: they keep their room, the clock moves right for them, nothing over anything', crowd.sky.left >= crowd.edges.apps && clockAt.left >= crowd.sky.right && clockAt.middle > wide / 2 + 5 && clockAt.right <= crowd.word.left && crowd.word.right <= wide, crowd);
    await bar.screenshot({ path: path.join(out, 'crowd.png') });
    apps(4);
    check('…and is back in the middle when they go', await until(async () => Math.abs((await at('plugin:clock')).middle - wide / 2) <= 1), await at('plugin:clock'));
    // The apps' icons are one box as well: an icon pulled past their end takes them all.
    let carried = null;
    const pullApps = async (x, { shot = null, holding = null } = {}) => {
      const icon = await bar.evaluate(() => { const rect = document.querySelector('.taskbar-entry').getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; });
      await bar.mouse.move(icon.x, icon.y); await bar.mouse.down();
      for (let i = 1; i <= 20; i++) { await bar.mouse.move(icon.x + ((x - icon.x) * i) / 20, icon.y); await sleep(16); }
      await sleep(250);
      if (shot) await bar.screenshot({ path: path.join(out, shot) });
      carried = await holding?.();
      await bar.mouse.up(); await sleep(300);
    };
    const icons = () => bar.evaluate(() => [...document.querySelectorAll('.taskbar-entry')].map(entry => entry.dataset.id).join());
    const before = await icons();
    await pullApps((await at('apps')).right + 80, { shot: 'overshoot.png', holding: () => bar.evaluate(() => document.querySelector('.taskbar-panels').classList.contains('is-dragging')) });
    check('an icon carried a little past the end: the others stay put', !carried, carried);
    check('an icon dragged among them: they stay, their order changed', (await at('apps')).side === 'left' && await icons() !== before, { before, now: await icons() });
    const order = await icons();
    await pullApps(wide / 2 - 90, { shot: 'apps-held.png' });
    const centred = { edges: await edges(), sky: await at('plugin:sky'), clock: await at('plugin:clock'), apps: await at('apps') };
    check('pulled to the middle: all of them there with the clock, the two centred; Sky by the Atmos button; their order as it was', centred.apps.side === 'centre' && centred.sky.left >= centred.edges.brand && centred.sky.right < centred.edges.appsLeft && Math.abs((centred.clock.left - centred.apps.right) - 4) <= 1 && Math.abs((centred.apps.left + centred.clock.right) / 2 - wide / 2) <= 1 && await icons() === order, { centred, order, now: await icons() });
    check('…kept, and nothing opened', kept()?.apps === 'centre' && await bar.evaluate(() => !document.querySelector('.is-dragging, .is-arranging, [aria-expanded="true"]')), kept());
    await bar.screenshot({ path: path.join(out, 'centred.png') });
    await pullApps(wide - 40);
    const right = { apps: await at('apps'), word: await at('plugin:word-clock') };
    check('…to the right: there, beside Word Clock, nothing over anything', right.apps.side === 'right' && kept() && !('apps' in kept()) && (right.apps.left >= right.word.right || right.apps.right <= right.word.left) && right.apps.right <= wide, right);
    await bar.screenshot({ path: path.join(out, 'apps-right.png') });
    await pull('plugin:clock', 60);
    await pullApps(wide * 0.2);
    const gaps = await bar.evaluate(() => { const rect = name => document.querySelector(name).getBoundingClientRect(), lines = key => rect(`[data-tray="${key}"] .taskbar-slot-lines`); return [lines('plugin:clock').left - rect('.sidebar-footer-name').right, rect('.taskbar-entry-icon :is(svg, img, .atmos-extension-icon)').left - lines('plugin:sky').right]; });
    check('the clock, Sky, then the apps, at the left: as far from Sky as the clock is from the Atmos button', Math.abs(gaps[0] - gaps[1]) <= 1.5, gaps);
    await bar.screenshot({ path: path.join(out, 'clock-apps.png') });
    await pullApps(20);
    check('past the boxes beside them: before those', (await at('apps')).right <= (await at('plugin:clock')).left, await at('apps'));
    await pull('plugin:clock', wide / 2);
    check('…and back to the left', (await at('apps')).side === 'left' && kept()?.apps === 'left', await at('apps'));
    // The recorder's mark: Atmos's own, moved as the slots are. A drag never stops the recording; a click does.
    await app.evaluate(({ ipcMain }, channel) => { globalThis.stops = 0; ipcMain.removeHandler(channel); ipcMain.handle(channel, () => { globalThis.stops += 1; }); }, 'recording:toggle');
    const recording = state => app.evaluate(({ BrowserWindow }, shown) => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('recording:changed', shown); }, state);
    const stops = () => app.evaluate(() => globalThis.stops);
    await recording({ recording: true, started: Date.now() - 4000, bytes: 1.2e6 });
    await until(async () => await bar.evaluate(() => !document.querySelector('[data-tray="record"]').hidden));
    check('the recorder\'s mark: at the right, before the slots there', (await at('record')).side === 'right' && (await at('record')).right <= (await at('plugin:word-clock')).left, await at('record'));
    await pull('record', wide * 0.25);
    await sleep(200);
    check('dragged to the left: there, kept, and the recording not stopped', (await at('record')).side === 'left' && kept()?.record === 'left' && await stops() === 0, { at: await at('record'), kept: kept(), stops: await stops() });
    await bar.screenshot({ path: path.join(out, 'recorder.png') });
    await bar.click('[data-tray="record"]');
    check('…a click on it there stops it', await until(async () => await stops() === 1), await stops());
    await stop();
    ({ page, bar } = await start('places'));
    check('after a restart: each in its place', await until(async () => (await at('plugin:clock')).side === 'centre' && (await bar.evaluate(() => document.querySelector('[data-tray="plugin:sky"]')?.parentElement.dataset.side)) === 'left'), await keys(bar));
    await until(async () => (await keys(bar)).split(',').length === 3); // Word Clock's own frame is up too
    await pull('plugin:clock', wide - 60);
    await pull('plugin:sky', wide - 30);
    check('dragged back to the right: as they were', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock,plugin:sky' && (await at('plugin:sky')).side === 'right'), { keys: await keys(bar), sky: await at('plugin:sky') });

    current = 'the clock off through a restart';
    const watched = id => page.evaluate(async name => (await window.atmosCore.listPlugins()).find(item => item.id === name)?.active, id);
    await enable('clock', false);
    await until(async () => await keys(bar) === 'plugin:word-clock,plugin:sky');
    await stop();
    ({ page, bar } = await start('off'));
    check('off through a restart: not there, and not running', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:sky') && await watched('clock') === false, await slots(bar));
    await page.evaluate(() => window.atmosCore.setPluginEnabled('plugin', 'clock', true));
    check('switched on: started now, in its old place', await until(async () => await keys(bar) === 'plugin:word-clock,plugin:clock,plugin:sky') && await watched('clock') === true, await slots(bar));
    await page.evaluate(() => window.atmosCore.revokePluginApproval('plugin', 'word-clock'));
    check('Word Clock\'s approval removed: its slot gone', await until(async () => await keys(bar) === 'plugin:clock,plugin:sky'), await slots(bar));
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) await stop();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
