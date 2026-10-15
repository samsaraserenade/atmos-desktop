// Atmos Browser as an app with a window of its own (panel-window-host.cjs,
// panel.html, web-layer.js), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will
// do), against a stand-in Hyprland in this run's own runtime folder, with the
// bundled extensions and web pages served here. No compositor is started and
// no real Hyprland is reached.
//   - as Atmos starts, the Browser's window is made hidden, its engine (boot
//     frame) running in it, not in the desktop window; no taskbar entry yet;
//   - shown from the desktop, an address typed in its panel loads in a tab
//     of that window; the desktop window may not hold a web page any more;
//   - its header as Chrome's: the tabs in the window's top row, Atmos's
//     window buttons at its right end, no title row and no gap above; the
//     empty strip drags the window and a double-click there maximises it;
//     the Terminal's window keeps its title bar;
//   - the desktop's Tabs widget lists its tabs (through Atmos), and
//     rev/new-tab from the command bar opens one there;
//   - a page playing is in Now Playing (the desktop's), and its controls
//     reach the page;
//   - closed: hidden, its pages still running, its taskbar entry kept and
//     marked as running in the background; a click shows it again;
//   - right-click on its entry: its menu (Quit; what closing it does), and
//     "Quits it" kept; closed then, it quits: its pages closed, its entry
//     gone; rev/new-tab then says it isn't running;
//   - opened again, then Quit from the menu: gone;
//   - with the shell's windows off (as on Windows): the engine, its pages
//     and the Tabs widget in Atmos's one window, as before.
// Usage: node scripts/e2e/shell-browser.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, sidebarPage, pageTaskbar } = require('./isolate.cjs');
const { startPages } = require('./browser-pages.cjs');
const { lua } = require('../../core/js/core/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-browser'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-browser.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

(async () => {
  const pages = await startPages();
  const A = pages.http('alpha.test');
  const { home, env } = isolatedEnv('atmos-shell-browser-');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [], sockets: new Set() };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) hypr.evals.push(request.slice(6));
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
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--host-resolver-rules=MAP *.test 127.0.0.1', '--autoplay-policy=no-user-gesture-required'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    // What Atmos says (its windows' consoles too), for when a check fails.
    const log = fs.createWriteStream(path.join(out, 'atmos.log'));
    app.process().stdout.on('data', data => log.write(data));
    app.process().stderr.on('data', data => log.write(data));
    const pid = await app.evaluate(() => process.pid);
    const client = (address, title, extra = {}) => ({ address, mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title, pid, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra });
    hypr.clients = [client('0xa1', 'ATMOS', { focusHistoryID: 0 })];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));

    const browserPage = () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=browser')) || null;
    const shellPage = surface => app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/shell.html?surface=${surface}`));
    const browserWindow = () => app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/panel.html?panel=browser'));
      return win ? { visible: win.isVisible(), destroyed: win.isDestroyed() } : null;
    });
    const guests = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
      .filter(contents => contents.getType() === 'webview' && !contents.isDestroyed())
      .map(contents => ({ id: contents.id, url: contents.getURL(), title: contents.getTitle(), host: contents.hostWebContents?.getURL() || null })));
    const inGuest = (title, code) => app.evaluate(({ webContents }, [title, code]) => {
      const guest = webContents.getAllWebContents().find(contents => contents.getType() === 'webview' && contents.getTitle() === title);
      return guest ? guest.executeJavaScript(code, true) : null;
    }, [title, code]);
    const bootFrame = p => p?.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=boot')) || null;
    const panelFrame = p => p?.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=panel')) || null;
    const taskbarEntries = () => shellPage('taskbar').evaluate(() => [...document.querySelectorAll('.taskbar-entry')].map(entry => ({ kind: entry.dataset.kind, id: entry.dataset.id, background: entry.classList.contains('is-background'), title: entry.title })));
    const mapBrowser = () => {
      hypr.clients = [...hypr.clients.filter(item => item.address !== '0xb1'), client('0xb1', 'Browser', { at: [300, 200], size: [1100, 700] })];
      hypr.send('openwindow>>b1,1,atmos,Browser');
    };
    const unmapBrowser = () => { hypr.clients = hypr.clients.filter(item => item.address !== '0xb1'); hypr.send('closewindow>>b1'); };
    const showBrowser = () => page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('browser'));
    const command = (name, args) => page.evaluate(async ([name, args]) => {
      try { return await (await import('atmos-core/core/extension-frame-host.js')).runExtensionCommand('plugin:browser', name, { args, options: {} }); }
      catch (error) { return { error: error.message }; }
    }, [name, args]);

    current = 'as Atmos starts';
    const engineThere = await waitFor(async () => (await bootFrame(browserPage())?.evaluate(() => !!window.__browserEngine)) ?? false, Boolean, 100, 200);
    const atStart = await browserWindow();
    const desktopBoot = bootFrame(page);
    await sleep(800);
    const entriesAtStart = await taskbarEntries();
    check('as Atmos starts, the Browser\'s window is made hidden, its engine running in it and not in the desktop window; no taskbar entry yet',
      engineThere === true && atStart?.visible === false && !desktopBoot && !entriesAtStart.some(entry => entry.id === 'browser' || entry.id === 'panel:browser'),
      { engineThere, atStart, desktopBoot: !!desktopBoot, entriesAtStart });

    current = 'shown, an address typed';
    await showBrowser();
    const shown = await waitFor(browserWindow, value => value?.visible === true);
    mapBrowser();
    const panel = await waitFor(async () => ((await panelFrame(browserPage())?.evaluate(() => !!document.querySelector('.br-address-input'))) ? panelFrame(browserPage()) : null), Boolean, 100, 200);
    await panel.fill('.br-address-input', `${A}/solid?title=Shell%20browser%20page`);
    await panel.press('.br-address-input', 'Enter');
    const loaded = await waitFor(guests, list => list.some(guest => guest.title === 'Shell browser page'), 80, 200);
    const tab = loaded.find?.(guest => guest.title === 'Shell browser page');
    check('shown from the desktop, an address typed in its panel loads in a tab of the Browser\'s own window',
      shown?.visible === true && !!tab && /panel\.html\?panel=browser/.test(tab.host || ''), { shown, loaded });
    await browserPage().screenshot({ path: path.join(out, '01-browser-window.png') });

    current = 'its header';
    const header = await browserPage().evaluate(() => {
      const label = document.querySelector('.panel-titlebar-label');
      const buttons = document.querySelector('.panel-titlebar-buttons').getBoundingClientRect();
      const frame = document.querySelector('#panel-body iframe').getBoundingClientRect();
      const regions = [...document.querySelectorAll('.panel-drag-region')].map(region => {
        const box = region.getBoundingClientRect();
        return { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), height: Math.round(box.height), drag: getComputedStyle(region).webkitAppRegion || getComputedStyle(region).getPropertyValue('-webkit-app-region') };
      });
      return { labelShown: !!label && getComputedStyle(label).display !== 'none', frameTop: Math.round(frame.top), buttons: { left: Math.round(buttons.left), right: Math.round(buttons.right), top: Math.round(buttons.top), height: Math.round(buttons.height) }, width: innerWidth, regions };
    });
    const strip = await panel.evaluate(() => {
      const box = document.querySelector('.br-tabstrip').getBoundingClientRect();
      const tabs = document.querySelector('.br-tabs').getBoundingClientRect();
      const newTab = document.querySelector('.br-newtab').getBoundingClientRect();
      return { top: Math.round(box.top), height: Math.round(box.height), tabsTop: Math.round(tabs.top), newTabRight: Math.round(newTab.right), chromeTop: Math.round(document.querySelector('.br-chrome').getBoundingClientRect().top), padTop: getComputedStyle(document.querySelector('.br-chrome')).paddingTop };
    });
    const region = header.regions[0];
    check('its header is Chrome\'s: the tabs in the window\'s top row, Atmos\'s buttons at its right end, no title row and no gap above',
      // Inside the window's 1 px edge (panel.css, 12 Oct: the taskbar's edge round every window).
      !header.labelShown && header.frameTop === 1 && strip.chromeTop === 0 && strip.padTop === '0px' && strip.top === 0 && strip.tabsTop < header.buttons.height
        && header.buttons.top === 1 && header.buttons.right === header.width - 1 && strip.newTabRight <= header.buttons.left,
      { header, strip });
    check('…the empty strip (after the new-tab button, up to the buttons) drags the window',
      header.regions.length === 1 && region.left >= strip.newTabRight && region.right <= header.buttons.left && region.top === 1 && region.height === header.buttons.height && region.drag === 'drag',
      header.regions);
    let mark = hypr.evals.length;
    await browserPage().dblclick('.panel-drag-region');
    const maximised = await waitFor(async () => hypr.evals.slice(mark).some(text => text.includes(lua.maximiseWindow('0xb1'))), Boolean, 40, 100);
    check('…and a double-click there maximises it', maximised === true, hypr.evals.slice(mark));
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('terminal'));
    const terminalBar = await waitFor(async () => {
      const terminal = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=terminal'));
      return terminal ? terminal.evaluate(() => ({ label: document.querySelector('.panel-titlebar-label')?.textContent, shown: getComputedStyle(document.querySelector('.panel-titlebar-label')).display !== 'none', bodyTop: Math.round(document.getElementById('panel-body').getBoundingClientRect().top) })) : null;
    }, value => value?.label === 'Terminal', 60, 150);
    check('…the Terminal\'s window keeps its title bar', terminalBar?.shown === true && terminalBar.bodyTop === 39, terminalBar);
    await browserPage().screenshot({ path: path.join(out, '01b-browser-header.png') });

    current = 'the desktop refused a page';
    await page.evaluate(url => { const view = document.createElement('webview'); view.id = 'e2e-webview'; view.setAttribute('partition', 'persist:atmos-browser'); view.src = url; document.body.append(view); }, `${A}/solid?title=Desktop%20page`);
    await sleep(2500);
    const desktopGuests = (await guests()).filter(guest => /index\.html/.test(guest.host || ''));
    await page.evaluate(() => document.getElementById('e2e-webview')?.remove());
    check('…and the desktop window may not hold a web page any more', desktopGuests.length === 0, desktopGuests);

    current = 'the Tabs widget';
    await page.evaluate(async () => {
      (await import('atmos-core/core/sidebar-shell.js')).openSidebar();
      for (const section of (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().querySelectorAll('#settings-drawer .fin-section')) {
        if (/tabs/i.test(section.querySelector('.fin-section-name')?.textContent || '') && !section.classList.contains('open')) section.querySelector('.fin-section-label')?.click();
      }
    });
    const listed = await waitFor(async () => {
      const widget = (await sidebarPage(app, page)).frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=sidebar'));
      return widget ? widget.evaluate(() => [...document.querySelectorAll('.br-row .br-row-title')].map(el => el.textContent)) : [];
    }, list => Array.isArray(list) && list.includes('Shell browser page'), 60, 200);
    check('the desktop\'s Tabs widget lists the Browser\'s tabs (its engine in the other window, through Atmos)', Array.isArray(listed) && listed.includes('Shell browser page'), listed);
    await page.screenshot({ path: path.join(out, '02-desktop-widget.png') });

    current = 'rev/new-tab';
    const ran = await command('new-tab', `${A}/solid?title=Second%20page`);
    const second = await waitFor(guests, list => list.some(guest => guest.title === 'Second page'), 60, 200);
    const secondTab = second.find?.(guest => guest.title === 'Second page');
    check('rev/new-tab from the command bar opens a tab there', !ran?.error && !!secondTab && /panel\.html\?panel=browser/.test(secondTab.host || ''), { ran, second });

    current = 'now playing';
    await bootFrame(browserPage()).evaluate(url => window.__browserEngine.navigate(window.__browserEngine.selectedId(), url), `${A}/media`);
    await waitFor(guests, list => list.some(guest => guest.title === 'Tone page'), 60, 200);
    await inGuest('Tone page', 'document.getElementById("audio").play().then(() => true, e => String(e))');
    await page.evaluate(async () => {
      for (const section of (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().querySelectorAll('#settings-drawer .fin-section')) {
        if (/audio|now playing/i.test(section.querySelector('.fin-section-name')?.textContent || '') && !section.classList.contains('open')) section.querySelector('.fin-section-label')?.click();
      }
    });
    const sidebar = await sidebarPage(app, page);
    const nowPlayingFrame = () => sidebar.frames().find(f => f.url().includes('ext=service%3Anow-playing') && f.url().includes('surface=sidebar')) || null;
    const seen = await waitFor(async () => nowPlayingFrame()?.evaluate(() => document.getElementById('np-track')?.textContent || null) ?? null, value => value === 'Tone', 80, 200);
    let paused = null;
    if (seen === 'Tone') {
      await sleep(800); // a press just after it changed is ignored
      await nowPlayingFrame().click('#np-cover').catch(() => {});
      paused = await waitFor(() => inGuest('Tone page', 'document.getElementById("audio").paused'), value => value === true, 40, 150);
    }
    const playing = seen === 'Tone' ? null : {
      page: await inGuest('Tone page', 'JSON.stringify({ paused: document.getElementById("audio").paused, time: document.getElementById("audio").currentTime, error: String(document.getElementById("audio").error?.message || "") })'),
      tab: await bootFrame(browserPage())?.evaluate(() => JSON.stringify(window.__browserEngine.selected())).catch(error => error.message),
      audible: await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(c => c.getType() === 'webview').map(c => [c.getTitle(), c.isCurrentlyAudible()])),
    };
    check('a page playing is in Now Playing (the desktop\'s), and its controls reach the page in the Browser\'s window', seen === 'Tone' && paused === true, { seen, paused, playing });

    current = 'the page in Music\'s window';
    // Playing again, with nothing of Music's own: Music's window shows it (through the Now Playing service).
    await inGuest('Tone page', 'document.getElementById("audio").play().then(() => true, e => String(e))');
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('audio-player'));
    const musicPage = () => app.windows().find(w => !w.isClosed() && w.url().includes('panel.html?panel=audio-player')) || null;
    const musicFrame = () => musicPage()?.frames().find(f => f.url().includes('ext=plugin%3Aaudio-player') && f.url().includes('surface=panel')) || null;
    const stage = await waitFor(async () => musicFrame()?.evaluate(() => {
      const element = document.getElementById('mp-elsewhere');
      const image = element?.querySelector('.mp-else-image');
      return element && !element.hidden ? {
        title: element.querySelector('.mp-else-title').textContent, artist: element.querySelector('.mp-else-artist').textContent,
        from: element.querySelector('.mp-else-from').textContent, artwork: image && !image.hidden ? image.getAttribute('src').slice(0, 30) : null,
        artworkLength: image?.getAttribute('src')?.length || 0, decoded: image ? image.naturalWidth : 0,
      } : null;
    }) ?? null, value => value?.title === 'Tone' && value.decoded > 0, 100, 200);
    await musicPage()?.screenshot({ path: path.join(out, 'music-elsewhere.png') }).catch(() => {});
    check('Music\'s window, nothing of its own playing, shows the page that plays: its artwork the main image (small image data through the Now Playing service, not an address), title and artist',
      stage?.title === 'Tone' && stage.artist === 'Pages' && /Atmos Browser/.test(stage.from) && /^data:image\/jpeg;base64,/.test(stage.artwork || '') && stage.artworkLength < 400 * 1024 && stage.decoded > 0 && stage.decoded <= 512, stage);
    let musicPaused = null;
    if (stage?.title === 'Tone') {
      await sleep(800);
      await musicFrame().hover('.mp-else-art');
      await musicFrame().click('.mp-else-controls [data-action="toggle"]');
      musicPaused = await waitFor(() => inGuest('Tone page', 'document.getElementById("audio").paused'), value => value === true, 40, 150);
    }
    const toggleNow = await musicFrame()?.evaluate(() => document.querySelector('.mp-else-toggle')?.getAttribute('aria-label') ?? null).catch(() => null);
    check('…its controls on the artwork, as you hover it, reach the page (paused there, and shown paused)', musicPaused === true, { musicPaused, toggleNow });

    current = 'artwork: a large WebP';
    // A WebP over 1 MB (noise doesn't compress), as some sites give: fetched (8 MB at most), drawn again small.
    const bigWebp = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1400;
      const context = canvas.getContext('2d');
      const image = context.createImageData(1400, 1400);
      for (let i = 0; i < image.data.length; i += 4) { image.data[i] = Math.random() * 255; image.data[i + 1] = Math.random() * 255; image.data[i + 2] = Math.random() * 255; image.data[i + 3] = 255; }
      context.putImageData(image, 0, 0);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.95));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    });
    pages.image('big.webp', 'image/webp', Buffer.from(bigWebp, 'base64'));
    const webpBytes = Buffer.from(bigWebp, 'base64').length;
    await bootFrame(browserPage()).evaluate(url => window.__browserEngine.navigate(window.__browserEngine.selectedId(), url), `${A}/media?art=${encodeURIComponent('/img/big.webp')}&sizes=1400x1400&type=image%2Fwebp&title=Big%20WebP&long=1`);
    await waitFor(guests, list => list.some(guest => guest.title === 'Tone page'), 60, 200);
    await sleep(400);
    await inGuest('Tone page', 'document.getElementById("audio").play().then(() => true, e => String(e))');
    const bigShown = await waitFor(async () => nowPlayingFrame()?.evaluate(() => {
      const img = document.querySelector('#np-cover-img img');
      return document.getElementById('np-track')?.textContent === 'Big WebP' && img ? { width: img.naturalWidth } : null;
    }) ?? null, value => value?.width > 0, 100, 200);
    const bigInMusic = await waitFor(async () => musicFrame()?.evaluate(() => {
      const element = document.getElementById('mp-elsewhere');
      const image = element?.querySelector('.mp-else-image');
      return element && !element.hidden && element.querySelector('.mp-else-title').textContent === 'Big WebP' && image && !image.hidden
        ? { src: image.getAttribute('src').slice(0, 23), length: image.getAttribute('src').length, width: image.naturalWidth } : null;
    }) ?? null, value => value?.width > 0, 100, 200);
    check('a page whose artwork is a WebP over 1 MB: shown in Now Playing and in Music\'s window (fetched by Core, drawn again as a JPEG; Music\'s 512 px at most, under 400 KB)',
      webpBytes > 1024 * 1024 && bigShown?.width === 384 && bigInMusic?.src === 'data:image/jpeg;base64,' && bigInMusic.width === 384 && bigInMusic.length < 400 * 1024, { webpBytes, bigShown, bigInMusic });

    current = 'the progress line';
    // The page says its position once and again every few seconds; the widget moves it on each second.
    const fill = () => nowPlayingFrame()?.evaluate(() => Number(/scaleX\(([\d.]+)\)/.exec(document.getElementById('np-seek-fill')?.style.transform || '')?.[1] ?? NaN)).catch(() => NaN);
    const firstFill = await fill();
    await sleep(3000);
    const laterFill = await fill();
    check('…its progress line moves on while it plays', laterFill > firstFill && laterFill < 0.5, { firstFill, laterFill });
    await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).closeSidebar());
    await sleep(1200);
    await page.evaluate(async () => (await import('atmos-core/core/sidebar-shell.js')).openSidebar());
    await sleep(1200);
    const againFirst = await fill();
    await sleep(3000);
    const againLater = await fill();
    check('…and still after the sidebar was closed and opened again', againLater > againFirst && againFirst > laterFill, { againFirst, againLater });

    current = 'artwork a server negotiates';
    // As YouTube's thumbnails: AVIF to a request that takes it (one Atmos couldn't draw, 9 October), else a PNG.
    await bootFrame(browserPage()).evaluate(url => window.__browserEngine.navigate(window.__browserEngine.selectedId(), url), `${A}/media?art=${encodeURIComponent('/negotiated-art')}&sizes=400x400&type=image%2Fpng&title=Negotiated`);
    await waitFor(guests, list => list.some(guest => guest.title === 'Tone page'), 60, 200);
    await sleep(400);
    await inGuest('Tone page', 'document.getElementById("audio").play().then(() => true, e => String(e))');
    const negotiated = await waitFor(async () => nowPlayingFrame()?.evaluate(() => { const img = document.querySelector('#np-cover-img img'); return document.getElementById('np-track')?.textContent === 'Negotiated' && img ? { width: img.naturalWidth } : null; }) ?? null, value => value?.width === 384, 80, 200);
    const asked = pages.requests.filter(request => request.path === '/negotiated-art').map(request => request.accept);
    const drawnLine = fs.readFileSync(path.join(out, 'atmos.log'), 'utf8').split('\n').find(line => /\[web\] artwork for .*: .*image\/png/.test(line)) || null;
    check('artwork from a server that sends AVIF when asked for it: Core asks for the kinds it draws (no AVIF), gets the PNG, shows it, and says so in the log',
      negotiated?.width === 384 && asked.length > 0 && asked.every(accept => !/avif/i.test(accept) && /image\/webp/.test(accept)) && !!drawnLine, { negotiated, asked, drawnLine });
    await inGuest('Tone page', 'document.getElementById("audio").pause()');

    current = 'a dropped artwork, logged';
    await bootFrame(browserPage()).evaluate(url => window.__browserEngine.navigate(window.__browserEngine.selectedId(), url), `${A}/media?art=${encodeURIComponent('/img/missing.png')}&title=No%20Art`);
    await waitFor(guests, list => list.some(guest => guest.title === 'Tone page'), 60, 200);
    await sleep(400);
    await inGuest('Tone page', 'document.getElementById("audio").play().then(() => true, e => String(e))');
    const logged = await waitFor(async () => fs.readFileSync(path.join(out, 'atmos.log'), 'utf8').split('\n').find(line => /\[web\] artwork for .* dropped: .*HTTP 404/.test(line)) || null, Boolean, 60, 200);
    check('an artwork that can\'t be had: why, in the session\'s log ("HTTP 404 from …")', !!logged, logged);
    await inGuest('Tone page', 'document.getElementById("audio").pause()');
    await musicPage()?.close().catch(() => {});

    current = 'closed: hidden';
    const before = (await guests()).length;
    await browserPage().click('.panel-titlebar-buttons [data-action="close"]');
    const hidden = await waitFor(browserWindow, value => value?.visible === false);
    unmapBrowser();
    const kept = await waitFor(taskbarEntries, list => list.some(entry => entry.kind === 'background-app' && entry.id === 'browser' && entry.background), 40, 150);
    const stillRunning = (await guests()).length;
    check('closed, it\'s hidden: its pages still running, its taskbar entry kept and marked as running in the background',
      hidden?.visible === false && stillRunning === before && kept.some?.(entry => entry.id === 'browser' && /running in the background/.test(entry.title)), { hidden, before, stillRunning, kept });
    await shellPage('taskbar').screenshot({ path: path.join(out, '03-taskbar-background.png') });

    current = 'shown again';
    await shellPage('taskbar').click('.taskbar-entry[data-kind="background-app"][data-id="browser"]');
    const back = await waitFor(browserWindow, value => value?.visible === true);
    mapBrowser();
    const backEntries = await waitFor(taskbarEntries, list => list.some(entry => entry.id === 'panel:browser') && !list.some(entry => entry.kind === 'background-app'), 40, 150);
    check('…a click on its entry shows it again, its tabs as they were', back?.visible === true && (await guests()).length === before && backEntries.some?.(entry => entry.id === 'panel:browser'), { back, backEntries });

    current = 'its menu';
    await shellPage('taskbar').click('.taskbar-entry[data-id="panel:browser"]', { button: 'right' });
    const menu = await waitFor(async () => shellPage('flyout').evaluate(() => ({
      text: document.querySelector('.taskbar-app-menu')?.textContent.replace(/\s+/g, ' ').trim() || '',
      ticked: document.querySelector('.taskbar-menu-item[aria-checked="true"]')?.dataset.closes || null,
    })), value => /Quit Browser/.test(value?.text || ''), 40, 150);
    await shellPage('flyout').click('.taskbar-menu-item[data-closes="quit"]');
    const saved = await waitFor(async () => JSON.parse(fs.readFileSync(path.join(userData, 'app-windows.json'), 'utf8')), value => value?.close?.browser === 'quit', 40, 100);
    check('right-click on its entry: its menu (Quit, and what closing it does: keeps it running, ticked), and "Quits it" kept',
      /Quit Browser/.test(menu?.text || '') && /Closing the window/.test(menu?.text || '') && menu.ticked === 'hide' && saved?.close?.browser === 'quit', { menu, saved });

    current = 'closed: quit';
    await browserPage().click('.panel-titlebar-buttons [data-action="close"]');
    const gone = await waitFor(browserWindow, value => value === null, 60, 150);
    unmapBrowser();
    const pagesLeft = await waitFor(guests, list => list.length === 0, 40, 150);
    const entriesAfter = await waitFor(taskbarEntries, list => !list.some(entry => /browser/.test(entry.id || '')), 40, 150);
    const refused = await command('new-tab', `${A}/solid?title=Third`);
    check('closed then, it quits: its window and pages gone, its entry gone; rev/new-tab says it isn\'t running',
      gone === null && Array.isArray(pagesLeft) && pagesLeft.length === 0 && !entriesAfter.some?.(entry => /browser/.test(entry.id || '')) && /isn.t running|not running/.test(refused?.error || ''),
      { gone, pagesLeft, entriesAfter, refused });

    current = 'Quit from the menu';
    await showBrowser();
    const again = await waitFor(browserWindow, value => value?.visible === true, 60, 150);
    mapBrowser();
    const engineAgain = await waitFor(async () => (await bootFrame(browserPage())?.evaluate(() => !!window.__browserEngine)) ?? false, Boolean, 100, 200);
    await waitFor(taskbarEntries, list => list.some(entry => entry.id === 'panel:browser'), 40, 150);
    await sleep(1500); // the window settled (its page takes the keyboard as it opens): the menu stays
    await shellPage('taskbar').click('.taskbar-entry[data-id="panel:browser"]', { button: 'right' });
    const menuAgain = await waitFor(async () => shellPage('flyout').evaluate(() => !!document.querySelector('.taskbar-app-menu [data-quit]')), Boolean, 40, 150);
    if (!menuAgain) {
      details['menu again'] = {
        entries: await taskbarEntries(),
        expanded: await shellPage('taskbar').evaluate(() => [...document.querySelectorAll('[aria-expanded="true"]')].map(item => item.dataset.id)),
        flyout: await shellPage('flyout').evaluate(() => document.body.innerHTML.slice(0, 300)),
      };
    }
    await shellPage('flyout').click('.taskbar-app-menu [data-quit]');
    const quit = await waitFor(browserWindow, value => value === null, 60, 150);
    check('opened again (its engine started again), then Quit from its menu: gone', again?.visible === true && engineAgain === true && quit === null, { again, engineAgain, quit });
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

  // With the shell's windows off (as on Windows): Atmos's one window, as before.
  current = 'the shell\'s windows off';
  const single = isolatedEnv('atmos-shell-browser-single-');
  pageTaskbar(single.installRoot);
  let one = null;
  try {
    fs.mkdirSync(path.join(single.home, 'run'), { recursive: true, mode: 0o700 });
    // Not the session, and no Hyprland at all (not even this machine's own).
    const env = { ...single.env, XDG_RUNTIME_DIR: path.join(single.home, 'run'), WAYLAND_DISPLAY: display };
    delete env.ATMOS_SESSION; delete env.HYPRLAND_INSTANCE_SIGNATURE;
    one = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--host-resolver-rules=MAP *.test 127.0.0.1'],
      cwd: repo, env,
    });
    const page = await atmosWindow(one);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    const boot = await waitFor(async () => page.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=boot')) || null, Boolean, 100, 200);
    await boot.evaluate(url => window.__browserEngine.newTab({ url }), `${A}/solid?title=One%20window%20page`);
    await page.evaluate(async () => {
      (await import('atmos-core/core/sidebar-shell.js')).openSidebar();
      for (const section of (await import('atmos-core/core/sidebar-document.js')).sidebarDocument().querySelectorAll('#settings-drawer .fin-section')) {
        if (/tabs/i.test(section.querySelector('.fin-section-name')?.textContent || '') && !section.classList.contains('open')) section.querySelector('.fin-section-label')?.click();
      }
    });
    const listed = await waitFor(async () => {
      const widget = (await sidebarPage(app, page)).frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=sidebar'));
      return widget ? widget.evaluate(() => [...document.querySelectorAll('.br-row .br-row-title')].map(el => el.textContent)) : [];
    }, list => Array.isArray(list) && list.includes('One window page'), 80, 200);
    const hosted = await waitFor(() => one.evaluate(({ webContents }) => webContents.getAllWebContents()
      .filter(contents => contents.getType() === 'webview').map(contents => ({ title: contents.getTitle(), host: contents.hostWebContents?.getURL() || null }))),
    list => list.some(guest => guest.title === 'One window page'), 60, 200);
    const windows = await one.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.webContents.getURL()));
    check('with the shell\'s windows off: the engine, its pages and the Tabs widget in Atmos\'s one window, as before',
      !!boot && Array.isArray(listed) && listed.includes('One window page') && hosted.some?.(guest => guest.title === 'One window page' && /index\.html/.test(guest.host || ''))
        && !windows.some(url => /panel\.html/.test(url)), { boot: !!boot, listed, hosted, windows });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (one) {
      const exited = new Promise(resolve => one.process().once('exit', resolve));
      one.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
        try { one.process().kill('SIGKILL'); } catch { /* gone */ }
      }
    }
    pages.close();
    fs.rmSync(single.home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
