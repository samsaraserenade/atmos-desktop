// Video decoded by the NVIDIA GPU (linux/atmos-run: VA-API through
// nvidia-vaapi-driver), in the Atmos session with the shell's windows, on a
// Wayland display drawn by the NVIDIA GPU (a headless sway with
// WLR_RENDER_DRM_DEVICE on its render node will do), against a stand-in for
// Hyprland, with the GPU on (the only e2e that is). Atmos is started twice,
// with what `atmos-run` would give it (ATMOS_RUN_DRY=1): as it would be
// without the NVIDIA driver, then with it. Each time Atmos Browser plays a 4K
// H.264 video (made in the page: browser-pages.cjs /video).
//   - without: Chromium's software decoder, and the CPU it takes;
//   - with: VaapiVideoDecoder (a platform decoder), the picture not black,
//     far less CPU; the session's log says the NVIDIA VA-API driver is in the
//     GPU process; the GPU process never ends; the taskbar's and the
//     Browser's windows still draw.
// Exits 2 (skipped) where atmos-run wouldn't ask for NVIDIA's decoding (no
// nvidia-vaapi-driver, no NVIDIA card).
// Usage: node scripts/e2e/video-decode.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { spawnSync } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { startPages } = require('./browser-pages.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'video-decode'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('video-decode.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 420000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

/** What atmos-run would start Atmos with on this machine (nothing of your own environment: a home of its own). */
function atmosRun() {
  const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'atmos-run-dry-'));
  const result = spawnSync('bash', [path.join(repo, 'linux', 'atmos-run')], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_RUN_DRY: '1' } });
  fs.rmSync(home, { recursive: true, force: true });
  const lines = result.stdout.trim().split('\n');
  return {
    args: lines.filter(line => line.startsWith('arg ')).map(line => line.slice(4)),
    env: Object.fromEntries(lines.filter(line => line.startsWith('env ')).map(line => line.slice(4).split('=')).filter(([, value]) => value)),
    note: lines.find(line => line.startsWith('note '))?.slice(5) || '',
  };
}

/** Atmos started (`nvidia`: with atmos-run's NVIDIA arguments and variables), its Browser playing the 4K video; what was seen. */
async function playIn({ nvidia, pages, runSetup, name }) {
  const A = pages.http('alpha.test');
  const { home, env } = isolatedEnv(`atmos-video-decode-${name}-`);
  // Never your own VA-API variables: only atmos-run's, and only for the NVIDIA run.
  delete env.LIBVA_DRIVER_NAME; delete env.NVD_BACKEND;
  if (nvidia) Object.assign(env, runSetup.env);
  const extraArgs = nvidia ? runSetup.args.filter(arg => arg.startsWith('--enable-features=') || arg.startsWith('--hardware-video-device-path=')) : [];
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], sockets: new Set() };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  const send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };
  const seen = { name };
  let app = null;
  const logText = [];
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    // The GPU on (no --disable-gpu): what's measured is the GPU's decoding.
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--ozone-platform=wayland', '--host-resolver-rules=MAP *.test 127.0.0.1', '--autoplay-policy=no-user-gesture-required', ...extraArgs],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const log = fs.createWriteStream(path.join(out, `atmos-${name}.log`));
    for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', data => { log.write(data); logText.push(String(data)); });
    seen.args = extraArgs;
    seen.gpuGone = 0;
    await app.evaluate(({ app: electronApp }) => { globalThis.__gpuGone = 0; electronApp.on('child-process-gone', (_e, d) => { if (d.type === 'GPU') globalThis.__gpuGone += 1; }); });
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    const browserPage = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=browser')) || null;
    const bootFrame = p => p?.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=boot')) || null;
    await waitFor(async () => (await bootFrame(browserPage())?.evaluate(() => !!window.__browserEngine)) ?? false, Boolean, 100, 200);
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('browser'));
    hypr.clients = [...hypr.clients, client('0xb1', 'Browser', { at: [100, 80], size: [2400, 1500] })];
    send('openwindow>>b1,1,atmos,Browser');
    await sleep(1500);
    await bootFrame(browserPage()).evaluate(url => window.__browserEngine.navigate(window.__browserEngine.selectedId(), url), `${A}/video`);
    // The tab's page, its decoder seen through DevTools' Media domain.
    const guestId = await waitFor(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().find(c => c.getType() === 'webview' && c.getTitle() === 'Video page')?.id ?? null), Boolean, 80, 200);
    await app.evaluate(({ webContents }, id) => {
      const guest = webContents.fromId(id);
      globalThis.__media = {};
      guest.debugger.attach('1.3');
      guest.debugger.on('message', (_e, method, params) => {
        if (method === 'Media.playerPropertiesChanged') for (const p of params.properties) globalThis.__media[p.name] = p.value;
        if (method === 'Media.playerErrorsRaised') globalThis.__media.errors = [...(globalThis.__media.errors || []), ...params.errors.map(e => e.errorType)];
      });
      return guest.debugger.sendCommand('Media.enable');
    }, guestId);
    const inGuest = code => app.evaluate(({ webContents }, [id, code]) => webContents.fromId(id).executeJavaScript(code, true), [guestId, code]);
    seen.state = await waitFor(() => inGuest('window.__video'), state => state !== 'recording' && state !== undefined, 120, 250);
    await sleep(3000);
    // CPU of every Atmos process over 12 s of playback, in cores (from /proc: utime + stime).
    const ticks = () => app.evaluate(({ app: electronApp }) => {
      const fsm = process.mainModule.require('fs');
      let sum = 0;
      for (const m of electronApp.getAppMetrics()) {
        try { const f = fsm.readFileSync(`/proc/${m.pid}/stat`, 'utf8').split(') ')[1].split(' '); sum += Number(f[11]) + Number(f[12]); } catch { /* gone */ }
      }
      return sum;
    });
    const before = { at: Date.now(), ticks: await ticks(), frames: await inGuest('document.getElementById("video").getVideoPlaybackQuality().totalVideoFrames') };
    await sleep(12000);
    const after = { at: Date.now(), ticks: await ticks(), frames: await inGuest('document.getElementById("video").getVideoPlaybackQuality().totalVideoFrames') };
    seen.cores = Math.round((after.ticks - before.ticks) / 100 / ((after.at - before.at) / 1000) * 100) / 100;
    seen.framesPerSecond = Math.round((after.frames - before.frames) / ((after.at - before.at) / 1000));
    seen.media = await app.evaluate(() => globalThis.__media);
    seen.decoder = seen.media.kVideoDecoderName || null;
    seen.platform = seen.media.kIsPlatformVideoDecoder === 'true';
    // The page, the Browser's window and the taskbar's drawn (none black or empty).
    const brightness = async win => {
      const image = await win.screenshot();
      const png = await app.evaluate(({ nativeImage }, b64) => { const bmp = nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toBitmap(); let sum = 0, n = 0; for (let k = 0; k < bmp.length; k += 4 * 499) { sum += bmp[k] + bmp[k + 1] + bmp[k + 2]; n += 3; } return Math.round(sum / Math.max(1, n)); }, image.toString('base64'));
      return png;
    };
    seen.videoBrightness = await app.evaluate(async ({ webContents }, id) => {
      const bmp = (await webContents.fromId(id).capturePage()).toBitmap(); let sum = 0, n = 0;
      for (let k = 0; k < bmp.length; k += 4 * 997) { sum += bmp[k] + bmp[k + 1] + bmp[k + 2]; n += 3; }
      return Math.round(sum / Math.max(1, n));
    }, guestId);
    seen.browserBrightness = await brightness(browserPage());
    const taskbar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
    seen.taskbarBrightness = taskbar ? await brightness(taskbar) : null;
    await browserPage().screenshot({ path: path.join(out, `browser-${name}.png`) });
    seen.gpuGone = await app.evaluate(() => globalThis.__gpuGone);
    await sleep(9000); // the session's log line comes 8 s after start
    seen.logLine = logText.join('').split('\n').find(line => line.includes('[gpu] video decoding')) || null;
  } catch (error) {
    seen.error = error.stack || String(error);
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
  return seen;
}

