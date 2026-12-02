// Set as Wallpaper on a page's animation (security review V33): made a video
// by Core, in the real Atmos on a Wayland display (headless sway will do).
// The animations are made here: a GIF (320×180, 12 frames of 200, 40, 0
// and 70 ms, half of every other frame see-through) and an animated WebP
// (256×144, 6 frames of 50 to 300 ms, its frames WebPs Chromium encoded),
// each handed to Core's web host as Atmos Browser hands it a page's image
// (atmos.web.wallpaper, a data: address, for a tab of Atmos's window).
//   - the desktop page is sent a video only (atmos-wallpaper://current/<n>),
//     never bytes; it plays it muted and looping in the wallpaper's own
//     <video>, at the animation's size, and loops back to the start in the
//     time the animation lasts;
//   - the file is Core's WebM in user data (wallpaper-video/<name>.webm,
//     0600): an EBML header and VP9, none of the site's bytes; its frames
//     at the animation's own times, the 0 ms frame shown for 100 ms (read
//     by Core's reader here, and by ffprobe where it's installed); each
//     frame, decoded by the desktop, is that frame's colour, and what was
//     see-through is the desktop's own colour;
//   - Atmos started again: the same video plays;
//   - the WebP after it: its video plays, in the GIF's place (one video
//     kept); one 4200×100 is scaled down to 3840×92; one longer than a
//     minute is refused, and the wallpaper stays; a GIF of one frame is a
//     still (a PNG), and the kept video goes.
// How long each one took to set is in the report (`timings`, ms).
// Usage: node scripts/e2e/wallpaper-animation.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), http = require('http');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');
const { isWebm, readVint } = require('../../core/js/core/webm.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'wallpaper-animation'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('wallpaper-animation.cjs: needs a Wayland display'); process.exit(2); }
const { env, installRoot } = isolatedEnv('atmos-wallpaper-animation-');
pageTaskbar(installRoot);
const kept = path.join(installRoot, 'wallpaper-video');

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 170000).unref();
const near = (a, b, within) => a.every((value, index) => Math.abs(value - b[index]) <= within);

// ── The animations ──────────────────────────────────────────────────────────

/** A GIF89a: 256 colours, each frame `width` × `height` palette indices (`transparent` the see-through one), LZW without compression (a clear code every 254). */
function gif({ width, height, palette, frames }) {
  const lzw = indices => {
    const packed = Buffer.alloc(Math.ceil((indices.length + indices.length / 254 + 4) * 9 / 8) + 2);
    let at = 0, acc = 0, bits = 0, run = 0;
    const put = code => { acc |= code << bits; bits += 9; while (bits >= 8) { packed[at++] = acc & 255; acc >>>= 8; bits -= 8; } };
    put(256);
    for (const index of indices) { if (run === 254) { put(256); run = 0; } put(index); run += 1; }
    put(257);
    if (bits) packed[at++] = acc & 255;
    const blocks = [Buffer.from([8])];
    for (let start = 0; start < at; start += 255) blocks.push(Buffer.from([Math.min(255, at - start)]), packed.subarray(start, Math.min(at, start + 255)));
    return Buffer.concat([...blocks, Buffer.from([0])]);
  };
  const screen = Buffer.alloc(7);
  screen.writeUInt16LE(width, 0);
  screen.writeUInt16LE(height, 2);
  screen[4] = 0xf7;
  const parts = [Buffer.from('GIF89a'), screen, Buffer.from(palette.flat()), Buffer.from([0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0])];
  for (const frame of frames) {
    // Restored to the background (see-through) after it: disposal 2.
    parts.push(Buffer.from([0x21, 0xf9, 4, (2 << 2) | 1, frame.delay & 255, frame.delay >> 8, 255, 0]));
    const descriptor = Buffer.alloc(10);
    descriptor[0] = 0x2c;
    descriptor.writeUInt16LE(width, 5);
    descriptor.writeUInt16LE(height, 7);
    parts.push(descriptor, lzw(frame.indices));
  }
  return Buffer.concat([...parts, Buffer.from([0x3b])]);
}

