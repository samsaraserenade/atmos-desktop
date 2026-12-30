// Video wallpapers (core/system/wallpaper engine.js; wallpaper-source.cjs;
// wallpaper-visibility.cjs), in the Atmos session with the shell's windows,
// on a Wayland display (headless sway will do), against a stand-in for
// Hyprland in this run's own runtime folder. The clips are made here (the
// page's recorder): a 1080p H.264 MP4 and a WebM, in one folder with a PNG,
// a GIF and a "video" that isn't one.
//   - an MP4 chosen in Settings (Appearance → Choose…) plays as the
//     wallpaper, muted and looping, from its own place
//     (atmos-wallpaper://current/<n>), nothing of it kept in Atmos's
//     storage; Settings says it's your video; its thumbnail is a frame of it;
//   - it pauses while a fullscreen window has the keyboard, while a window
//     covers all of the work area, and while the screen is locked
//     (atmos-control screen-locked; and plays again with no "unlocked" once
//     no locker is running), and plays again after each; the session's log
//     says why;
//   - rev/wallpaper next goes on to the WebM in the same folder;
//   - Atmos started again: the WebM plays again;
//   - an image (PNG) and a GIF chosen after it show as before, the video gone;
//   - a file called .mp4 that isn't one is refused, and the wallpaper stays.
// Usage: node scripts/e2e/wallpaper-video.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net'), zlib = require('zlib');
const { isolatedEnv, atmosWindow, settingsPage } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'wallpaper-video'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('wallpaper-video.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 420000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

/** A size × size PNG of one colour. */
function png([r, g, b], size) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const length = Buffer.alloc(4); length.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([length, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
// A 1×1 GIF.
const GIF = Buffer.from('R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

const { home, env } = isolatedEnv('atmos-wallpaper-video-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const folder = path.join(home, 'Videos', 'Wallpapers');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, 'a.png'), png([200, 40, 40], 64));
fs.writeFileSync(path.join(folder, 'b.gif'), GIF);
fs.writeFileSync(path.join(folder, 'fake.mp4'), Buffer.from('#!/bin/sh\necho this is not a video, padding to be long enough\n'));
const say = word => fs.writeFileSync(path.join(runtime, 'atmos', 'control'), `${word}\n`);

const hypr = { clients: [], sockets: new Set() };
const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
}));
const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
const send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };

let logText = '';
async function launch() {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--autoplay-policy=no-user-gesture-required'],
    cwd: repo,
    env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', data => { logText += String(data); });
  const pid = await app.evaluate(() => process.pid);
  hypr.client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
  hypr.clients = [hypr.client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
  send('activewindowv2>>a1');
  return { app, page };
}
async function quit(app) {
  const exited = new Promise(resolve => app.process().once('exit', resolve));
  app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
  if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) { try { app.process().kill('SIGKILL'); } catch { /* gone */ } }
}

/** The wallpaper as drawn: its video (src, playing, time) or its image. */
const drawn = page => page.evaluate(() => {
  const video = document.querySelector('.wallpaper-video');
  const image = document.querySelector('.wallpaper-image');
  return { src: video?.getAttribute('src') ?? null, paused: video ? video.paused : null, time: video ? Math.round(video.currentTime * 100) / 100 : null, width: video?.videoWidth ?? null, image: image ? image.style.backgroundImage.slice(0, 40) : null };
});
/** Playing now: its time moves on over half a second. */
async function playing(page) {
  const a = await drawn(page);
  await sleep(600);
  const b = await drawn(page);
  return a.src && b.paused === false && b.time !== a.time;
}
const waitPaused = (page, paused) => waitFor(() => drawn(page), value => value.paused === paused, 50, 100);

(async () => {
  let app = null;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    let page;
    ({ app, page } = await launch());

    current = 'the clips made';
    const clip = (mime, width, height) => page.evaluate(async ([mime, width, height]) => {
      if (!MediaRecorder.isTypeSupported(mime)) return `unsupported ${mime}`;
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const g = canvas.getContext('2d', { alpha: false });
      const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: mime, videoBitsPerSecond: 4e6 });
      const parts = []; recorder.ondataavailable = event => parts.push(event.data);
      recorder.start();
      for (let t = 0; t < 60; t++) {
        g.fillStyle = `hsl(${(t * 6) % 360},60%,45%)`; g.fillRect(0, 0, width, height);
        g.fillStyle = '#fff'; g.fillRect((t * 29) % width, height / 3, width / 8, height / 3);
        await new Promise(r => setTimeout(r, 33));
      }
      recorder.stop(); await new Promise(r => { recorder.onstop = r; });
      return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
    }, [mime, width, height]);
    const mp4 = await clip('video/mp4;codecs=avc1.640028', 1920, 1080);
    const webm = await clip('video/webm;codecs=vp9', 640, 360);
    if (typeof mp4 === 'string' || typeof webm === 'string') throw new Error(`no clip: ${mp4} ${webm}`.slice(0, 200));
    fs.writeFileSync(path.join(folder, 'clip.mp4'), Buffer.from(mp4));
    fs.writeFileSync(path.join(folder, 'loop.webm'), Buffer.from(webm));

    current = 'an MP4 chosen in Settings';
    await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openSettingsPage('appearance'));
    const settings = await settingsPage(app, page);
    const choose = async file => {
      await settings.locator('.wallpaper-choose').scrollIntoViewIfNeeded().catch(() => {});
      const [chooser] = await Promise.all([settings.waitForEvent('filechooser', { timeout: 10000 }), settings.click('.wallpaper-choose')]);
      await chooser.setFiles(path.join(folder, file));
    };
    await choose('clip.mp4');
    const shown = await waitFor(() => drawn(page), value => value.src && value.width > 0, 80, 150);
    const plays = await playing(page);
    const stored = await page.evaluate(async () => !!(await (await import('atmos-core/shared/persist.js')).loadAsset('wallpaper:image')));
    const status = await waitFor(() => settings.evaluate(() => document.querySelector('.wallpaper-image-status')?.textContent || ''), text => /video/.test(text));
    const accepts = await settings.evaluate(() => document.querySelector('.wallpaper-file')?.accept);
    check('an MP4 chosen in Settings plays as the wallpaper, muted and looping, from its own place (atmos-wallpaper:), nothing of it in Atmos\'s storage; Settings says it\'s your video and takes videos',
      /^atmos-wallpaper:\/\/current\/\d+$/.test(shown.src || '') && shown.width === 1920 && plays && !stored && /Your own video: clip\.mp4/.test(status) && /video\/mp4/.test(accepts) && /\.webm/.test(accepts) && !shown.image?.includes('url'),
      { shown, plays, stored, status, accepts });
    const muted = await page.evaluate(() => { const v = document.querySelector('.wallpaper-video'); return { muted: v.muted, loop: v.loop }; });
    check('…muted and looping', muted.muted && muted.loop, muted);

    current = 'its thumbnail';
    const thumb = await page.evaluate(async () => {
      const { getCapability } = await import('atmos-core/plugins/renderer-capabilities.js');
      const url = await getCapability('visual.wallpaper').getThumbnail(160);
      if (typeof url !== 'string') return { url };
      const img = new Image(); img.src = url; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
      return { kind: url.slice(0, 23), width: img.width, height: img.height, brightness: Math.round(sum / (d.length / 4) / 3) };
    });
    check('its thumbnail (what extensions get) is a frame of the video: a JPEG at the video\'s shape, not black',
      thumb.kind === 'data:image/jpeg;base64,' && thumb.width === 160 && thumb.height === 90 && thumb.brightness > 20, thumb);

    current = 'a fullscreen window';
    hypr.clients = [...hypr.clients.map(item => ({ ...item, focusHistoryID: 1 })), hypr.client('0xd1', 'Momentum', { class: 'momentum', pid: 4242, fullscreen: 2, focusHistoryID: 0 })];
    send('openwindow>>d1,1,momentum,Momentum'); send('activewindowv2>>d1'); send('fullscreen>>1');
    const underGame = await waitPaused(page, true);
    hypr.clients = hypr.clients.filter(item => item.address !== '0xd1').map(item => (item.address === '0xa1' ? { ...item, focusHistoryID: 0 } : item));
    send('closewindow>>d1'); send('activewindowv2>>a1'); send('fullscreen>>0');
    await waitPaused(page, false);
    const afterGame = await playing(page);
    check('paused while a fullscreen window has the keyboard (a game), playing again once it\'s gone', underGame.paused === true && afterGame, { underGame, afterGame });

    current = 'a window over all of it';
    hypr.clients = [...hypr.clients.map(item => ({ ...item, focusHistoryID: 1 })), hypr.client('0xe1', 'Editor', { class: 'foot', pid: 4243, at: [0, 0], size: [3072, 1674], focusHistoryID: 0 })];
    send('openwindow>>e1,1,foot,Editor'); send('activewindowv2>>e1');
    const covered = await waitPaused(page, true);
    hypr.clients = hypr.clients.map(item => (item.address === '0xe1' ? { ...item, size: [1200, 800], at: [300, 200] } : item));
    send('movewindowv2>>e1,1,1');
    await waitPaused(page, false);
    const uncovered = await playing(page);
    hypr.clients = hypr.clients.filter(item => item.address !== '0xe1').map(item => (item.address === '0xa1' ? { ...item, focusHistoryID: 0 } : item));
    send('closewindow>>e1'); send('activewindowv2>>a1');
    check('paused while a window covers all of the work area (maximised), playing again once it doesn\'t', covered.paused === true && uncovered, { covered, uncovered });

    current = 'the screen locked';
    await sleep(500);
    say('screen-locked');
    const locked = await waitPaused(page, true);
    say('screen-unlocked');
    await waitPaused(page, false);
    const unlocked = await playing(page);
    say('screen-locked');
    await waitPaused(page, true);
    // No "unlocked" this time: no locker is running, so Atmos finds it unlocked by itself within 5 s.
    const byItself = await waitFor(() => drawn(page), value => value.paused === false, 80, 150);
    check('paused while the screen is locked (atmos-lock says so), playing again when unlocked, and by itself once no locker is running',
      locked.paused === true && unlocked && byItself.paused === false, { locked, unlocked, byItself });
    check('…the session\'s log says why each time',
      /\[wallpaper\] can't be seen: a fullscreen window has the keyboard \(momentum\)/.test(logText) && /\[wallpaper\] can't be seen: covered by "Editor"/.test(logText)
        && /\[wallpaper\] can't be seen: the screen is locked/.test(logText) && /\[wallpaper\] can be seen/.test(logText),
      logText.split('\n').filter(line => line.includes('[wallpaper]')));

    current = 'rev/wallpaper next';
    const said = await page.evaluate(async () => { const detail = { action: 'next' }; window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail })); return await detail.said; });
    const next = await waitFor(() => drawn(page), value => value.width === 640, 80, 150);
    check('rev/wallpaper next goes on to the WebM in the same folder, playing', said === null && next.width === 640 && await playing(page), { said, next });

    current = 'Atmos started again';
    await quit(app); app = null;
    ({ app, page } = await launch());
    const again = await waitFor(() => drawn(page), value => value.width === 640 && value.paused === false, 100, 150);
    check('Atmos started again: the WebM plays as the wallpaper again', again.width === 640 && await playing(page), again);
    await page.screenshot({ path: path.join(out, 'video-wallpaper.png') });

    current = 'an image and a GIF after it';
    await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openSettingsPage('appearance'));
    const settings2 = await settingsPage(app, page);
    const choose2 = async file => {
      const [chooser] = await Promise.all([settings2.waitForEvent('filechooser', { timeout: 10000 }), settings2.click('.wallpaper-choose')]);
      await chooser.setFiles(path.join(folder, file));
    };
    await choose2('a.png');
    const image = await waitFor(() => drawn(page), value => value.src === null && /url\("blob:/.test(value.image || ''), 60, 150);
    const imageStored = await page.evaluate(async () => (await (await import('atmos-core/shared/persist.js')).loadAsset('wallpaper:image'))?.type || null);
    const gifSaid = await page.evaluate(async () => { const detail = { action: 'next' }; window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail })); return await detail.said; });
    const gif = await waitFor(() => page.evaluate(async () => (await (await import('atmos-core/shared/persist.js')).loadAsset('wallpaper:image'))?.type || null), type => type === 'image/gif', 40, 150);
    const gifDrawn = await drawn(page);
    check('an image (PNG) chosen after it shows as before, kept in Atmos\'s storage, the video gone; rev/wallpaper next then shows the GIF',
      image.src === null && imageStored === 'image/png' && gifSaid === null && gif === 'image/gif' && gifDrawn.src === null && /url\("blob:/.test(gifDrawn.image || ''), { image, imageStored, gifSaid, gif, gifDrawn });

    current = 'a fake video refused';
    const before = await drawn(page);
    await choose2('fake.mp4');
    const refusedStatus = await waitFor(() => settings2.evaluate(() => document.querySelector('.wallpaper-image-status')?.textContent || ''), text => /can’t be a wallpaper/.test(text));
    const after = await drawn(page);
    check('a file called .mp4 that isn\'t a video is refused (Settings says so), and the wallpaper stays as it was',
      /can’t be a wallpaper/.test(refusedStatus) && after.src === null && after.image === before.image, { refusedStatus, before, after });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) await quit(app);
    requests.close(); events.close();
    fs.writeFileSync(path.join(out, 'atmos.log'), logText);
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