(async () => {
  const runSetup = atmosRun();
  if (!runSetup.args.some(arg => arg.startsWith('--enable-features=VaapiOnNvidiaGPUs'))) {
    console.error(`video-decode.cjs: atmos-run wouldn't ask for NVIDIA's video decoding here (${runSetup.note}); skipped`);
    process.exit(2);
  }
  const pages = await startPages();
  try {
    current = 'without NVIDIA\'s decoding';
    const soft = await playIn({ nvidia: false, pages, runSetup, name: 'software' });
    console.log('software', JSON.stringify({ ...soft, media: undefined }));
    check('without it (as before): the video plays, decoded by Chromium\'s software decoder',
      soft.state === 'playing' && soft.decoder && !soft.platform && soft.framesPerSecond >= 20, soft);

    current = 'with NVIDIA\'s decoding';
    const hard = await playIn({ nvidia: true, pages, runSetup, name: 'nvidia' });
    console.log('nvidia', JSON.stringify({ ...hard, media: undefined }));
    check(`with atmos-run's arguments (${runSetup.args.slice(2).join(' ')}) and variables: decoded by VaapiVideoDecoder, a platform decoder, at full rate, the picture not black`,
      hard.state === 'playing' && hard.decoder === 'VaapiVideoDecoder' && hard.platform && hard.framesPerSecond >= 20 && hard.videoBrightness > 20 && !(hard.media?.errors || []).length, hard);
    check(`…and far less CPU: ${soft.cores} cores without, ${hard.cores} with`,
      Number.isFinite(soft.cores) && Number.isFinite(hard.cores) && hard.cores < soft.cores / 2, { software: soft.cores, nvidia: hard.cores });
    check('…the session\'s log says the NVIDIA VA-API driver is in the GPU process',
      /\[gpu\] video decoding: hardware, NVIDIA/.test(hard.logLine || ''), { logLine: hard.logLine, without: soft.logLine });
    check('…the GPU process never ended, and the taskbar\'s and Browser\'s windows still draw',
      hard.gpuGone === 0 && hard.taskbarBrightness > 5 && hard.browserBrightness > 5, { gpuGone: hard.gpuGone, taskbar: hard.taskbarBrightness, browser: hard.browserBrightness, without: { taskbar: soft.taskbarBrightness, browser: soft.browserBrightness } });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    pages.close?.();
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