/** An animated WebP from still ones (Chromium's), each shown `duration` ms, not blended, of `width` × `height`. */
function animatedWebp({ width, height, frames }) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  };
  const u24 = value => Buffer.from([value & 255, (value >> 8) & 255, (value >> 16) & 255]);
  const vp8x = Buffer.concat([Buffer.from([0x02 | 0x10, 0, 0, 0]), u24(width - 1), u24(height - 1)]);
  const anim = Buffer.from([0, 0, 0, 0, 0, 0]);
  const anmf = frames.map(({ still, duration }) => {
    // The still's image chunks (ALPH, VP8 or VP8L), not its VP8X or colour profile (ICCP).
    const inner = [];
    for (let at = 12; at + 8 <= still.length;) {
      const type = still.toString('latin1', at, at + 4);
      const size = still.readUInt32LE(at + 4);
      if (['ALPH', 'VP8 ', 'VP8L'].includes(type)) inner.push(still.subarray(at, at + 8 + size + (size % 2)));
      at += 8 + size + (size % 2);
    }
    return chunk('ANMF', Buffer.concat([u24(0), u24(0), u24(width - 1), u24(height - 1), u24(duration), Buffer.from([0x02]), ...inner]));
  });
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', vp8x), chunk('ANIM', anim), ...anmf]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

// The GIF: frame i's left half is colour i; its right half that colour too
// on odd frames and see-through on even ones. 200, 40, 0 (100) and 70 ms.
const GIF_COLOURS = Array.from({ length: 12 }, (_, index) => [(index * 73 + 40) % 256, (index * 151 + 90) % 256, (index * 47 + 200) % 256]);
const GIF_MS = Array.from({ length: 12 }, (_, index) => [20, 4, 0, 7][index % 4]);
const GIF_SHOWN = GIF_MS.map(delay => (delay <= 1 ? 100 : delay * 10));
function gifBytes() {
  const width = 320, height = 180;
  const palette = Array.from({ length: 256 }, (_, index) => GIF_COLOURS[index] || [0, 0, 0]);
  const frames = GIF_COLOURS.map((_, index) => {
    const indices = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) indices[y * width + x] = x >= width / 2 && index % 2 === 0 ? 255 : index;
    return { indices, delay: GIF_MS[index] };
  });
  return gif({ width, height, palette, frames });
}
const WEBP_COLOURS = [[220, 40, 40], [40, 200, 60], [50, 80, 230], [230, 210, 40], [200, 60, 220], [40, 210, 210]];
const WEBP_MS = [50, 100, 150, 200, 250, 300];
const starts = shown => shown.map((_, index) => shown.slice(0, index).reduce((sum, ms) => sum + ms, 0));

/** The frames' times in a WebM (ms), its Duration, and its codec: read element by element. */
function webmFrames(bytes) {
  const MASTER = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0]);
  const found = { times: [], duration: null, codec: null, lastDuration: null };
  const walk = (start, end, clusterTime = 0) => {
    for (let at = start; at < end;) {
      const id = readVint(bytes, at, { marker: true });
      const size = readVint(bytes, at + id.length);
      const body = at + id.length + size.length;
      if (id.value === 0x1f43b675) {
        const timecode = readVint(bytes, body + 1);
        walk(body, body + size.value, bytes.readUIntBE(body + 1 + timecode.length, timecode.value));
      } else if (MASTER.has(id.value)) walk(body, body + size.value, clusterTime);
      else if (id.value === 0xa3 || id.value === 0xa1) found.times.push(clusterTime + bytes.readInt16BE(body + 1));
      else if (id.value === 0x4489) found.duration = bytes.readDoubleBE(body);
      else if (id.value === 0x86) found.codec = bytes.toString('latin1', body, body + size.value);
      else if (id.value === 0x9b) found.lastDuration = bytes.readUIntBE(body, size.value);
      at = body + size.value;
    }
  };
  const header = readVint(bytes, 4);
  walk(4 + header.length + header.value, bytes.length);
  return found;
}

/** ffprobe's frame times (ms), where it's installed; else null. */
function ffprobeFrames(file) {
  try {
    const text = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', file], { encoding: 'utf8', timeout: 20000 });
    const probe = JSON.parse(text);
    return { codec: probe.streams[0].codec_name, size: [probe.streams[0].width, probe.streams[0].height], times: probe.frames.map(frame => Math.round(Number(frame.pts_time) * 1000)) };
  } catch { return null; }
}

// ── Atmos ───────────────────────────────────────────────────────────────────

