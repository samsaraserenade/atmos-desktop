// What's playing on the taskbar (now-playing.cjs, plugins/now-playing; atmos.nowPlaying, SDK 1.27), in the Atmos session against a stand-in Hyprland, with pretend players on a session bus of its own:
//   - nothing playing: Clock alone; both come with Atmos, on, nothing to approve;
//   - a song starts: its cover, title and artist left of the clock;
//   - a click pauses it (fainter), another plays it, and nothing opens; of two players, the one playing;
//   - the players gone: the slot empty; Atmos's own playing is there too.
// Needs python3 with GObject introspection. Usage: node scripts/e2e/now-playing.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, optionalExtensionsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'now-playing'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('now-playing.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-now-playing-');
const runtime = path.join(home, 'run'), hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 200000).unref();

const hypr = { clients: [], events: new Set() };
const MONITORS = JSON.stringify([{ name: 'DP-1', description: 'E2E', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? MONITORS : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(socket => { hypr.events.add(socket); socket.on('error', () => {}); socket.on('close', () => hypr.events.delete(socket)); });
const client = (address, title, pid, at, size) => ({ address, mapped: true, hidden: false, at, size, workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1 });

// A session bus of its own, starting nothing by itself, with pretend players on it (now-playing.py).
const { spawn } = require('child_process');
fs.writeFileSync(path.join(home, 'bus.conf'), `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:path=${home}/bus</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`);
const address = `unix:path=${home}/bus`;
const daemon = spawn('dbus-daemon', [`--config-file=${home}/bus.conf`, '--nofork'], { stdio: 'ignore' });
let players = null, called = [];
const play = state => players.stdin.write(`${JSON.stringify(state)}\n`);
let app;
async function start(name) {
  app = await electron.launch({
    executablePath: ELECTRON, cwd: repo,
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', DBUS_SESSION_BUS_ADDRESS: address },
  });
  const log = fs.createWriteStream(path.join(out, `${name}.log`));
  app.process().stdout.on('data', data => log.write(data));
  app.process().stderr.on('data', data => log.write(data));
  const pid = await app.evaluate(() => process.pid);
  hypr.clients = [client('0xa1', 'ATMOS', pid, [0, 0], [3072, 1728]), client('0xa2', 'Atmos Taskbar', pid, [0, 1674], [3072, 54])];
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
  for (const socket of hypr.events) socket.write('openwindow>>a2,1,atmos,Atmos Taskbar\n');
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

(async () => {
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    await until(() => fs.existsSync(path.join(home, 'bus')));
    players = spawn('python3', [path.join(__dirname, 'now-playing.py')], { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: address }, stdio: ['pipe', 'pipe', 'inherit'] });
    players.stdout.on('data', data => { for (const line of String(data).split('\n').filter(Boolean)) called.push(JSON.parse(line)); });
    current = 'launching';
    const { page, bar } = await start('first');
    const listed = await page.evaluate(async () => (await window.atmosCore.listPlugins()).filter(item => ['clock', 'now-playing'].includes(item.id)).map(item => [item.id, item.active, item.builtIn, item.access]));
    check('Clock and Now Playing come with Atmos, running and sandboxed, nothing to approve', JSON.stringify(listed) === JSON.stringify([['clock', true, true, 'sandboxed'], ['now-playing', true, true, 'sandboxed']]), listed);
    check('nothing playing: the clock alone', await keys(bar) === 'plugin:clock', await slots(bar));

    current = 'a song';
    const art = path.join(home, 'cover.png');
    fs.writeFileSync(art, await app.evaluate(({ nativeImage }) => { const px = Buffer.alloc(400 * 400 * 4); for (let i = 0; i < px.length; i += 4) { px[i] = 60 + (i >> 14); px[i + 1] = 90; px[i + 2] = 200; px[i + 3] = 255; } return nativeImage.createFromBitmap(px, { width: 400, height: 400 }).toPNG().toString('base64'); }), 'base64');
    const wide = path.join(home, 'wide.png');
    fs.writeFileSync(wide, await app.evaluate(({ nativeImage }) => { const px = Buffer.alloc(150 * 83 * 4); for (let i = 0; i < px.length; i += 4) { px[i] = 120; px[i + 1] = 60 + (i >> 9); px[i + 2] = 70; px[i + 3] = 255; } return nativeImage.createFromBitmap(px, { width: 150, height: 83 }).toPNG().toString('base64'); }), 'base64');
    play({ name: 'spotify', app: 'Spotify', title: 'A Song With <i>Quite</i> a Long Name to It', artist: 'The Band', status: 'Playing', position: 42, previous: false, art: `file://${art}` });
    const song = await until(async () => (await slots(bar)).find(item => item.key === 'plugin:now-playing'));
    check('a song starts: its title, cut, and artist, left of the clock, markup only text', song?.text === 'A Song With <i>Quite</i> a Long\u2026' && song.sub === 'The Band' && await keys(bar) === 'plugin:now-playing,plugin:clock', await slots(bar));
    await bar.screenshot({ path: path.join(out, 'playing.png') });

    current = 'its cover';
    const picture = () => bar.evaluate(() => { const image = document.querySelector('[data-tray="plugin:now-playing"] .taskbar-slot-image'); return image && [image.offsetWidth, image.offsetHeight, image.naturalWidth]; });
    check('its cover right of it, small and square', JSON.stringify(await until(async () => { const at = await picture(); return at?.[2] ? at : null; })) === '[32,32,256]', await picture());

    check('…the words against it', await bar.evaluate(() => { const at = name => document.querySelector(`[data-tray="plugin:now-playing"] .taskbar-slot-${name}`).getBoundingClientRect(); return Math.abs(at('image').left - at('sub').right - 8) < 1 && Math.abs(at('text').right - at('sub').right) < 1; }));
    // A recording's mark is laid out as the slots are: told of one, none is made.
    const recording = state => app.evaluate(({ BrowserWindow }, shown) => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('recording:changed', shown); }, state);
    await recording({ recording: true, started: Date.now() - 4000, bytes: 1.2e6 });
    await until(async () => await bar.evaluate(() => !document.querySelector('[data-tray="record"]').hidden));
    const lined = await bar.evaluate(() => {
      const at = (key, name) => document.querySelector(`[data-tray="${key}"] ${name}`).getBoundingClientRect(), near = (a, b) => Math.abs(a - b) < 0.6;
      const text = at('record', '.taskbar-slot-text'), sub = at('record', '.taskbar-slot-sub'), dot = at('record', '.taskbar-record-dot'), song = at('plugin:now-playing', '.taskbar-slot-text'), band = at('plugin:now-playing', '.taskbar-slot-sub');
      return { rows: near(text.top, song.top) && near(sub.top, band.top), ends: near(text.right, sub.right), dot: dot.left > text.right, words: document.querySelector('[data-tray="record"]').innerText.split(/\s*\n\s*/) };
    });
    check('a recording: how long over how big, on the song\'s two lines, its dot after them', lined.rows && lined.ends && lined.dot && /^0:0\d$/.test(lined.words[0]) && lined.words[1] === '1 MB', lined);
    await bar.screenshot({ path: path.join(out, 'recording.png') });
    await recording({ recording: false });

    current = 'a click';
    const dim = () => bar.evaluate(() => document.querySelector('[data-tray="plugin:now-playing"]').classList.contains('is-dim'));
    let before = Date.now();
    await bar.click('[data-tray="plugin:now-playing"]');
    check('a click pauses it: fainter', await until(dim) && JSON.stringify(called) === JSON.stringify([['spotify', 'PlayPause']]), called);
    details.dimmedIn = Date.now() - before;
    await bar.screenshot({ path: path.join(out, 'paused.png') });
    await bar.click('[data-tray="plugin:now-playing"]');
    check('another plays it', await until(async () => !(await dim())) && called.length === 2, called);
    check('nothing opened by it', !app.windows().some(w => !w.isClosed() && w.url().startsWith('atmos-app://local/slot.html')) && await bar.evaluate(() => document.querySelector('[data-tray="plugin:now-playing"]').getAttribute('aria-expanded') !== 'true'));
    play({ name: 'vlc', app: 'VLC', title: 'Some film', artist: '', status: 'Playing', art: `file://${wide}` });
    play({ name: 'spotify', status: 'Paused' });
    check('another player on instead: it\'s the one shown', await until(async () => (await slots(bar))[0].text === 'Some film'), await slots(bar));
    await bar.screenshot({ path: path.join(out, 'film.png') });
    await bar.click('[data-tray="plugin:now-playing"]');
    check('…and the one a click pauses', await until(dim) && JSON.stringify(called.at(-1)) === JSON.stringify(['vlc', 'PlayPause']), called);
    play({ name: 'spotify', gone: true }); play({ name: 'vlc', gone: true });
    check('the players gone: the slot empty', await until(async () => await keys(bar) === 'plugin:clock'), await slots(bar));

    current = 'a page of Atmos\'s own';
    await page.evaluate(() => {
      const rate = 8000, count = rate * 30, bytes = new DataView(new ArrayBuffer(44 + count * 2));
      const word = (at, text) => { for (let i = 0; i < text.length; i++) bytes.setUint8(at + i, text.charCodeAt(i)); };
      word(0, 'RIFF'); bytes.setUint32(4, 36 + count * 2, true); word(8, 'WAVEfmt '); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
      bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 2, true); bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); word(36, 'data'); bytes.setUint32(40, count * 2, true);
      for (let i = 0; i < count; i++) bytes.setInt16(44 + i * 2, Math.sin(i / 5) * 60, true);
      window.__tone = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Its own song', artist: 'Someone' });
      return window.__tone.play();
    });
    const own = await until(async () => (await slots(bar)).find(item => item.key === 'plugin:now-playing'), 12000);
    check('Atmos\'s own playing (Chromium\'s player, no pretence): there too', own?.text === 'Its own song' && own.sub === 'Someone', await slots(bar));
    check('…called Atmos', (await bar.getAttribute('[data-tray="plugin:now-playing"]', 'title')).endsWith('· Atmos'));
    await bar.click('[data-tray="plugin:now-playing"]');
    check('…and a click pauses it', await until(() => page.evaluate(() => window.__tone.paused)));

    current = 'switched off';
    const watching = () => { try { return require('child_process').execFileSync('pgrep', ['-P', String(app.process().pid), 'busctl'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { return []; } };
    // Started again: a player of Atmos's own closing would wake the watcher, which then ends by itself.
    await stop(); await start('again');
    await until(() => watching().length === 1);
    const watchers = watching();
    check('watched by one small process, while it runs', watchers.length === 1, watchers);
    await stop(); app = null;
    check('…and ended with Atmos', await until(() => watchers.every(pid => !fs.existsSync(`/proc/${pid}`)), 3000), watchers);
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) await stop();
    players?.kill(); daemon.kill();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
