// Audio Player and Now Playing across windows, in the Atmos session with the
// shell's windows, on a Wayland display (headless sway will do), against a
// stand-in Hyprland in this run's own runtime folder, with the bundled
// extensions. No compositor is started and no real Hyprland is reached; the
// file dialog is answered here (the main process's dialog, stood in for).
//   - Audio Player's engine runs in the background window, not the desktop;
//     Music opens as a window of its own, its drawer pinned open;
//   - "Open file" in Music's window: the dialog's file plays, by its path,
//     through the background window's own Audio service (not the desktop's
//     or Music's window's); Music's window shows it playing;
//   - the desktop's queue widget lists it (the engine elsewhere, through
//     Atmos);
//   - Now Playing (its hub in the background window) shows it in the
//     desktop's widget, and its control there pauses it;
//   - a file the dialog didn't give is refused by Audio Player's file server;
//   - Music's content renders in its window (8 October: it came up blank,
//     its title bar alone, with Audio Player 1.2.3 installed);
//   - its window: Core's title bar, the glass (Music draws no tint of its own
//     over it); with nothing in the library, a calm empty state with "Open
//     folder", whose system dialog (on a window you can see, never the
//     background window) gives a folder that's read and shown as albums;
//   - closed, it keeps running in the background (its taskbar entry kept,
//     marked so; the music plays on), and opens again where it was;
//   - an older Audio Player (1.2.3, from before 6c: its view asks the Audio
//     service itself) stays in Atmos's own window, as it was made for, and
//     renders there;
//   - a library picked with that one (its folder dialog) is still there after
//     the update to this one, in Music's own window, and plays.
// Usage: node scripts/e2e/shell-music.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, sidebarPage } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-music'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-music.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