let app = null, page = null;
async function launch() {
  app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo, env: { ...env, HYPRLAND_INSTANCE_SIGNATURE: '' } });
  page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
  // What the main process sends the desktop page for each wallpaper: its keys, and the size of any bytes.
  await app.evaluate(({ webContents }) => {
    const desktop = webContents.getAllWebContents().find(contents => /^atmos-app:\/\/local\/index\.html/.test(contents.getURL()));
    globalThis.__applied = [];
    const send = desktop.send.bind(desktop);
    const shape = value => (ArrayBuffer.isView(value) ? { bytes: value.byteLength } : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)])) : value);
    desktop.send = (channel, ...args) => { if (channel === 'wallpaper:apply') globalThis.__applied.push(shape(args[1])); return send(channel, ...args); };
  });
}
const applied = () => app.evaluate(() => globalThis.__applied.splice(0));
const desktopColour = () => app.evaluate(({ webContents, BrowserWindow }) => BrowserWindow.fromWebContents(webContents.getAllWebContents().find(contents => /^atmos-app:\/\/local\/index\.html/.test(contents.getURL()))).getBackgroundColor());

/** A tab of Atmos Browser's (the address typed loads in a <webview> of Atmos's window): its contents' id. */
async function openTab(site) {
  const panel = () => page.frames().find(frame => /plugin%3Abrowser&surface=panel/.test(frame.url()));
  for (let i = 0; i < 50 && !(await panel()?.evaluate(() => !!document.querySelector('.br-address-input')).catch(() => false)); i++) await sleep(200);
  // Typed again if the first went nowhere (the panel still settling as Atmos starts).
  for (let attempt = 0; attempt < 3; attempt++) {
    await panel().focus('.br-address-input');
    await panel().evaluate(() => { document.querySelector('.br-address-input').value = ''; });
    await page.keyboard.type(`${site}/`);
    await page.keyboard.press('Enter');
    for (let i = 0; i < 25; i++) {
      const id = await app.evaluate(({ webContents }) => webContents.getAllWebContents().find(contents => contents.getType() === 'webview' && contents.getTitle() === 'Wallpaper page')?.id ?? null);
      if (id) return id;
      await sleep(200);
    }
  }
  return null;
}
/** Set as Wallpaper on that tab, as Atmos Browser asks: null, or what went wrong (as the tab says it). How long each took is in the report. */
const timings = {};
async function setFromPage(tab, url) {
  const started = Date.now();
  const error = await page.evaluate(([id, address]) => window.atmosCore.web.command(id, 'wallpaper', address).then(() => null, caught => String(caught.message)), [tab, url]);
  timings[current] = Date.now() - started;
  return error && error.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/** The desktop's wallpaper now. */
const wallpaperNow = () => page.evaluate(() => {
  const video = document.querySelector('.wallpaper-video');
  return {
    image: document.querySelector('.wallpaper-image')?.style.backgroundImage || null,
    video: video ? { src: video.getAttribute('src'), paused: video.paused, loop: video.loop, muted: video.muted, width: video.videoWidth, height: video.videoHeight, duration: video.duration } : null,
  };
});
async function playing() {
  let now = null;
  for (let i = 0; i < 80; i++) {
    now = await wallpaperNow();
    if (now.video && !now.video.paused && now.video.width) return now;
    await sleep(150);
  }
  return now;
}

/** The desktop's video's currentTime every 30 ms for `ms`: how long between its loops back to the start. */
const loops = ms => page.evaluate(async span => {
  const video = document.querySelector('.wallpaper-video');
  const wraps = [];
  let last = video.currentTime;
  const end = performance.now() + span;
  while (performance.now() < end) {
    await new Promise(resolve => setTimeout(resolve, 30));
    if (video.currentTime < last - 0.05) wraps.push(performance.now());
    last = video.currentTime;
  }
  return { wraps: wraps.slice(1).map((at, index) => Math.round(at - wraps[index])), count: wraps.length, paused: video.paused };
}, ms);

/** The video at `url`, decoded in the desktop page and drawn at each of `times` (s): the pixels at `points` ([x, y] as fractions). */
const framesAt = (url, times, points) => page.evaluate(async ([address, seconds, where]) => {
  const video = document.createElement('video');
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.src = address;
  await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error(video.error?.message || 'no video')); });
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const found = [];
  for (const time of seconds) {
    video.currentTime = time;
    await new Promise(resolve => { video.onseeked = resolve; });
    context.drawImage(video, 0, 0);
    found.push(where.map(([x, y]) => [...context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data.slice(0, 3)]));
  }
  video.removeAttribute('src');
  video.load();
  return found;
}, [url, times, points]);

const keptFiles = () => { try { return fs.readdirSync(kept).sort(); } catch { return []; } };
const hex = colour => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16));