/** Some seconds of a tone, as a WAV (8 kHz mono). */
function tone(seconds = 30, rate = 8000) {
  const samples = seconds * rate;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 4000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

(async () => {
  const { home, env } = isolatedEnv('atmos-shell-music-');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const downloads = path.join(home, 'Downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const song = path.join(downloads, 'E2E Tone.wav');
  fs.writeFileSync(song, tone());
  // A folder of music, for "Open folder".
  const musicDir = path.join(home, 'Music', 'E2E Album');
  fs.mkdirSync(musicDir, { recursive: true });
  for (const name of ['01 First.wav', '02 Second.wav']) fs.writeFileSync(path.join(musicDir, name), tone(1));
  fs.writeFileSync(path.join(downloads, 'Not Picked.wav'), tone(1));
  const hypr = { clients: [], sockets: new Set() };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  hypr.send = line => { for (const socket of hypr.sockets) socket.write(`${line}\n`); };
  let app = null;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--autoplay-policy=no-user-gesture-required'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const log = fs.createWriteStream(path.join(out, 'atmos.log'));
    app.process().stdout.on('data', data => log.write(data));
    app.process().stderr.on('data', data => log.write(data));
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    // The file dialog: answered with the one file, as you'd pick it.
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, song);

    const windowAt = prefix => app.windows().find(w => !w.isClosed() && w.url().startsWith(prefix)) || null;
    const background = () => windowAt('atmos-app://local/background.html');
    const musicPage = () => windowAt('atmos-app://local/panel.html?panel=audio-player');
    const frameOf = (p, ext, surface) => p?.frames().find(f => f.url().includes(`ext=${encodeURIComponent(ext)}`) && f.url().includes(`surface=${surface}`)) || null;
    const channel = p => p.evaluate(async () => {
      const audio = (await import('atmos-core/core/renderer-capabilities.js')).getCapability('media.audio');
      const element = document.querySelector('#atmos-audio-host audio[data-owner="plugin:audio-player"]');
      return { has: !!element, playing: !!element && !element.paused, src: element?.currentSrc || null, state: audio && element ? audio.channel('plugin:audio-player').state() : null };
    }).catch(error => ({ error: error.message }));

    current = 'where the engine runs';
    const engine = await waitFor(async () => !!frameOf(background(), 'plugin:audio-player', 'boot'), Boolean, 100, 200);
    check('Audio Player\'s engine runs in the background window, not the desktop window', engine === true && !frameOf(page, 'plugin:audio-player', 'boot'), { engine });

    current = 'Music\'s window';
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('audio-player'));
    const music = await waitFor(async () => (await frameOf(musicPage(), 'plugin:audio-player', 'panel')?.evaluate(() => !!document.getElementById('mp-track-meta'))) ?? false, Boolean, 100, 200);
    hypr.clients = [...hypr.clients, client('0xe1', 'Music', { at: [300, 200], size: [1100, 700], focusHistoryID: 0 })];
    hypr.send('openwindow>>e1,1,atmos,Music');
    const drawer = await frameOf(musicPage(), 'plugin:audio-player', 'panel')?.evaluate(async () => {
      const atmos = (await import('atmos-sdk')).default;
      return atmos.drawer?.state ?? null;
    }).catch(error => ({ error: error.message }));
    check('Music opens as a window of its own, its drawer pinned open', music === true && drawer?.locked === true && drawer?.open === true, { music, drawer });
    const rendered = await waitFor(async () => {
      const frameBox = await musicPage().evaluate(() => { const box = document.querySelector('#panel-body iframe')?.getBoundingClientRect(); return box ? { width: Math.round(box.width), height: Math.round(box.height) } : null; });
      const inside = await frameOf(musicPage(), 'plugin:audio-player', 'panel')?.evaluate(() => {
        const meta = document.getElementById('mp-track-meta')?.getBoundingClientRect();
        return { meta: meta ? Math.round(meta.height) : 0, text: document.body.innerText.trim().slice(0, 80) };
      });
      return { frameBox, inside };
    }, value => value?.frameBox?.height > 200 && value?.inside?.meta > 0 && value.inside.text.length > 0, 60, 150);
    await sleep(300);
    const failed = fs.readFileSync(path.join(out, 'atmos.log'), 'utf8').split('\n').filter(line => /audio-player.*(failed to load|cannot follow)/.test(line));
    check('…and its content renders: the frame fills the window, the player drawn in it, nothing failed to load', rendered?.frameBox?.height > 200 && rendered?.inside?.meta > 0 && !failed.length, { rendered, failed });
    await musicPage()?.screenshot({ path: path.join(out, '01-music-window.png') });

    current = 'its window: title bar, glass, the empty state';
    const musicFrame = () => frameOf(musicPage(), 'plugin:audio-player', 'panel');
    const look = await musicPage().evaluate(() => ({
      label: document.querySelector('.panel-titlebar-label')?.textContent,
      buttons: [...document.querySelectorAll('.panel-titlebar-buttons button')].map(button => button.dataset.action),
      // The window clear; its title bar the interface's glass, what it shows the panels' (Panel Opacity).
      body: getComputedStyle(document.body).backgroundColor,
      titlebar: getComputedStyle(document.querySelector('.panel-titlebar')).backgroundColor,
      content: getComputedStyle(document.querySelector('.panel-body')).backgroundColor,
    }));
    const inside = await musicFrame().evaluate(() => ({
      presentation: document.documentElement.dataset.presentation,
      browser: getComputedStyle(document.getElementById('mp-browser')).backgroundColor,
      bar: getComputedStyle(document.querySelector('.audio-player-panel-bar, #ap-bar') || document.body, '::before').backgroundColor,
      empty: !!document.querySelector('.mp-empty'),
      emptyText: document.querySelector('.mp-empty')?.innerText.replace(/\s+/g, ' ').trim() || null,
      emptyBox: (() => { const box = document.querySelector('.mp-empty')?.getBoundingClientRect(); return box ? { width: Math.round(box.width), height: Math.round(box.height) } : null; })(),
    }));
    check('its window: Core\'s title bar ("Music", minimise, maximise, close) and the glass, Music drawing no tint of its own over it',
      look.label === 'Music' && JSON.stringify(look.buttons) === JSON.stringify(['minimise', 'maximise', 'close']) && look.body === 'rgba(0, 0, 0, 0)'
      && /^rgba\(.*, 0\.\d+\)$/.test(look.titlebar) && /(0\.\d+)\)$/.test(look.content)
      && inside.presentation === 'window' && inside.browser === 'rgba(0, 0, 0, 0)' && inside.bar === 'rgba(0, 0, 0, 0)', { look, inside });
    check('…with nothing in the library: a calm empty state with "Open folder", never an empty pane', inside.empty && /No music yet/.test(inside.emptyText) && /Open folder/.test(inside.emptyText) && inside.emptyBox?.height > 80, inside);
    await musicPage()?.screenshot({ path: path.join(out, '01b-music-empty.png') });
    current = 'Open folder';
    await app.evaluate(({ dialog, BrowserWindow }, folder) => {
      globalThis.__dialogOwners = [];
      dialog.showOpenDialog = async (owner, options) => {
        globalThis.__dialogOwners.push(owner instanceof BrowserWindow ? { title: owner.getTitle(), visible: owner.isVisible() } : null);
        return { canceled: false, filePaths: [folder] };
      };
    }, musicDir);
    await musicFrame().click('[data-empty-action="folder"]');
    const albums = await waitFor(() => musicFrame().evaluate(() => ({ cards: document.querySelectorAll('.mp-alb-card').length, empty: !!document.querySelector('.mp-empty') })), value => value?.cards > 0, 100, 150);
    const owners = await app.evaluate(() => globalThis.__dialogOwners);
    check('"Open folder": the system\'s folder dialog, on a window you can see (not the background window), and the folder read and shown as albums',
      albums?.cards > 0 && albums.empty === false && owners.length === 1 && (owners[0] === null || owners[0].visible === true) && owners[0]?.title !== 'Atmos Background', { albums, owners });
    // The dialog answering "Open file" with the one file again.
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, song);

    current = 'Open file';
    const panel = frameOf(musicPage(), 'plugin:audio-player', 'panel');
    await panel.dispatchEvent('#mp-track-meta', 'contextmenu');
    const playing = await waitFor(() => channel(background()), value => value?.playing === true, 100, 150);
    const desktopChannel = await channel(page);
    const musicChannel = await channel(musicPage());
    check('"Open file" in Music\'s window: the file plays, by its path, through the background window\'s own Audio service',
      playing?.playing === true && /^atmos-resource:\/\/audio-player-media\//.test(playing.src || '') && !desktopChannel.has && !musicChannel.has,
      { playing, desktopChannel, musicChannel });
    const shown = await waitFor(() => panel.evaluate(() => ({ name: document.getElementById('mp-track-name')?.textContent, playing: document.body.innerHTML.includes('is-playing') || !!document.querySelector('.playing, [data-playing="true"], .is-playing') })), value => /E2E Tone/.test(value?.name || ''), 60, 150);
    check('…Music\'s window shows it', /E2E Tone/.test(shown?.name || ''), shown);

    current = 'the queue widget';
    await page.evaluate(async () => {
      (await import('atmos-core/core/sidebar-shell.js')).openSidebar();
      for (const section of (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().querySelectorAll('#settings-drawer .fin-section')) {
        if (!section.classList.contains('open')) section.querySelector('.fin-section-label')?.click();
      }
    });
    const queued = await waitFor(async () => {
      for (const frame of (await sidebarPage(app, page)).frames().filter(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=sidebar'))) {
        const text = await frame.evaluate(() => document.body.innerText).catch(() => '');
        if (/E2E Tone/.test(text)) return true;
      }
      return false;
    }, Boolean, 80, 150);
    check('the desktop\'s queue widget lists it (the engine elsewhere, through Atmos)', queued === true);

    current = 'Now Playing';
    const sidebar = await sidebarPage(app, page);
    const nowPlaying = () => frameOf(sidebar, 'service:now-playing', 'sidebar');
    const listed = await waitFor(async () => nowPlaying()?.evaluate(() => document.getElementById('np-track')?.textContent || null) ?? null, value => /E2E Tone/.test(value || ''), 100, 150);
    let paused = null;
    if (/E2E Tone/.test(listed || '')) {
      await sleep(800); // a press just after it changed is ignored
      await nowPlaying().click('#np-cover').catch(() => {});
      paused = await waitFor(() => channel(background()), value => value?.playing === false, 60, 150);
    }
    check('Now Playing (its hub in the background window) shows it in the desktop\'s widget, and its control there pauses it', /E2E Tone/.test(listed || '') && paused?.playing === false, { listed, paused });
    await page.screenshot({ path: path.join(out, '02-desktop.png') });

    current = 'a file not picked';
    const other = path.join(downloads, 'Not Picked.wav');
    const refused = await frameOf(background(), 'plugin:audio-player', 'boot').evaluate(async file => {
      const url = `atmos-resource://audio-player-media/${file.split('/').map(encodeURIComponent).join('/')}`;
      try { return (await fetch(url)).status; } catch (error) { return error.message; }
    }, other);
    const allowed = await frameOf(background(), 'plugin:audio-player', 'boot').evaluate(async file => {
      const url = `atmos-resource://audio-player-media/${file.split('/').map(encodeURIComponent).join('/')}`;
      try { return (await fetch(url, { headers: { Range: 'bytes=0-15' } })).status; } catch (error) { return error.message; }
    }, song);
    check('Audio Player\'s file server gives the file you picked, and refuses one beside it you didn\'t', refused === 403 && (allowed === 206 || allowed === 200), { refused, allowed });

    current = 'closed to the background';
    await frameOf(background(), 'plugin:audio-player', 'boot').evaluate(async () => (await import('atmos-sdk')).default.call('plugin:audio-player', 'togglePlay')).catch(() => {});
    await waitFor(() => channel(background()), value => value?.playing === true, 60, 150);
    await musicPage().click('.panel-titlebar-buttons [data-action="close"]');
    const hidden = await waitFor(() => app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Music');
      return win ? { exists: true, visible: win.isVisible() } : { exists: false };
    }), value => value?.exists === false || value?.visible === false, 60, 150);
    // Hidden, it's unmapped: gone from Hyprland's list.
    hypr.clients = hypr.clients.filter(item => item.address !== '0xe1');
    hypr.send('closewindow>>e1');
    const taskbar = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar'));
    const entry = await waitFor(() => taskbar.evaluate(() => { const item = document.querySelector('.taskbar-entry.is-background[aria-label^="Music"]'); return item ? { background: true, label: item.getAttribute('aria-label') } : null; }), value => value?.background === true, 60, 150);
    const stillPlaying = await channel(background());
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('audio-player'));
    const again = await waitFor(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(item => item.getTitle() === 'Music')?.isVisible() ?? false), Boolean, 60, 150);
    check('closed, it keeps running in the background: its window hidden, its taskbar entry kept and marked so, the music playing on; opened again, the same window',
      hidden?.exists === true && hidden.visible === false && entry?.background === true && stillPlaying?.playing === true && again === true, { hidden, entry, stillPlaying, again });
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
  // An older Audio Player installed (1.2.3, before 6c): Atmos's own window, as before.
  current = 'an older Audio Player';
  const older = isolatedEnv('atmos-shell-music-older-');
  const extensions = path.join(older.home, 'extensions');
  // The services it needs, and Atmos Browser (built in), as they are now; the older Audio Player beside them.
  fs.cpSync(path.join(repo, 'services'), path.join(extensions, 'services'), { recursive: true, filter: source => !/[/\\](tests|node_modules)([/\\]|$)/.test(source) });
  fs.cpSync(path.join(repo, 'plugins', 'browser'), path.join(extensions, 'plugins', 'browser'), { recursive: true });
  const archive = execFileSync('git', ['-C', repo, 'archive', 'a0aae1a', 'plugins/audio-player']);
  execFileSync('tar', ['-x', '-C', extensions], { input: archive });
  const olderRuntime = path.join(older.home, 'run');
  const olderHypr = path.join(olderRuntime, 'hypr', 'E2E');
  fs.mkdirSync(olderHypr, { recursive: true, mode: 0o700 });
  const olderState = { clients: [] };
  const olderRequests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(olderState.clients) : request === 'j/monitors' ? JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]) : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const olderEvents = net.createServer(() => {});
  let second = null;
  let olderLibrary = 0, olderMusicDir = null;
  try {
    await new Promise(resolve => olderRequests.listen(path.join(olderHypr, '.socket.sock'), resolve));
    await new Promise(resolve => olderEvents.listen(path.join(olderHypr, '.socket2.sock'), resolve));
    second = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${extensions}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...older.env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: olderRuntime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const olderLog = [];
    second.process().stdout.on('data', data => olderLog.push(String(data)));
    second.process().stderr.on('data', data => olderLog.push(String(data)));
    const secondPid = await second.evaluate(() => process.pid);
    olderState.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid: secondPid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(second);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    const version = await page.evaluate(async () => (await window.atmosCore.listPlugins()).find(item => item.id === 'audio-player')?.version);
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('audio-player'));
    const inDesktop = await waitFor(async () => {
      const frame = page.frames().find(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=panel'));
      return frame ? frame.evaluate(() => (document.getElementById('mp-track-meta')?.getBoundingClientRect().height || 0) > 0) : false;
    }, Boolean, 100, 200);
    const windows = await second.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.webContents.getURL()).filter(url => url.includes('panel=audio-player')));
    const engineHere = page.frames().some(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=boot'));
    const failed = olderLog.join('').split('\n').filter(line => /audio-player.*(failed to load|cannot follow)/.test(line));
    check('an older Audio Player (1.2.3, before 6c) stays in Atmos\'s own window, its engine there too, and renders', version === '1.2.3' && inDesktop === true && !windows.length && engineHere && !failed.length,
      { version, inDesktop, windows, engineHere, failed });

    current = 'a library picked with the older one';
    const olderMusic = path.join(older.home, 'Music', 'Older Album');
    fs.mkdirSync(olderMusic, { recursive: true });
    for (const name of ['01 Kept.wav', '02 Also Kept.wav']) fs.writeFileSync(path.join(olderMusic, name), tone(20));
    await second.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, olderMusic);
    const olderPanel = page.frames().find(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=panel'));
    // Its scan done when the call returns (addFolder waits for it); its panel draws no cards while its drawer is shut.
    const added = await olderPanel.evaluate(async () => { try { return { result: await (await import('atmos-sdk')).default.call('plugin:audio-player', 'addFolder') ?? null }; } catch (error) { return { error: error.message }; } });
    olderLibrary = added && !added.error ? 1 : 0;
    if (!olderLibrary) details['the older one\'s folder'] = added;
    olderMusicDir = olderMusic;
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (second) {
      const exited = new Promise(resolve => second.process().once('exit', resolve));
      second.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
        try { second.process().kill('SIGKILL'); } catch { /* gone */ }
      }
    }
  }

  // The update: the same profile, this Audio Player (Music in its own window, its engine in the background window).
  current = 'after the update';
  let third = null;
  try {
    if (!olderLibrary) throw new Error('the older one read no library');
    third = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--autoplay-policy=no-user-gesture-required'],
      cwd: repo,
      env: { ...older.env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: olderRuntime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const thirdPid = await third.evaluate(() => process.pid);
    olderState.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid: thirdPid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(third);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('audio-player'));
    const music = () => third.windows().find(w => !w.isClosed() && w.url().includes('panel.html?panel=audio-player')) || null;
    const panelFrame = () => music()?.frames().find(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=panel')) || null;
    const cards = await waitFor(async () => panelFrame()?.evaluate(() => [...document.querySelectorAll('.mp-alb-card')].length) ?? 0, count => count > 0, 120, 200);
    await panelFrame()?.dblclick('.mp-alb-card');
    const engineWindow = () => third.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/background.html'));
    const played = await waitFor(() => engineWindow()?.evaluate(() => {
      const element = document.querySelector('#atmos-audio-host audio[data-owner="plugin:audio-player"]');
      return element ? { playing: !element.paused, src: decodeURIComponent(element.currentSrc || '') } : null;
    }) ?? null, value => value?.playing === true, 100, 150);
    check('a library picked with the older Audio Player (its folder dialog) is there after the update, in Music\'s own window, and plays (by its path, through the background window)',
      cards > 0 && played?.playing === true && played.src.includes(olderMusicDir), { olderLibrary, cards, played });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (third) {
      const exited = new Promise(resolve => third.process().once('exit', resolve));
      third.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
        try { third.process().kill('SIGKILL'); } catch { /* gone */ }
      }
    }
    olderRequests.close(); olderEvents.close();
    fs.rmSync(older.home, { recursive: true, force: true });
  }

  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