(async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Wallpaper page</title><body>animations</body>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = `127.0.0.1:${server.address().port}`;
  try {
    current = 'a GIF from a page';
    await launch();
    let tab = await openTab(site);
    check('a tab of Atmos Browser to ask from', tab, tab);
    const site1 = gifBytes();
    fs.writeFileSync(path.join(out, 'animation.gif'), site1);
    const refused = await setFromPage(tab, `data:image/gif;base64,${site1.toString('base64')}`);
    check('the GIF is set as the wallpaper', refused === null, refused);
    const sent = await applied();
    check('the desktop page is sent a video only: its address, no bytes', sent.length === 1 && sent[0].video?.url?.startsWith('atmos-wallpaper://current/') && sent[0].type === 'video/webm'
      && JSON.stringify(sent).indexOf('"bytes"') === -1, sent);
    const shown = await playing();
    const gifTotal = GIF_SHOWN.reduce((sum, ms) => sum + ms, 0);
    check('the desktop plays it muted and looping in the wallpaper\'s own <video>, at the GIF\'s size, no image behind it',
      shown.video && shown.video.src === sent[0]?.video?.url && shown.video.loop && shown.video.muted && shown.video.width === 320 && shown.video.height === 180 && shown.image === 'none', shown);
    check('it lasts as the GIF does (each frame\'s own time, 0 ms as 100)', Math.abs(shown.video?.duration * 1000 - gifTotal) < 2, { duration: shown.video?.duration, expected: gifTotal / 1000 });
    const files = keptFiles();
    const file = path.join(kept, files[0] || 'none');
    const bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
    fs.writeFileSync(path.join(out, 'animation.webm'), bytes);
    check('kept in user data as Core\'s WebM (wallpaper-video/web-wallpaper.webm, 0600), none of the site\'s bytes', files.length === 1 && files[0] === 'web-wallpaper.webm'
      && (fs.statSync(file).mode & 0o777) === 0o600 && isWebm(bytes) && !bytes.includes(site1.subarray(800, 864)) && !bytes.includes('GIF89a'), { files });
    const read = webmFrames(bytes);
    check('its frames at the GIF\'s own times, VP9, the last shown until the end', read.codec === 'V_VP9' && JSON.stringify(read.times) === JSON.stringify(starts(GIF_SHOWN))
      && read.duration === gifTotal && read.lastDuration === GIF_SHOWN.at(-1), { read, expected: starts(GIF_SHOWN) });
    const probed = ffprobeFrames(file);
    if (probed) check('ffprobe reads it the same: VP9, 320×180, the same frame times', probed.codec === 'vp9' && probed.size.join() === '320,180' && JSON.stringify(probed.times) === JSON.stringify(starts(GIF_SHOWN)), probed);
    else console.log('(no ffprobe here: its check skipped)');
    const background = hex(await desktopColour());
    const middles = starts(GIF_SHOWN).map((start, index) => (start + GIF_SHOWN[index] / 2) / 1000);
    const colours = await framesAt(shown.video.src, middles, [[0.25, 0.5], [0.75, 0.5]]);
    const wrong = colours.map(([left, right], index) => ({ index, left, right, want: GIF_COLOURS[index], see: index % 2 ? GIF_COLOURS[index] : background }))
      .filter(({ left, right, want, see }) => !near(left, want, 14) || !near(right, see, 14));
    check('each frame, decoded by the desktop, is that frame\'s colour at its own time; what was see-through is the desktop\'s colour', wrong.length === 0, { background, wrong });
    const looped = await loops(gifTotal * 3 + 400);
    check('it loops back to the start, again and again, in the time the GIF lasts', looped.count >= 3 && !looped.paused && looped.wraps.every(ms => Math.abs(ms - gifTotal) < 250), { ...looped, expected: gifTotal });
    await page.screenshot({ path: path.join(out, '01-gif.png') });

    current = 'started again';
    await app.close();
    await launch();
    const again = await playing();
    check('Atmos started again: the same video plays (the WebM, not the GIF)', again.video && /^atmos-wallpaper:\/\/current\//.test(again.video.src) && again.video.width === 320 && keptFiles().join() === 'web-wallpaper.webm', { again, files: keptFiles() });
    tab = await openTab(site);

    current = 'an animated WebP';
    const stills = await page.evaluate(async ([colours, size]) => Promise.all(colours.map(async ([r, g, b], index) => {
      const canvas = new OffscreenCanvas(size[0], size[1]);
      const context = canvas.getContext('2d');
      context.fillStyle = `rgb(${r},${g},${b})`;
      context.fillRect(0, 0, size[0] / 2, size[1]);
      if (index % 2) context.fillRect(size[0] / 2, 0, size[0] / 2, size[1]);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 1 })).arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    })), [WEBP_COLOURS, [256, 144]]);
    const webp = animatedWebp({ width: 256, height: 144, frames: stills.map((still, index) => ({ still: Buffer.from(still, 'base64'), duration: WEBP_MS[index] })) });
    fs.writeFileSync(path.join(out, 'animation.webp'), webp);
    const webpRefused = await setFromPage(tab, `data:image/webp;base64,${webp.toString('base64')}`);
    const webpSent = await applied();
    const webpShown = await playing();
    check('an animated WebP is set too: a video only to the desktop, at its size, playing',
      webpRefused === null && webpSent.length === 1 && webpSent[0].video?.url && webpShown.video?.width === 256 && webpShown.video?.height === 144, { webpRefused, webpSent, webpShown });
    check('…and kept in place of the GIF\'s: one video in the folder, the WebP\'s', keptFiles().join() === 'web-wallpaper.webm' && webmFrames(fs.readFileSync(path.join(kept, 'web-wallpaper.webm'))).times.length === 6, keptFiles());
    const webpFile = fs.readFileSync(path.join(kept, 'web-wallpaper.webm'));
    fs.writeFileSync(path.join(out, 'animated-webp.webm'), webpFile);
    check('its frames at the WebP\'s own times', JSON.stringify(webmFrames(webpFile).times) === JSON.stringify(starts(WEBP_MS)) && webmFrames(webpFile).duration === 1050, webmFrames(webpFile));
    const webpColours = await framesAt(webpShown.video.src, starts(WEBP_MS).map((start, index) => (start + WEBP_MS[index] / 2) / 1000), [[0.25, 0.5], [0.75, 0.5]]);
    const webpWrong = webpColours.map(([left, right], index) => ({ index, left, right, want: WEBP_COLOURS[index], see: index % 2 ? WEBP_COLOURS[index] : background }))
      .filter(({ left, right, want, see }) => !near(left, want, 14) || !near(right, see, 14));
    check('each WebP frame is its colour at its time; see-through is the desktop\'s colour', webpWrong.length === 0, webpWrong);

    current = 'larger than 4K';
    const wide = await page.evaluate(async () => Promise.all(['#c03030', '#3030c0'].map(async colour => {
      const canvas = new OffscreenCanvas(4200, 100);
      const context = canvas.getContext('2d');
      context.fillStyle = colour;
      context.fillRect(0, 0, 4200, 100);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 1 })).arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    })));
    const wideWebp = animatedWebp({ width: 4200, height: 100, frames: wide.map(still => ({ still: Buffer.from(still, 'base64'), duration: 500 })) });
    const wideRefused = await setFromPage(tab, `data:image/webp;base64,${wideWebp.toString('base64')}`);
    await applied();
    const wideShown = await playing();
    check('4200×100 is scaled down to 3840×92 (4K at most, its shape kept, even sides)', wideRefused === null && wideShown.video?.width === 3840 && wideShown.video?.height === 92, { wideRefused, wideShown });

    current = 'over a minute';
    const long = animatedWebp({ width: 256, height: 144, frames: stills.slice(0, 2).map(still => ({ still: Buffer.from(still, 'base64'), duration: 31_000 })) });
    const before = await wallpaperNow();
    const longRefused = await setFromPage(tab, `data:image/webp;base64,${long.toString('base64')}`);
    check('longer than a minute: refused, saying so, and the wallpaper stays', longRefused === 'That animation lasts more than a minute: the wallpaper takes at most 60 seconds'
      && (await applied()).length === 0 && (await wallpaperNow()).video?.src === before.video?.src, { longRefused });

    current = 'a GIF of one frame';
    const one = gif({ width: 8, height: 8, palette: Array.from({ length: 256 }, () => [10, 120, 200]), frames: [{ indices: new Uint8Array(64), delay: 10 }] });
    const oneRefused = await setFromPage(tab, `data:image/gif;base64,${one.toString('base64')}`);
    const oneSent = await applied();
    await sleep(500);
    const still = await wallpaperNow();
    check('a GIF of one frame is a still: Core\'s PNG, no video, and the kept video goes', oneRefused === null && oneSent[0]?.type === 'image/png' && oneSent[0]?.bytes?.bytes > 0
      && !still.video && /^url\("blob:/.test(still.image || '') && keptFiles().length === 0, { oneRefused, oneSent, still, files: keptFiles() });
    await page.screenshot({ path: path.join(out, '02-still.png') });
  } catch (error) {
    check(`finished (stopped at: ${current})`, false, String(error.stack || error));
  } finally {
    try { await app?.close(); } catch { /* gone */ }
    server.close();
  }
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total: Object.keys(checks).length, checks, details, timings };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  process.exit(passed === report.total ? 0 : 1);
})();
