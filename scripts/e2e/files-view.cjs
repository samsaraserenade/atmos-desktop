// Atmos Files' one view (docs/ATMOS_FILES.md), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will do), against a stand-in
// Hyprland, in a home of its own with real pictures and videos of many shapes (made by ffmpeg):
//   - the one view (3 Dec): a folder of pictures, videos and a text file, every item a row with its
//     columns, the pictures' small thumbnails (128 px, a smaller picture never enlarged); ↓ the next row;
//   - a song opened plays in its row (21 Dec): scrubbed, paused, through the viewer, another tab and folder, its end;
//   - every check's picture in the output folder.
//   - Files' tabs are its window's title bar (one tab there too, over the sidebar, Core's title row gone,
//     the window's buttons at its right end, the row's empty part a drag region);
// Usage: node scripts/e2e/files-view.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, optionalPluginsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files-view'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files-view.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, test, tries = 80, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
let current = 'starting';
let cleanUp = () => {};
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); cleanUp(); process.exit(3); }, 300000).unref();

// Pictures of many shapes (wide, tall, square, a panorama), two videos, and things that aren't pictures.
const SHAPES = [[1600, 1000], [900, 1600], [2000, 1000], [1000, 1000], [1200, 800], [800, 1200], [3000, 1000], [1280, 720], [1000, 1500], [1500, 1000], [1100, 1100], [1920, 1080], [700, 1050], [1600, 900], [1000, 1250], [1800, 1200], [240, 160]];
function plantHome(home) {
  for (const dir of ['Pictures/Trip', 'Documents', 'Videos']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' });
  const pictures = [];
  SHAPES.forEach(([w, h], n) => {
    const file = path.join(home, 'Pictures', 'Trip', `p${String(n + 1).padStart(2, '0')}-${w}x${h}.jpg`);
    ff('-f', 'lavfi', '-i', `testsrc2=s=${w}x${h}`, '-vf', `hue=h=${n * 22}`, '-frames:v', '1', '-q:v', '4', file);
    pictures.push({ file, w, h });
  });
  const videos = [['clip-wide.mp4', '1280x720'], ['clip-tall.mp4', '720x1280']].map(([name, size]) => {
    const file = path.join(home, 'Pictures', 'Trip', name);
    ff('-f', 'lavfi', '-i', `testsrc2=s=${size}:d=1`, '-c:v', 'mpeg4', file);
    return file;
  });
  fs.writeFileSync(path.join(home, 'Pictures', 'Trip', 'notes.txt'), 'not a picture');
  fs.writeFileSync(path.join(home, 'Documents', 'itinerary.txt'), 'plans');
  // Sizes: one big file deep in Documents, and 250 small ones whose names start like a search word.
  fs.mkdirSync(path.join(home, 'Documents', 'Big'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Documents', 'Big', 'zz-file-huge.bin'), Buffer.alloc(12 * 1024 * 1024, 1));
  fs.mkdirSync(path.join(home, 'Documents', 'many'), { recursive: true });
  for (let i = 0; i < 250; i++) fs.writeFileSync(path.join(home, 'Documents', 'many', `file-${String(i).padStart(3, '0')}.txt`), 'x');
  // Music: two albums under an artist's folder. Kid A with cover.jpg beside its songs; OK Computer's cover
  // inside its songs (an attached picture). Tags say titles and track numbers (out of name order).
  const art = path.join(home, 'cover-src.png');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=300x300', '-frames:v', '1', art);
  const song = (dir, file, { title, track, album, artist, cover = false }) => {
    fs.mkdirSync(dir, { recursive: true });
    ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', ...(cover ? ['-i', art, '-map', '0:a', '-map', '1:v', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', '-id3v2_version', '3'] : []),
      '-c:a', 'libmp3lame', '-metadata', `title=${title}`, '-metadata', `track=${track}`, '-metadata', `album=${album}`, '-metadata', `artist=${artist}`, path.join(dir, file));
  };
  const kidA = path.join(home, 'Music', 'Radiohead', 'Kid A'), ok = path.join(home, 'Music', 'Radiohead', 'OK Computer');
  song(kidA, 'a.mp3', { title: 'Kid A', track: 2, album: 'Kid A', artist: 'Radiohead' });
  song(kidA, 'b.mp3', { title: 'Everything In Its Right Place', track: 1, album: 'Kid A', artist: 'Radiohead' });
  ff('-f', 'lavfi', '-i', 'testsrc2=s=400x400', '-frames:v', '1', path.join(kidA, 'cover.jpg'));
  ff('-f', 'lavfi', '-i', "aevalsrc='(0.1+0.7*gte(t,30))*sin(2*PI*330*t)':d=60", '-metadata', 'title=The Long One', '-metadata', 'artist=Someone', '-metadata', 'album=Kid A', '-metadata', 'date=2000', '-c:a', 'libmp3lame', path.join(kidA, 'long.mp3'));
  // More songs than a search shows (200): Music lists every one.
  const many = path.join(home, 'Music', 'Many');
  fs.mkdirSync(many, { recursive: true });
  for (let n = 0; n < 230; n++) fs.copyFileSync(path.join(kidA, 'a.mp3'), path.join(many, `many ${n}.mp3`));
  song(ok, '01.mp3', { title: 'Airbag', track: 1, album: 'OK Computer', artist: 'Radiohead', cover: true });
  song(ok, '02.mp3', { title: 'Paranoid Android', track: 2, album: 'OK Computer', artist: 'Radiohead', cover: true });
  // A double LP in disc folders: one album, its discs apart in the panel.
  const yanqui = path.join(home, 'Music', 'GY!BE', "Yanqui U.X.O. (2x12'')");
  song(path.join(yanqui, "12''1"), 'a1.mp3', { title: '09-15-00', track: 1, album: 'Yanqui U.X.O.', artist: 'Godspeed You! Black Emperor' });
  song(path.join(yanqui, "12''2"), 'b1.mp3', { title: 'Rockets Fall', track: 1, album: 'Yanqui U.X.O.', artist: 'Godspeed You! Black Emperor' });
  fs.rmSync(art);
  return { pictures, videos };
}

(async () => {
  const { home, env } = isolatedEnv('atmos-files-view-');
  const { pictures, videos } = plantHome(home);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [] };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 1920, height: 1200, refreshRate: 60, scale: 1, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const xdg = { XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_CONFIG_HOME: path.join(home, '.config'), XDG_STATE_HOME: path.join(home, '.local', 'state') };
  fs.mkdirSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0'), { recursive: true });
  fs.writeFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), ['Documents', 'Pictures', 'Videos'].map(name => `file://${path.join(home, name)}\n`).join(''));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${optionalPluginsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...xdg, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', ATMOS_FILE_INDEX_DELAY_MS: '0' },
  });
  const child = app.process();
  cleanUp = () => {
    try { child.kill('SIGKILL'); } catch { /* gone */ }
    requests.close(); events.close();
    if (process.env.ATMOS_E2E_KEEP_HOME === '1') { console.error(`files-view.cjs: the run's home kept: ${home}`); return; }
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* left */ }
  };
  try {
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [1920, 1200], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'the index';
    await page.evaluate(async () => (await import('/system/files/files-panel.js')).showFiles());
    const files = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
    // The index's switch is Files' own (the drive's page).
    await files.waitForFunction(() => !!window.atmosCore?.files?.setIndex, null, { timeout: 30000 });
    await files.evaluate(() => window.atmosCore.files.setIndex({ on: true }));
    if (!files) throw new Error('no Files window');
    await files.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    const ready = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexStatus()), status => status?.state === 'ready' && !!status.stats, 200, 100);
    check('the index on and ready', ready?.state === 'ready', ready);
    const panelThen = await files.locator('.files-preview').isVisible();
    await files.locator('[data-act="preview"]').click();
    check('the preview panel is there from the start, and closes', panelThen && !await files.locator('.files-preview').isVisible(), panelThen);

    current = 'the title bar';
    const place = name => files.locator('.files-place', { hasText: name }).first();
    await place('Pictures').click();
    const bar = await waitFor(() => files.evaluate(() => {
      const tabs = document.querySelector('.files-titled > .files-tabs');
      const box = tabs?.getBoundingClientRect(), tab = document.querySelector('.files-titled .files-tab.active');
      const buttons = document.querySelector('.panel-titlebar-buttons')?.getBoundingClientRect();
      return tabs && !tabs.hidden ? {
        top: Math.round(box.top), left: Math.round(box.left), right: Math.round(box.right), width: innerWidth, tabs: document.querySelectorAll('.files-titled .files-tab').length,
        label: tab?.textContent.trim(), coreTitle: getComputedStyle(document.querySelector('.panel-titlebar-label')).display, drag: getComputedStyle(tabs).webkitAppRegion || getComputedStyle(tabs).getPropertyValue('-webkit-app-region'),
        buttonsLeft: buttons ? Math.round(buttons.left) : null, sidebarTop: Math.round(document.querySelector('.files-sidebar').getBoundingClientRect().top),
      } : null;
    }), value => value?.label === 'Pictures', 40, 100);
    await files.screenshot({ path: path.join(out, '00-title-bar.png') });
    check('Files\' tabs are its title bar: one tab there, across the top over the sidebar, Core\'s title row gone, stopping at the window\'s buttons, a drag region',
      bar && bar.top <= 1 && bar.left <= 1 && bar.tabs === 1 && bar.coreTitle === 'none' && bar.sidebarTop >= 36 && bar.buttonsLeft !== null && bar.right <= bar.buttonsLeft + 1 && bar.drag === 'drag', bar);

    // A real mouse (21 Dec: dragging had swallowed a plain click, and only dragging was tried).
    current = 'the tabs, clicked and dragged';
    const tabNames = () => files.evaluate(() => [...document.querySelectorAll('.files-tab')].map(tab => `${tab.textContent.trim()}${tab.classList.contains('active') ? '*' : ''}`).join(' '));
    const centre = (index, part = '.files-tab-name') => files.evaluate(([index, part]) => {
      const box = document.querySelectorAll('.files-tab')[index].querySelector(part).getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    }, [index, part]);
    await files.keyboard.press('Control+t');
    await waitFor(tabNames, names => names === 'Pictures Pictures*', 40, 100);
    await place('Documents').click();
    await waitFor(tabNames, names => names === 'Pictures Documents*', 40, 100);
    await files.mouse.click(...await centre(0));
    const byName = await waitFor(tabNames, names => names === 'Pictures* Documents', 20, 100);
    await files.mouse.click(...await centre(1, '.files-tab-icon'));
    const byIcon = await waitFor(tabNames, names => names === 'Pictures Documents*', 20, 100);
    check('A tab clicked, on its name or its icon, is the one shown', byName === 'Pictures* Documents' && byIcon === 'Pictures Documents*', { byName, byIcon });
    const [fromX, fromY] = await centre(1), [toX] = await centre(0);
    await files.mouse.move(fromX, fromY);
    await files.mouse.down();
    await files.mouse.move(toX - 30, fromY, { steps: 10 });
    await files.mouse.up();
    const dragged = await waitFor(tabNames, names => names === 'Documents* Pictures', 20, 100);
    check('…and dragged past the other, takes its place', dragged === 'Documents* Pictures', dragged);
    await sleep(300); // it glides to its place
    await files.mouse.click(...await centre(0, '.files-tab-close'));
    const closed = await waitFor(tabNames, names => names === 'Pictures*', 20, 100);
    check('…its ✕ closes it', closed === 'Pictures*', closed);

    current = 'drives';
    const drives = await files.evaluate(() => {
      const group = document.querySelector('.files-sidebar .files-drives');
      const sidebar = document.querySelector('.files-sidebar').getBoundingClientRect();
      const root = group?.querySelector('.files-drive');
      return group ? { last: group === document.querySelector('.files-sidebar').lastElementChild, bottomGap: Math.round(sidebar.bottom - group.getBoundingClientRect().bottom),
        name: root.querySelector('.files-drive-name')?.textContent, free: root.querySelector('.files-drive-free')?.textContent, bar: parseFloat(root.querySelector('.files-drive-bar i')?.style.width) } : null;
    });
    check('Drives at the foot of the sidebar: the file system with a bar of how full it is and what\'s free', drives?.last && drives.bottomGap <= 20 && drives.name === 'Local Disk (C:)' && /free of/.test(drives.free) && drives.bar > 0 && drives.bar <= 100, drives);

    current = 'one view';
    await place('Pictures').click();
    await files.locator('.files-item', { hasText: 'Trip' }).first().dblclick();
    await files.locator('.files-scroller').click({ position: { x: 5, y: 5 } }).catch(() => {});
    const loaded = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item img')].filter(img => img.complete && img.naturalWidth > 0).length), n => n >= 12, 150, 200);
    const layout = await files.evaluate(() => ({
      columns: !!document.querySelector('.files-columns') && getComputedStyle(document.querySelector('.files-columns')).display !== 'none',
      rows: [...document.querySelectorAll('.files-item')].map(el => ({ name: el.title, h: el.getBoundingClientRect().height, y: Math.round(el.getBoundingClientRect().top), size: el.querySelector('.files-col-size')?.textContent || '', nw: el.querySelector('img')?.naturalWidth || 0 })),
      gone: document.querySelectorAll('.files-section-label, .files-zoom, .files-details, .files-hero').length,
    }));
    await files.screenshot({ path: path.join(out, '03-one-view.png') });
    const names = layout.rows.map(row => row.name);
    check('one view: every item a row with its columns, nothing of sections left', layout.columns && layout.gone === 0 && names.length === pictures.length + videos.length + 1 && names.includes('notes.txt') && layout.rows.every(row => row.h === 30), { columns: layout.columns, gone: layout.gone, count: names.length });
    check('…the pictures\' small thumbnails (at most 128 px), loaded', loaded >= 12 && layout.rows.every(row => row.nw <= 128), layout.rows.map(row => row.nw));
    await files.locator('.files-item').first().click();
    await waitFor(() => files.locator('.files-item.selected').count(), n => n === 1, 20, 100);
    await files.keyboard.press('ArrowDown');
    await sleep(300);
    const focused = await files.evaluate(() => Math.round(document.querySelector('.files-item.focused')?.getBoundingClientRect().top));
    check('…↓ goes to the next row', focused === layout.rows[1].y, { focused, second: layout.rows[1].y });
    await place('Documents').click();
    const kept = await waitFor(() => files.evaluate(async () => ({ crumb: document.querySelector('.files-crumbs').textContent, prefs: await window.atmosCore.files.prefs(), names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent) })),
      value => /Documents/.test(value?.crumb || '') && value.names.includes('itinerary.txt'), 40, 100);
    check('…every folder the same list; no view or size saved', kept?.names.length > 0 && !('view' in kept.prefs) && !('zoom' in kept.prefs), kept && Object.keys(kept.prefs));
    await files.keyboard.press('Control+l');
    await files.locator('.files-bar').fill(path.join(home, 'Pictures', 'Trip'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.locator('.files-item').count(), n => n > 10, 60, 100);

    // / on its own as the path: a new Terminal tab in the folder shown, twice (its window opened, then another tab in it);
    // the folder in Files stays. Told by the shells' own folders (/proc).
    current = 'the Terminal here';
    const terminalFolders = () => {
      const found = [];
      for (const pid of fs.readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
        try { const cwd = fs.readlinkSync(`/proc/${pid}/cwd`); if (cwd.startsWith(home) && fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes('TERM_PROGRAM=') && fs.readlinkSync(`/proc/${pid}/fd/0`).startsWith('/dev/pts/')) found.push(cwd); } catch { /* gone, or not ours */ }
      }
      return found;
    };
    const typePath = async text => { await files.keyboard.press('Control+l'); await files.locator('.files-bar').fill(text); await files.keyboard.press('Enter'); };
    const trip = path.join(home, 'Pictures', 'Trip');
    await typePath('/');
    const first = await waitFor(async () => terminalFolders(), list => list.includes(trip), 60, 150);
    await typePath(path.join(home, 'Documents'));
    await waitFor(() => files.evaluate(() => document.querySelector('.files-crumbs').textContent), text => /Documents/.test(text), 40, 100);
    await typePath('/');
    const second = await waitFor(async () => terminalFolders(), list => list.includes(path.join(home, 'Documents')), 60, 150);
    const terminals = app.windows().filter(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=terminal'));
    const terminalTabs = terminals[0] ? await terminals[0].evaluate(() => document.querySelectorAll('.terminal-tab').length) : 0;
    const crumb = await files.evaluate(() => document.querySelector('.files-crumbs').textContent);
    check('/ typed as the path opens the Terminal in this folder, then a second tab in the next one; Files stays where it was',
      first.includes(trip) && second.includes(path.join(home, 'Documents')) && terminals.length === 1 && terminalTabs === 2 && /Documents/.test(crumb), { first, second, windows: terminals.length, terminalTabs, crumb });
    // The folder's menu does the same (a third tab).
    const empty = await files.locator('.files-scroller').boundingBox();
    await files.mouse.click(empty.x + empty.width / 2, empty.y + empty.height - 12, { button: 'right' });
    const menuRow = files.locator('.files-menu', { hasText: 'New folder' }).getByText('Open Terminal here');
    await menuRow.waitFor({ timeout: 5000 });
    await files.screenshot({ path: path.join(out, 'folder-menu.png') });
    const menuSays = await files.locator('.files-menu').innerText();
    check('the folder\'s menu: nothing about all of Files in it (hidden files are on the drive\'s page)', !/hidden/i.test(menuSays) && /Copy path/.test(menuSays), menuSays);
    await menuRow.click();
    const third = await waitFor(async () => terminalFolders(), list => list.filter(cwd => cwd === path.join(home, 'Documents')).length === 2, 60, 150);
    check('…and Open Terminal here in the folder\'s menu', third.filter(cwd => cwd === path.join(home, 'Documents')).length === 2, third);
    await typePath('/etc');
    const etc = await waitFor(() => files.evaluate(() => document.querySelector('.files-crumbs').textContent), text => /etc/.test(text), 40, 100);
    check('…a longer path still goes there', /etc/.test(etc), etc);
    await typePath(trip);
    await waitFor(() => files.locator('.files-item').count(), n => n > 10, 60, 100);

    // One bar: a word typed where the path was is a search; Esc, and the folder is back; clicked away, the search is said among the pieces.
    current = 'one bar';
    const searchBar = async text => { await files.locator('.files-bar-search').click(); await files.locator('.files-bar').fill(text); };
    const barNow = () => files.evaluate(() => ({ typing: !document.querySelector('.files-bar').hidden && document.activeElement === document.querySelector('.files-bar'), text: document.querySelector('.files-bar').value,
      crumbs: document.querySelector('.files-crumbs').hidden ? null : [...document.querySelectorAll('.files-crumb')].map(el => el.textContent), place: document.querySelector('.files-app').dataset.place, names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent) }));
    {
      await files.keyboard.press('Control+l');
      const pathIn = await barNow();
      await files.screenshot({ path: path.join(out, 'bar-path.png') });
      await files.keyboard.type('itinerary');
      const wordIn = await waitFor(barNow, now => now?.place === 'search' && now.names.includes('itinerary.txt'), 60, 100);
      await files.screenshot({ path: path.join(out, 'bar-search.png') });
      check('Ctrl+L has the path in it; a word typed over it searches as it goes, still typing', pathIn.typing && pathIn.text === trip && wordIn.typing && wordIn.text === 'itinerary' && wordIn.names.includes('itinerary.txt'), { pathIn, wordIn });
      await files.locator('.files-item').first().click();
      const clicked = await waitFor(barNow, now => !!now?.crumbs, 30, 100);
      await files.screenshot({ path: path.join(out, 'bar-left.png') });
      check('…clicked away: the search among the pieces, its results still there', /itinerary/.test(clicked.crumbs?.at(-1)) && clicked.place === 'search', clicked);
      await files.keyboard.press('Control+f');
      const again = await barNow();
      await files.keyboard.press('Escape');
      const escaped = await waitFor(barNow, now => now?.place === 'folder' && now.crumbs?.at(-1) === 'Trip' && now.names.length > 10, 60, 100);
      check('…Ctrl+F: the search to change; Esc: the folder it began in', again.typing && again.text === 'itinerary' && escaped.crumbs?.at(-1) === 'Trip' && !escaped.typing, { again, escaped: escaped.crumbs });
      await files.keyboard.press('Control+l'); await files.keyboard.type('/etc'); await files.keyboard.press('Escape');
      const barLeft = await barNow();
      check('…a path left with Esc goes nowhere', barLeft.crumbs?.at(-1) === 'Trip' && barLeft.place === 'folder', barLeft.crumbs);
    }

    // A picture opens in the type's default app: Files' viewer here, another one where that's what's set (BMP, to a stand-in).
    current = 'the default viewer';
    const openedWith = path.join(home, 'opened-with');
    const standIn = path.join(xdg.XDG_DATA_HOME, 'applications', 'stand-in-pictures.desktop');
    fs.mkdirSync(path.dirname(standIn), { recursive: true }); fs.mkdirSync(xdg.XDG_CONFIG_HOME, { recursive: true });
    fs.writeFileSync(`${standIn}.sh`, `#!/bin/sh\necho "$1" >> "${openedWith}"\n`, { mode: 0o755 });
    fs.writeFileSync(standIn, `[Desktop Entry]\nType=Application\nName=Stand-in pictures\nExec=${standIn}.sh %f\nMimeType=image/bmp;\n`);
    const mimeapps = path.join(xdg.XDG_CONFIG_HOME, 'mimeapps.list');
    fs.writeFileSync(mimeapps, '[Default Applications]\nimage/bmp=stand-in-pictures.desktop\nimage/jpeg=atmos-viewer.desktop\n');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', path.join(trip, 'zz-other.bmp')]);
    const viewerUp = () => files.evaluate(() => !!document.querySelector('.files-viewer'));
    await files.locator('.files-item[title="zz-other.bmp"]').first().dblclick();
    const handed = await waitFor(async () => (fs.existsSync(openedWith) ? fs.readFileSync(openedWith, 'utf8').trim() : ''), Boolean, 50, 100);
    const viewerAfter = await viewerUp();
    await files.locator('.files-item[title="p01-1600x1000.jpg"]').first().dblclick();
    const ours = await waitFor(viewerUp, Boolean, 50, 100);
    await files.keyboard.press('Escape'); await waitFor(async () => !await viewerUp(), Boolean, 50, 100);
    check('a picture opens in its type\'s default app: another one where it\'s set, else Files\' own viewer', handed === path.join(trip, 'zz-other.bmp') && !viewerAfter && ours && fs.readFileSync(openedWith, 'utf8').trim() === handed, { handed, viewerAfter, ours });
    fs.rmSync(path.join(trip, 'zz-other.bmp')); fs.rmSync(mimeapps); fs.rmSync(standIn);

    // The toolbar: the bar and the panel's button alone, over the list; the viewer beside them from top to bottom. What's made is
    // made from the folder's menu: a list too long for the window ends with an empty line to right-click.
    current = 'the toolbar';
    {
      const tools = await files.evaluate(() => [...document.querySelectorAll('.files-toolbar button')].filter(el => el.offsetParent && !el.closest('.files-crumbs')).map(el => el.getAttribute('aria-label')));
      const box = part => files.evaluate(part => { const { left, top, right, bottom } = document.querySelector(part).getBoundingClientRect(); return { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) }; }, part);
      const alone = await box('.files-toolbar'), main = await box('.files-main');
      await files.locator('[data-act="preview"]').click();
      const side = { viewer: await box('.files-preview'), bar: await box('.files-toolbar'), list: await box('.files-view'), foot: await box('.files-status') };
      await files.screenshot({ path: path.join(out, 'side.png') });
      check('the toolbar: Back, Forward, Up, the bar and Preview; the viewer has its whole side, the bar, the list and the status line the other', tools.join() === 'Back,Forward,Up,Search,Preview' && alone.right === main.right
        && side.viewer.top === side.bar.top && side.viewer.bottom === side.foot.bottom && side.viewer.right === main.right && [side.bar, side.list, side.foot].every(part => part.right === side.viewer.left), { tools, alone, main, side });
      await files.locator('[data-act="preview"]').click();
      await files.evaluate(() => { const list = document.querySelector('.files-scroller'); list.scrollTop = list.scrollHeight; });
      await sleep(200);
      // A narrow window: no panel, then no sidebar; the list has all that's left (30 Dec 2026: it stayed in the sidebar's 212 px).
      const narrow = {};
      for (const width of [740, 600, 480]) {
        narrow[width] = await files.evaluate(width => {
          const app = document.querySelector('.files-app'); app.style.right = 'auto'; app.style.width = `${width}px`;
          const seen = part => { const box = document.querySelector(part).getBoundingClientRect(), from = app.getBoundingClientRect().left; return box.width ? [Math.round(box.left - from), Math.round(box.right - from)] : null; };
          const found = { sidebar: seen('.files-sidebar'), list: seen('.files-view'), bar: seen('.files-toolbar'), columns: [...document.querySelectorAll('.files-column')].filter(cell => cell.offsetWidth).length };
          app.style.right = app.style.width = ''; return found;
        }, width);
      }
      check('a narrow window: the list and the bar fill what the sidebar leaves, all of it once it goes', Object.entries(narrow).every(([width, now]) => now.list[1] === +width && now.bar[1] === +width && now.list[0] === (now.sidebar ? now.sidebar[1] : 0)) && !!narrow[740].sidebar && !narrow[600].sidebar, narrow);
      const end = await box('.files-scroller');
      await files.mouse.click(end.left + 200, end.bottom - 10, { button: 'right' });
      await files.locator('.files-menu').getByText('New folder', { exact: true }).click();
      await waitFor(() => files.locator('.files-rename').count(), n => n === 1, 40, 100);
      await files.keyboard.type('Zz from the menu'); await files.keyboard.press('Enter');
      const madeOne = await waitFor(async () => fs.existsSync(path.join(trip, 'Zz from the menu')), Boolean, 40, 100);
      check('…New folder from the empty line at the end of a full list', madeOne);
      fs.rmdirSync(path.join(trip, 'Zz from the menu'));
    }

    // Convert, in the preview panel under the picture: as it is, nothing to make; a format or a size picked, its name and button.
    current = 'convert';
    {
      const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args]);
      const moving = 'aa-moving with a name that goes on and on (no sound) and on.gif';
      ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=400x300:d=2:r=10', path.join(trip, moving));
      ffmpeg('-i', path.join(trip, 'clip-wide.mp4'), '-pix_fmt', 'yuv420p', path.join(trip, 'ab-film.mp4'));
      const convertNow = () => files.evaluate(() => {
        const box = document.querySelector('.files-preview .files-convert'); if (!box) return null;
        const options = name => [...box.querySelectorAll(`input[name="files-convert-${name}"]`)].map(el => el.parentElement.textContent);
        const picked = name => box.querySelector(`input[name="files-convert-${name}"]:checked`)?.parentElement.textContent ?? null;
        const [name, end] = box.querySelectorAll('.files-convert-to span'), make = box.querySelector('.files-convert-make');
        return { of: document.querySelector('.files-preview').getAttribute('aria-label').replace(/^Preview(: )?/, ''), format: picked('format'), size: picked('size'), sizes: options('size'), to: make.hidden ? null : name.textContent + end.textContent, end: end?.textContent, cut: name ? name.scrollWidth > name.clientWidth : null, whole: end ? end.getBoundingClientRect().right <= make.querySelector('button').getBoundingClientRect().left : null, focused: box.contains(document.activeElement) };
      });
      const pickIn = text => files.locator('.files-convert .files-choice label', { hasText: text }).first().click();
      const openConvert = async (name, sized) => {
        await files.locator(`.files-item[title="${name}"]`).first().click();
        return waitFor(convertNow, now => now?.of === name && now.sizes[0] === sized, 60, 100);
      };
      await files.locator('[data-act="preview"]').click();
      const begun = await openConvert(moving, '400 × 300');
      await files.screenshot({ path: path.join(out, 'convert-1.png') });
      await pickIn('200 × 150');
      const half = await convertNow();
      await files.screenshot({ path: path.join(out, 'convert-2.png') });
      check('a GIF chosen, the panel says what it can become: as it is, nothing to make; half the size, its name and button, the name\'s end whole', begun.format === 'GIF' && begun.size === '400 × 300' && begun.to === null && half.to === moving.replace('.gif', ' (half size).gif') && half.end === ' (half size).gif' && half.cut && half.whole, { begun, half });
      const box = await files.evaluate(() => !!document.querySelector('.files-dialog'));
      await files.keyboard.press('Enter');
      const made = path.join(trip, moving.replace('.gif', ' (half size).gif'));
      const after = await waitFor(convertNow, now => now?.of === path.basename(made) && now.sizes[0] === '200 × 150', 80, 100);
      const frames = execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=width,nb_read_packets', '-of', 'csv=p=0', made], { encoding: 'utf8' }).trim();
      check('…Enter makes it beside the first, still moving, and it\'s the one shown; no dialog', frames === '200,20' && after.to === null && !box, { frames, after });
      const film = await openConvert('ab-film.mp4', '720p');
      // As wide as what's over it, the panel dragged wide.
      const edge = await files.locator('.files-preview-edge').boundingBox();
      await files.mouse.move(edge.x + 3, edge.y + 200); await files.mouse.down(); await files.mouse.move(edge.x - 260, edge.y + 200, { steps: 4 }); await files.mouse.up();
      const wide = await files.evaluate(() => { const box = part => { const { left, right } = document.querySelector(part).getBoundingClientRect(); return [Math.round(left), Math.round(right)]; }; return { video: box('.files-preview-picture'), rows: box('.files-convert'), last: box('.files-choice > div')[1] }; });
      await files.screenshot({ path: path.join(out, 'convert-wide.png') });
      check('…its rows as wide as the picture over them', wide.video.join() === wide.rows.join() && wide.last === wide.video[1] && wide.video[1] - wide.video[0] > 560, wide);
      const now = await files.locator('.files-preview-edge').boundingBox();
      await files.mouse.move(now.x + 3, now.y + 200); await files.mouse.down(); await files.mouse.move(edge.x + 3, now.y + 200, { steps: 4 }); await files.mouse.up();
      await pickIn('MP3');
      const mp3 = await convertNow();
      await files.screenshot({ path: path.join(out, 'convert-3.png') });
      await pickIn('MP4');
      const again = await convertNow();
      await files.keyboard.press('Escape');
      const left = await convertNow();
      check('…a video: 720p and smaller; as an MP3, then as it is again: nothing to make; Esc, back in the list', film.sizes.join() === '720p,480p' && mp3.to === 'ab-film.mp3' && again.to === null && !left.focused, { film, mp3, again, left });
      const odd = await openConvert('clip-wide.mp4', 'Full');
      check('…a video the window can\'t play: its sizes by name', odd.sizes.join() === 'Full,1080p,720p,480p', odd);
      await files.keyboard.press('Escape');
      await files.locator('.files-item[title="p01-1600x1000.jpg"]').first().click();
      await files.locator('.files-item[title="p02-900x1600.jpg"]').first().click({ modifiers: ['Control'] });
      const two = await waitFor(convertNow, now => now?.sizes[0] === 'Full' && now.format === 'JPEG', 60, 100);
      await pickIn('Half');
      const both = await convertNow();
      check('…two pictures at once: one choice for both', two.to === null && both.to === '2 new files, JPEG', { two, both });
      await files.locator('[data-act="preview"]').click();
      for (const name of [moving, path.basename(made), 'ab-film.mp4']) fs.rmSync(path.join(trip, name), { force: true });
    }

    // F2 on a row.
    await files.locator('.files-item[title="notes.txt"]').first().click();
    await files.keyboard.press('F2');
    const chosen = await waitFor(() => files.evaluate(() => document.querySelector('.files-rename')?.selectionEnd), value => value === 5, 40, 100);
    await files.keyboard.type('ideas');
    await files.keyboard.press('Enter');
    const renamed = await waitFor(async () => fs.existsSync(path.join(home, 'Pictures', 'Trip', 'ideas.txt')), Boolean, 40, 100);
    details.rename = { chosen, rename: await files.evaluate(() => !!document.querySelector('.files-rename')) };
    check('F2 renames in place, the name before its plugin chosen first', chosen === 5 && renamed, details.rename);

    current = 'sizes';
    // "fil": 251 match; the best 200 by name are the file-NNN ones. Sorted by Size, the index sorts all 251.
    await searchBar('fil');
    await waitFor(() => files.locator('.files-count').textContent(), text => /results/.test(text || ''), 60, 150);
    const firstByName = await files.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent));
    // The columns fit what's in them, against the right edge (30 Dec 2026): nothing cut, at any width they're all there at.
    const fitted = () => files.evaluate(() => { const right = document.querySelector('.files-columns').getBoundingClientRect().right; const cells = [...document.querySelectorAll('.files-item .files-cell:is(.files-col-modified, .files-col-size, .files-col-type)')].filter(cell => cell.offsetWidth); const room = Math.max(...[...document.querySelectorAll('.files-item .files-col-type, .files-column.files-col-type span')].map(cell => { const words = document.createRange(); words.selectNodeContents(cell); return right - words.getBoundingClientRect().right; })); return { cells: cells.length, cut: cells.filter(cell => cell.scrollWidth > cell.clientWidth).map(cell => cell.textContent), room: Math.round(room) }; });
    const fits = await fitted();
    // (…with a scrollbar too, which takes its width from the rows alone: the list made too short for them.)
    const lined = await files.evaluate(async () => {
      const list = document.querySelector('.files-view'), scroller = document.querySelector('.files-scroller');
      list.style.bottom = 'auto'; list.style.height = '110px';
      await new Promise(done => setTimeout(done, 300));
      const end = el => { const words = document.createRange(); words.selectNodeContents(el); return words.getBoundingClientRect().right; };
      const found = { bar: scroller.offsetWidth - scroller.clientWidth, off: Math.abs(end(document.querySelector('.files-column.files-col-type span')) - end(document.querySelector('.files-item .files-col-type'))) };
      list.style.bottom = list.style.height = ''; return found;
    });
    check('the headings end where the rows do, with a scrollbar too', lined.bar > 0 && lined.off < 1, lined);
    check('the columns fit: nothing cut, every type (and its heading) at the right edge', fits.cells > 0 && !fits.cut.length && fits.room > 0 && fits.room <= 24, fits);
    await files.locator('.files-column[data-sort="size"]').click();
    const bySize = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].slice(0, 3).map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent])),
      rows => rows?.[0]?.[0] === 'zz-file-huge.bin', 60, 150);
    check('a search sorted by Size: the biggest of every match first (not among the best 200 by name)', !firstByName.includes('zz-file-huge.bin') && bySize?.[0]?.[0] === 'zz-file-huge.bin' && /12(\.0)? MB/.test(bySize[0][1]), { firstByName: firstByName.slice(0, 3), bySize });
    // "*" sorted by Size: everything indexed, biggest first, folders by their totals among the files.
    await searchBar('*');
    const everything = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].slice(0, 3).map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent])),
      rows => rows?.[0]?.[0] === 'Documents', 60, 150);
    await files.screenshot({ path: path.join(out, '06-biggest.png') });
    check('"*" by Size: the biggest folders and files on top, a folder\'s size its total', everything?.[0]?.[0] === 'Documents' && /12(\.0)? MB/.test(everything[0][1]) && everything.some(row => row[0] === 'zz-file-huge.bin'), everything);
    // A folder's listing: its folders' sizes in the Size column.
    await searchBar('');
    await place('Home').click();
    const homeSizes = await waitFor(() => files.evaluate(() => Object.fromEntries([...document.querySelectorAll('.files-item')].map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent]))),
      rows => /MB/.test(rows?.Documents || ''), 60, 150);
    await files.screenshot({ path: path.join(out, '07-folder-sizes.png') });
    check('a folder\'s list: each folder\'s size from the index', /12(\.0)? MB/.test(homeSizes?.Documents || '') && /MB|KB/.test(homeSizes?.Pictures || ''), homeSizes);
    current = 'Player';
    await files.keyboard.press('Control+l');
    await files.locator('.files-bar').fill(path.join(home, 'Music', 'Radiohead', 'Kid A'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent)), list => list?.includes('a.mp3'), 40, 100);
    await searchBar('type:audio');
    const songs = await waitFor(() => files.locator('.files-count').textContent(), text => /^2\d\d results/.test(text || ''), 100, 100);
    check('type:audio finds every song, past 200', /^2[3-9]\d results/.test(songs), songs);
    await files.locator('.files-place', { hasText: 'Home' }).click(); // out of the search field, which keeps its own keys
    await files.keyboard.press('Control+l');
    await files.locator('.files-bar').fill(path.join(home, 'Music', 'Radiohead', 'Kid A'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => document.querySelectorAll('.files-item').length), n => n > 0 && n < 8, 60, 100);
    // The song's row is its player (21 Dec): opened, it plays there, in place of its date, size and type.
    const row = name => files.locator(`.files-item[title="${name}"]`).first();
    const playing = () => files.evaluate(() => {
      const row = document.querySelector('.files-item.files-playing'), away = document.querySelector('.files-away');
      const [at, bar, length] = ['.files-song-at', '.files-song-bar', '.files-song-length'].map(part => row?.querySelector(part));
      return { row: row?.title || null, paused: !!row?.classList.contains('files-paused'), at: at?.textContent, length: length?.textContent,
        filled: bar ? bar.firstElementChild.getBoundingClientRect().width / bar.getBoundingClientRect().width : null,
        columns: row ? [...row.querySelectorAll('.files-col-modified, .files-col-size, .files-col-type')].filter(cell => cell.offsetWidth).length : null,
        rows: document.querySelectorAll('.files-playing').length, away: away.hidden ? null : away.textContent.trim(), dialog: document.querySelector('.files-dialog h2')?.textContent || null };
    });
    await row('long.mp3').dblclick();
    const opened = await waitFor(playing, now => now?.row === 'long.mp3' && now.length === '1:00' && now.filled > 0, 60, 100);
    await files.screenshot({ path: path.join(out, '10-song-opened.png') });
    check('a song opened plays in its row, its scrubber where the columns were, no dialog', opened?.row === 'long.mp3' && opened.length === '1:00' && opened.columns === 0 && !opened.paused && !opened.dialog, opened);
    const said = await waitFor(() => files.evaluate(() => { const now = navigator.mediaSession.metadata; return now && [now.title, now.artist, now.album, now.artwork.length]; }), value => value?.[3] === 1, 60, 100);
    check('…and the system is told what it is (Now Playing said the window\'s name)', JSON.stringify(said) === JSON.stringify(['The Long One', 'Someone', 'Kid A', 1]), said);
    const barBox = await files.locator('.files-song-bar').boundingBox();
    await files.mouse.move(barBox.x + 10, barBox.y + barBox.height / 2);
    await files.mouse.down();
    await files.mouse.move(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2, { steps: 5 });
    await files.mouse.up();
    const scrubbed = await waitFor(playing, now => now?.filled > 0.48 && now.filled < 0.56, 30, 100);
    check('…its scrubber dragged to the middle: it plays from there, nothing else done by it', scrubbed?.filled > 0.48 && scrubbed.filled < 0.56 && /^0:3\d$/.test(scrubbed.at) && !scrubbed.paused, scrubbed);
    await row('long.mp3').locator('.files-song-play').click();
    const pausedNow = await waitFor(playing, now => now?.paused, 20, 100);
    await row('long.mp3').locator('.files-song-play').click();
    const onAgain = await waitFor(playing, now => now && !now.paused, 20, 100);
    check('…its button pauses it and plays it on from there', pausedNow?.paused && !onAgain?.paused && onAgain?.filled > 0.48, { pausedNow, onAgain });
    // The panel has its cover (the folder's) and what it is; the cover pressed is the same player.
    const look = () => files.evaluate(() => {
      const look = document.querySelector('.files-song-look');
      if (!look) return null;
      const cover = look.querySelector('.files-song-cover').getBoundingClientRect(), side = look.querySelector('.files-song-side').getBoundingClientRect();
      return { title: look.querySelector('.files-song-title').textContent, artist: look.querySelector('.files-song-artist').textContent, album: look.querySelector('.files-song-album').textContent,
        cover: look.querySelector('.files-song-cover img')?.naturalWidth || 0, playing: look.classList.contains('is-playing'), beside: side.left >= cover.right, under: side.top >= cover.bottom };
    });
    const wasOpen = await files.evaluate(() => !document.querySelector('.files-preview').hidden);
    if (!wasOpen) await files.keyboard.press('Alt+p');
    const looked = await waitFor(look, now => now?.cover, 60, 100);
    check('…the panel shows its cover, title, artist and album', looked?.cover === 400 && looked.title === 'The Long One' && looked.artist === 'Someone' && looked.album === 'Kid A · 2000' && looked.playing && looked.under, looked || await look());
    // One scrubber at a time: the waveform here, the row its columns.
    const scrubbers = () => files.evaluate(() => {
      const row = document.querySelector('.files-item.files-playing'), canvas = document.querySelector('.files-wave canvas');
      const seen = el => !!el && el.getClientRects().length > 0;
      let bars = null;
      if (canvas?.width) {
        const at = y => { const { data } = canvas.getContext('2d').getImageData(0, y, canvas.width, 1), runs = []; let from = -1; for (let x = 0; x <= canvas.width; x++) { const on = x < canvas.width && data[x * 4 + 3] > 20; if (on && from < 0) from = x; else if (!on && from >= 0) { runs.push([from, x - from]); from = -1; } } return runs; };
        const runs = at(Math.round(canvas.height / 2)), loud = at(Math.round(canvas.height * 0.2)), size = [...runs].sort((a, b) => a[1] - b[1])[Math.floor(runs.length / 2)]?.[1];
        bars = { count: runs.length, size, odd: runs.filter(run => run[1] !== size).length, spare: runs.length ? Math.max(runs[0][0], canvas.width - runs.at(-1)[0] - runs.at(-1)[1]) : null, loudFrom: loud.filter(run => run[1] <= 3)[0]?.[0] / canvas.width };
      }
      return { row: seen(row?.querySelector('.files-song')), date: seen(row?.querySelector('.files-col-modified')), wave: seen(canvas), bars };
    });
    const withWave = await waitFor(scrubbers, now => now?.wave && !now.row && now.bars?.count > 20, 40, 100);
    check('…its waveform is the scrubber, quiet then loud, side to side; the row has its date back', withWave && withWave.date && withWave.bars.loudFrom > 0.45 && withWave.bars.loudFrom < 0.55 && withWave.bars.odd <= 2 && withWave.bars.spare <= 4, withWave || await scrubbers());
    const waveBox = await files.locator('.files-wave').boundingBox();
    await files.mouse.click(waveBox.x + waveBox.width * 0.75, waveBox.y + waveBox.height / 2);
    const waved = await waitFor(() => files.evaluate(() => document.querySelector('.files-song-time')?.textContent), now => /^0:4[4-7]$/.test(now || ''), 30, 100);
    check('…pressed at three quarters, it plays from there', !!waved, waved);
    await files.locator('.files-song-cover').click();
    const coverPaused = await waitFor(async () => ({ ...await playing(), look: await look() }), now => now.paused && !now.look.playing, 20, 100);
    await files.locator('.files-song-cover').click();
    const coverOn = await waitFor(async () => ({ ...await playing(), look: await look() }), now => !now.paused && now.look.playing, 20, 100);
    check('…its cover pressed: paused, and on again', !!coverPaused && !!coverOn, { coverPaused, coverOn });
    const edge = await files.locator('.files-preview-edge').boundingBox();
    const dragEdge = async (from, to) => { await files.mouse.move(from, edge.y + 300); await files.mouse.down(); await files.mouse.move(to, edge.y + 300, { steps: 6 }); await files.mouse.up(); };
    await dragEdge(edge.x + 3, edge.x - 330);
    const wide = await waitFor(look, now => now?.beside, 30, 100);
    await files.screenshot({ path: path.join(out, '10d-song-wide.png') });
    check('…wider: what it is beside its cover', !!wide, wide || await look());
    const wideBars = await scrubbers();
    check('…and more bars, each the same size', wideBars.bars.count > withWave?.bars.count * 1.5 && wideBars.bars.size === withWave.bars.size && wideBars.bars.odd <= 2 && wideBars.bars.spare <= 4, { withWave, wideBars });
    await dragEdge((await files.locator('.files-preview-edge').boundingBox()).x + 3, edge.x + 3);
    // Another song looked at while it plays: it plays on.
    await row('b.mp3').click();
    const another = await waitFor(look, now => now?.title === 'Everything In Its Right Place', 40, 100);
    const stillOn = await playing();
    const rowAgain = await waitFor(scrubbers, now => now?.row && !now.date, 20, 100);
    check('…another looked at: this one plays on, its scrubber back in its row', another?.playing === false && stillOn.row === 'long.mp3' && !stillOn.paused && !!rowAgain, { another, stillOn, rowAgain });
    await row('long.mp3').click();
    const waveAgain = await waitFor(scrubbers, now => now?.wave && !now.row, 40, 100);
    await files.keyboard.press('Alt+p');
    const closedAgain = await waitFor(scrubbers, now => now?.row && !now.wave, 20, 100);
    check('…the panel closed: the scrubber\'s in the row', !!waveAgain && !!closedAgain, { waveAgain, closedAgain });
    if (wasOpen) await files.keyboard.press('Alt+p');
    // Another file looked at, then a picture full screen and back: it plays on.
    await row('cover.jpg').dblclick();
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-viewer, .fv-overlay, [class*="viewer"]')), Boolean, 30, 100);
    await files.keyboard.press('Escape');
    await sleep(400);
    await files.locator('.files-song-bar').click({ position: { x: 20, y: 8 } });
    await sleep(700);
    const afterViewer = await playing();
    check('…a picture opened and closed: it plays on, and still seeks', afterViewer.row === 'long.mp3' && !afterViewer.paused && afterViewer.filled < 0.2, afterViewer);
    // A new tab, elsewhere: the status line has it.
    await files.keyboard.press('Control+t');
    await place('Documents').click();
    const elsewhere = await waitFor(playing, now => /long\.mp3/.test(now?.away || '') && now.row === null, 30, 100);
    await sleep(1200);
    const later = await playing();
    await files.screenshot({ path: path.join(out, '10b-song-elsewhere.png') });
    check('…in another tab and folder it plays on, in the status line', /long\.mp3/.test(elsewhere?.away || '') && elsewhere.row === null && later.away !== elsewhere.away, { elsewhere, later });
    const ends = await files.evaluate(() => { const box = part => document.querySelector(part).getBoundingClientRect(); return { left: box('.files-count').left - box('.files-status').left, right: box('.files-status').right - box('.files-away').right }; });
    check('…at the right end of the status line, what\'s selected at the left', ends.left < 20 && ends.right < 20, ends);
    await files.locator('.files-status').screenshot({ path: path.join(out, 'status-song.png') });
    await files.locator('.files-away-name').click();
    const backAt = await waitFor(playing, now => now?.row === 'long.mp3' && now.away === null, 40, 100);
    check('…its name there goes back to its row', backAt?.row === 'long.mp3' && backAt.away === null, backAt);
    // Another pressed on its icon: that one instead; at its end, nothing plays.
    await row('a.mp3').hover();
    await row('a.mp3').locator('.files-song-play').click();
    const other = await waitFor(playing, now => now?.row === 'a.mp3', 30, 100);
    const ended = await waitFor(playing, now => now?.rows === 0, 60, 100);
    check('…another\'s icon pressed plays that one instead, and at its end its row is a row again', other?.row === 'a.mp3' && other.rows === 1 && ended?.rows === 0 && ended.away === null, { other, ended });
    await files.keyboard.press('Control+w');

    current = 'Text';
    const docs = path.join(home, 'Documents');
    const notes = path.join(docs, 'notes.txt');
    fs.writeFileSync(notes, '# Notes\r\nfirst line\r\n');
    fs.writeFileSync(path.join(docs, 'blob.dat'), Buffer.from([1, 0, 2, 0, 3]));
    await files.keyboard.press('Control+l');
    await files.locator('.files-bar').fill(docs);
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => /notes\.txt/.test(el.textContent))), Boolean, 40, 100);
    const pick = async name => { await files.locator('.files-item').filter({ hasText: name }).first().click(); };
    const lookState = () => files.evaluate(() => {
      const look = document.querySelector('.files-preview .files-text');
      return look ? { value: look.querySelector('textarea').value, state: document.querySelector('.files-preview .files-text-state').textContent, focused: document.activeElement?.classList.contains('files-text-area') } : null;
    });
    // The preview panel (preview.js, 10 Dec 2026): a text file shows in it, beside the list, to read and change.
    await pick('notes.txt');
    await files.keyboard.press(' ');
    const shown = await waitFor(lookState, value => value?.value != null, 40, 100);
    const panel = await files.evaluate(() => ({ open: !document.querySelector('.files-preview')?.hidden, listFocused: document.activeElement?.classList.contains('files-scroller') }));
    check('Space on a text file: its content in the preview panel beside the list, the list keeping the keys', shown?.value === '# Notes\nfirst line\n' && panel.open && !shown.focused, { shown, panel });
    await files.locator('.files-preview textarea').click();
    await files.keyboard.press('Control+End');
    await files.keyboard.type('added');
    const edited = await lookState();
    const plainHead = await files.evaluate(() => { const top = part => document.querySelector(part).getBoundingClientRect(); const save = top('.files-preview .files-text-save'), panel = top('.files-preview'); return { text: Math.round(top('.files-preview .files-text').top - panel.top), save: save.width > 0 && save.top >= panel.top && save.right <= panel.right }; });
    check('a plain text file has no header: the text from the top, Save over it, nothing moved by typing', plainHead.text === 0 && plainHead.save, plainHead);
    if (process.env.ATMOS_E2E_SHOTS === '1') await files.screenshot({ path: path.join(out, 'text-look.png') });
    check('…typing in it changes it ("Edited")', edited?.state === 'Edited', edited);
    await files.keyboard.press('Control+s');
    const onDisk = await waitFor(async () => fs.readFileSync(notes, 'utf8'), text => text.endsWith('added'), 40, 100);
    const savedState = await lookState();
    check('…Ctrl+S saves it in place, its CRLF line endings kept', onDisk === '# Notes\r\nfirst line\r\nadded' && savedState?.state === 'Saved', { onDisk, savedState });
    await files.keyboard.type('!');
    await pick('blob.dat');
    const asked = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 30, 100);
    await files.locator('.files-dialog button').filter({ hasText: 'Don’t save' }).click();
    const gone = await waitFor(lookState, value => value === null, 30, 100);
    check('…choosing another file with changes asks; Don’t save moves on, the file as it was', /Save the changes/.test(asked || '') && gone === null && fs.readFileSync(notes, 'utf8').endsWith('added'), { asked, gone });
    await pick('notes.txt');
    await waitFor(lookState, value => value?.value != null, 40, 100);
    await files.locator('.files-preview textarea').click();
    await files.keyboard.type('mine');
    fs.writeFileSync(notes, 'someone else wrote this');
    await files.keyboard.press('Control+s');
    const conflict = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 30, 100);
    await files.locator('.files-dialog button').filter({ hasText: 'Read it again' }).click();
    const reread = await waitFor(lookState, value => value?.value === 'someone else wrote this', 30, 100);
    check('…changed on the disk meanwhile: asked before saving over it; Read it again shows what\'s there', /changed on the disk/.test(conflict || '') && reread?.value === 'someone else wrote this' && fs.readFileSync(notes, 'utf8') === 'someone else wrote this', { conflict, reread });
    await files.keyboard.press('Escape');
    await pick('blob.dat');
    const blobPanel = await waitFor(() => files.evaluate(() => ({ text: !!document.querySelector('.files-preview .files-text'), name: document.querySelector('.files-preview').getAttribute('aria-label').replace(/^Preview(: )?/, '') })), value => value?.name === 'blob.dat', 30, 100);
    check('the panel follows what\'s chosen: a file that isn\'t text says there\'s no preview', blobPanel?.name === 'blob.dat' && !blobPanel.text && await files.locator('.files-preview-body').textContent() === 'No preview for this kind of file', blobPanel);
    await files.keyboard.press(' ');
    const blob = await waitFor(() => files.evaluate(() => ({ dialog: document.querySelector('.files-dialog h2')?.textContent || null })), value => value?.dialog, 30, 100);
    check('Space on a file that isn\'t text: its properties, as before', blob?.dialog === 'blob.dat', blob);
    await files.keyboard.press('Escape');
    // A folder: what's in it, and one pressed goes there with it chosen (30 Dec 2026).
    fs.mkdirSync(path.join(docs, 'Box', 'Deep'), { recursive: true }); fs.mkdirSync(path.join(docs, 'Empty'), { recursive: true });
    fs.writeFileSync(path.join(docs, 'Box', 'b.txt'), 'bee'); fs.writeFileSync(path.join(docs, 'Box', 'a.txt'), 'ay'); fs.writeFileSync(path.join(docs, 'Box', '.quiet'), '');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].filter(el => /Box|Empty/.test(el.textContent)).length), n => n === 2, 40, 100);
    await pick('Empty');
    const bare = await waitFor(() => files.locator('.files-preview-body').textContent(), text => text === 'Nothing in it', 40, 100);
    await pick('Box');
    const inside = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-inside-row')].map(row => row.textContent)), rows => rows?.length === 3, 40, 100);
    if (process.env.ATMOS_E2E_SHOTS === '1') await files.screenshot({ path: path.join(out, 'inside.png') });
    check('a folder chosen: what\'s in it, folders first, hidden ones left out; an empty one says so', bare === 'Nothing in it' && [...(inside || [])].sort().join() === 'Deep,a.txt2 B,b.txt3 B' && inside[0] === 'Deep', { bare, inside });
    await files.locator('.files-inside-row', { hasText: 'b.txt' }).click();
    const landed = await waitFor(() => files.evaluate(() => ({ at: document.querySelector('.files-crumbs').textContent, chosen: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent).join() })), now => now?.chosen === 'b.txt', 40, 100);
    check('…one of them pressed: that folder, with it chosen', /Box$/.test(landed?.at || '') && landed.chosen === 'b.txt', landed);
    await files.keyboard.press('Alt+ArrowUp');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => /notes\.txt/.test(el.textContent))), Boolean, 40, 100);
    // Markdown: formatted, with two buttons over it (icons, named for a screen reader).
    fs.writeFileSync(path.join(docs, 'page.md'), '# A page\n\nWords.\n\n## One\n\nMore.\n\n## Two\n\nThe last.\n');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => /page\.md/.test(el.textContent))), Boolean, 40, 100);
    await pick('page.md');
    const buttons = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-preview-head .files-code-toggle')].filter(el => el.offsetWidth).map(el => ({ name: el.getAttribute('aria-label'), size: [el.offsetWidth, el.offsetHeight].join(), icon: !!el.querySelector('svg'), on: el.getAttribute('aria-pressed') }))), now => now?.length === 2, 40, 100);
    if (process.env.ATMOS_E2E_SHOTS === '1') await files.screenshot({ path: path.join(out, 'markdown.png') });
    check('Markdown: Formatted and Outline are icon buttons', buttons?.map(one => one.name).join() === 'Formatted,Outline' && buttons.every(one => one.icon && one.size === '30,30') && buttons[0].on === 'true', buttons);
    // A code file's git history (history.js, 21 Dec 2026): a bar a commit, the last what's changed since.
    const code = path.join(docs, 'tool.js');
    const git = (...args) => execFileSync('/usr/bin/git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd: docs, env: { PATH: '/usr/bin:/bin', HOME: home }, stdio: 'ignore' });
    git('init', '-q');
    fs.writeFileSync(code, 'function one() {\n  return 1;\n}\n');
    git('add', 'tool.js'); git('commit', '-qm', 'First');
    fs.writeFileSync(code, 'function one() {\n  return 2;\n}\n');
    git('commit', '-qam', 'Two, not one');
    fs.writeFileSync(code, 'function one() {\n  return 2;\n}\none();\n');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => /tool\.js/.test(el.textContent))), Boolean, 40, 100);
    await pick('tool.js');
    const timeline = () => files.evaluate(() => {
      const view = [...document.querySelectorAll('.files-preview .files-code-main')].find(el => !el.hidden);
      return { bars: document.querySelectorAll('.files-history i').length, words: document.querySelector('.files-history-caption span')?.textContent, value: view?.querySelector('textarea').value, readOnly: view?.querySelector('textarea').readOnly, lit: [...(view?.querySelectorAll('.is-new, .is-old') || [])].map(el => (el.matches('.is-old') ? '-' : '+') + el.textContent) };
    });
    const bars = await waitFor(timeline, value => value?.bars === 3, 40, 100);
    check('a code file in a git repository: a block for each commit and one for what\'s changed since', bars?.bars === 3 && bars.lit.length === 0 && bars.readOnly === false, bars);
    // The header (30 Dec 2026): a text file's is its history and outline, never its name again; with neither, there's none.
    const header = () => files.evaluate(() => { const head = document.querySelector('.files-preview-head'); const box = head.getBoundingClientRect(); return { inFlow: getComputedStyle(head).position !== 'absolute', height: Math.round(box.height), textTop: Math.round(document.querySelector('.files-preview .files-text')?.getBoundingClientRect().top - document.querySelector('.files-preview').getBoundingClientRect().top) }; });
    const codeHead = await header();
    check('a code file\'s header: its history, one row, without its name', codeHead.inFlow && codeHead.height === 46, codeHead);
    await files.locator('.files-history i').nth(1).click();
    const then = await waitFor(timeline, value => value?.readOnly, 30, 100);
    if (process.env.ATMOS_E2E_SHOTS === '1') await files.screenshot({ path: path.join(out, 'history.png') });
    check('…a block clicked: the file as it was then, read only, the old line in red over the new one', then?.value === 'function one() {\n  return 1;\n  return 2;\n}\n' && then.words === 'Two, not one' && JSON.stringify(then.lit) === '["-  return 1;","+  return 2;"]', then);
    await files.locator('.files-history i').nth(2).click();
    const since = await waitFor(timeline, value => value?.lit?.length === 1, 30, 100);
    check('…the last block: what\'s changed since the last commit', since?.lit?.[0] === '+one();' && since.readOnly && since.words === 'Since the last commit', since);
    await files.keyboard.press('Escape');
    const after = await waitFor(timeline, value => value?.lit?.length === 0, 30, 100);
    check('…Esc: as before, nothing on the disk touched', after?.lit?.length === 0 && after.value === fs.readFileSync(code, 'utf8') && after.value.endsWith('one();\n'), after);
    await files.keyboard.press('Escape'); // the keys back to the list
    // A big archive isn't "too big": there's no look at one of any size.
    fs.writeFileSync(path.join(docs, 'disc.iso'), ''); fs.truncateSync(path.join(docs, 'disc.iso'), 5 * 1024 ** 2);
    await waitFor(() => files.locator('.files-item', { hasText: 'disc.iso' }).count(), n => n === 1, 40, 100);
    await files.locator('.files-item', { hasText: 'disc.iso' }).first().click();
    const disc = await waitFor(() => files.locator('.files-preview-body').textContent(), text => /preview|big/.test(text || ''), 40, 100);
    fs.rmSync(path.join(docs, 'disc.iso'));
    check('a big archive: no preview for it, not "too big"', disc === 'No preview for this kind of file', disc);
    // The Trash: its headings are its own, and one chosen says how to see it (30 Dec 2026).
    const binned = path.join(xdg.XDG_DATA_HOME, 'Trash', 'files', 'gone.txt'), record = path.join(xdg.XDG_DATA_HOME, 'Trash', 'info', 'gone.txt.trashinfo');
    for (const file of [binned, record]) fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(binned, 'gone'); fs.writeFileSync(record, `[Trash Info]\nPath=${docs}/gone.txt\nDeletionDate=2026-12-01T10:00:00\n`);
    await files.locator('.files-place', { hasText: 'Trash' }).first().click();
    await files.locator('.files-item', { hasText: 'gone.txt' }).first().click();
    const columnNames = () => files.evaluate(() => [...document.querySelectorAll('.files-column')].filter(el => el.offsetWidth).map(el => el.querySelector('span').textContent).join());
    const inTrash = await waitFor(async () => ({ heads: await columnNames(), from: await files.locator('.files-item .files-col-type').first().textContent(), panel: await files.locator('.files-preview-body').textContent() }), now => /Restore/.test(now?.panel || ''), 40, 100);
    fs.rmSync(binned); fs.rmSync(record);
    await files.locator('.files-place', { hasText: 'Home' }).first().click();
    const homeHeads = await waitFor(columnNames, heads => heads === 'Name,Modified,Size,Type', 40, 100);
    check('the Trash: when it was deleted and where from; one chosen: restore it to see it; elsewhere the usual headings', inTrash?.heads === 'Name,Deleted,Size,From' && inTrash.from === docs && inTrash.panel === 'Restore it to see it here' && homeHeads === 'Name,Modified,Size,Type', { inTrash, homeHeads });
    await files.keyboard.press('Alt+p');
    const hidden = await waitFor(() => files.evaluate(() => !!document.querySelector('.files-preview')?.hidden), Boolean, 20, 100);
    check('Alt+P hides the panel', hidden, hidden);

    current = 'A drive';
    // Its clean-up: 80 MB in the Trash and 60 MB of pip's downloads; a big folder (its size alone: a file with holes).
    const junk = (file, megabytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(megabytes * 1024 * 1024, 7)); };
    const trashed = path.join(xdg.XDG_DATA_HOME, 'Trash', 'files', 'old.bin'), pip = path.join(xdg.XDG_CACHE_HOME, 'pip', 'http', 'a');
    junk(trashed, 80); junk(pip, 60); junk(path.join(xdg.XDG_CACHE_HOME, 'huggingface', 'model'), 60);
    fs.mkdirSync(path.join(xdg.XDG_DATA_HOME, 'Trash', 'info'), { recursive: true });
    fs.writeFileSync(path.join(xdg.XDG_DATA_HOME, 'Trash', 'info', 'old.bin.trashinfo'), `[Trash Info]\nPath=${home}/old.bin\nDeletionDate=2026-12-01T10:00:00\n`);
    fs.writeFileSync(path.join(home, 'Videos', 'film.mkv'), ''); fs.truncateSync(path.join(home, 'Videos', 'film.mkv'), 3 * 1024 ** 3);
    const videosBig = await waitFor(() => files.evaluate(where => window.atmosCore.files.indexFolderTotals(where), home), list => list?.some?.(item => item.name === 'Videos' && item.total > 1e9), 60, 100);
    const drive = files.locator('.files-drive .files-place').first();
    await drive.click();
    const cleanRows = () => files.evaluate(() => [...document.querySelectorAll('.files-clean-row')].map(row => `${row.querySelector('b').textContent}: ${row.querySelector('.files-clean-size').textContent}`));
    const offeredRows = (await waitFor(cleanRows, rows => rows?.some(row => /^Trash/.test(row)) && rows.some(row => /^Download/.test(row)), 60, 100)) || [];
    const title = await files.evaluate(() => ({ name: document.querySelector('.files-preview').getAttribute('aria-label').replace(/^Preview(: )?/, ''), folders: [...document.querySelectorAll('.files-clean-folder .files-clean-name')].map(el => el.textContent), close: !!document.querySelector('.files-preview-close') }));
    await files.screenshot({ path: path.join(out, '13-drive.png') });
    check('A drive opened with the panel closed: the panel with its clean-up, and the biggest folders', offeredRows.includes('Trash: 80 MB') && offeredRows.includes('Download caches: 60 MB') && title.name === 'Local Disk (C:)' && title.folders.includes('Videos') && !title.close, { offeredRows, title, videosBig });
    const middle = async name => { const box = await files.locator('.files-clean-row', { hasText: name }).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
    await files.mouse.move(...await middle('Trash')); await files.mouse.down(); await sleep(500); await files.mouse.up(); await sleep(900);
    check('…let go too soon: nothing cleared', fs.existsSync(trashed) && (await cleanRows()).includes('Trash: 80 MB'), await cleanRows());
    await files.mouse.down(); await sleep(700);
    await files.screenshot({ path: path.join(out, '14-held.png') });
    await waitFor(async () => !fs.existsSync(trashed), Boolean, 30, 100); await files.mouse.up();
    await sleep(500); await files.screenshot({ path: path.join(out, '15-draining.png') });
    const afterTrash = await waitFor(cleanRows, rows => rows && !rows.some(row => /^Trash/.test(row)), 40, 100);
    check('…held: the Trash emptied, its row gone, the rest there', !fs.existsSync(trashed) && fs.existsSync(pip) && !afterTrash.some(row => /^Trash/.test(row)) && afterTrash.includes('Download caches: 60 MB'), afterTrash);
    await files.locator('.files-clean-row', { hasText: 'Download' }).focus();
    await files.keyboard.down('Enter'); await waitFor(async () => !fs.existsSync(pip), Boolean, 30, 100); await files.keyboard.up('Enter');
    const afterAll = await waitFor(cleanRows, rows => rows && !rows.some(row => /^Download/.test(row)), 40, 100);
    await sleep(200); await files.screenshot({ path: path.join(out, '16-cleared.png') });
    check('…and by the keyboard; AI models left alone', !fs.existsSync(pip) && !afterAll.some(row => /^Download/.test(row)) && fs.existsSync(path.join(xdg.XDG_CACHE_HOME, 'huggingface', 'model')), afterAll);
    const headings = await files.evaluate(() => [...document.querySelectorAll('.files-sidebar .files-place-heading')].map(el => el.textContent));
    const switches = () => files.evaluate(() => Object.fromEntries([...document.querySelectorAll('.files-clean-switch')].map(el => [el.textContent, el.querySelector('input').checked])));
    const switchesThen = await switches();
    await files.locator('.files-clean-switch', { hasText: 'Show hidden files' }).locator('input').click();
    const hiddenOn = await waitFor(() => files.evaluate(() => window.atmosCore.files.prefs()), now => now?.hidden === true, 30, 100);
    const switchesOn = await switches();
    await files.locator('.files-clean-switches').scrollIntoViewIfNeeded();
    await files.screenshot({ path: path.join(out, '16b-switches.png') });
    await files.locator('.files-clean-switch', { hasText: 'Show hidden files' }).locator('input').click();
    const hiddenOff = await waitFor(() => files.evaluate(() => window.atmosCore.files.prefs()), now => now?.hidden === false, 30, 100);
    check('…hidden files and the index on the drive\'s page: switched there, and shown so', switchesThen['Show hidden files'] === false && switchesThen['Index my files'] === true && 'Index hidden folders' in switchesThen && hiddenOn.hidden && switchesOn['Show hidden files'] === true && hiddenOff.hidden === false, { switchesThen, switchesOn });
    const apps = await waitFor(() => files.evaluate(async () => ({ shown: [...document.querySelectorAll('.files-clean-app')].map(el => el.textContent), all: (await window.atmosCore.files.apps()).map(app => app.name) })), now => now?.shown.length > 0, 40, 100);
    check('…every installed app under them; the sidebar only Places and Drives', apps?.shown.length > 0 && apps.shown.join() === apps.all.join() && headings.join() === 'Places,Drives', { apps, headings });
    await files.locator('.files-clean-app').first().scrollIntoViewIfNeeded();
    await files.screenshot({ path: path.join(out, '17-apps.png') });
    await files.locator('.files-clean-app').first().click({ button: 'right' });
    const appRows = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-menu .ctx-item')].map(el => el.textContent.trim())), list => list?.length > 0, 40, 100);
    check('…an app\'s menu: Open, Show launcher file, Properties', ['Open', 'Show launcher file', 'Properties'].every(name => appRows?.includes(name)), appRows);
    await files.keyboard.press('Escape');
    // A folder's star: into Places and out again.
    const inPlaces = () => files.evaluate(() => [...document.querySelectorAll('.files-place')].some(el => el.textContent === 'Music'));
    const star = async label => { await files.locator('.files-item[title^="Music"]').first().click({ button: 'right' }); await files.locator(`.files-menu .ctx-button[aria-label="${label}"]`).waitFor({ timeout: 4000 }); await sleep(250); await files.screenshot({ path: path.join(out, `18-star-${label.split(' ')[0]}.png`) }); await files.locator(`.files-menu .ctx-button[aria-label="${label}"]`).click(); };
    await files.locator('.files-place', { hasText: 'Home' }).click();
    await star('Add to Places');
    const starred = await waitFor(inPlaces, Boolean, 40, 100);
    await star('Remove from Places');
    const unstarred = !await waitFor(inPlaces, on => on === false, 40, 100);
    check('A folder\'s star puts it in Places, and takes it out', starred && unstarred, { starred, unstarred });
    await drive.click();
    await files.locator('.files-clean-folder', { hasText: 'Videos' }).click();
    const left = await waitFor(() => files.evaluate(() => ({ here: document.querySelector('.files-crumbs').textContent, hidden: !!document.querySelector('.files-preview').hidden })), now => /Videos/.test(now?.here) && now.hidden, 30, 100);
    check('…a folder opened from it; the panel, closed before, closed again', /Videos/.test(left?.here) && left.hidden, left);
    await place('Documents').click();
    await waitFor(() => files.evaluate(() => document.querySelector('.files-crumbs').textContent), text => /Documents/.test(text || ''), 30, 100);
    current = 'Menus';
    // The item menu (10 Dec 2026): the everyday edits as icons across its top, Convert one row, no sort rows anywhere.
    await files.locator('.files-item').filter({ hasText: 'notes.txt' }).first().click({ button: 'right' });
    const itemMenu = await waitFor(() => files.evaluate(() => {
      const menu = document.querySelector('.files-menu');
      return menu ? { quick: [...menu.querySelectorAll('[data-context-menu-item="files-quick"] button')].map(b => b.getAttribute('aria-label')), rows: [...menu.querySelectorAll('.ctx-lbl2')].map(el => el.textContent) } : null;
    }), Boolean, 30, 100);
    await files.screenshot({ path: path.join(out, '11-item-menu.png') });
    check('the item menu: Cut, Copy, Duplicate, Rename, Move to Trash as icons on top, not rows', JSON.stringify(itemMenu?.quick) === JSON.stringify(['Cut', 'Copy', 'Duplicate', 'Rename', 'Move to Trash']) && !itemMenu.rows.includes('Cut'), itemMenu);
    await files.keyboard.press('Escape');
    {
      const list = await files.locator('.files-scroller').boundingBox();
      await files.mouse.click(list.x + 300, list.y + list.height - 12, { button: 'right' });
    }
    const more = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-menu .ctx-lbl2, .files-menu .ctx-lbl')].map(el => el.textContent)), list => list?.length, 30, 100);
    await files.screenshot({ path: path.join(out, '12-folder-menu.png') });
    check('the folder\'s menu: New file, no New tab or sort rows (the tab bar and column headers have them)', more.includes('New file') && !more.includes('New tab') && !more.includes('Sort by'), more);
    await files.locator('.files-menu .ctx-item').filter({ hasText: 'New file' }).first().click();
    const renaming = await waitFor(() => files.evaluate(() => document.querySelector('.files-rename')?.value ?? null), value => value != null, 40, 100);
    await files.keyboard.type('todo');
    await files.keyboard.press('Enter');
    const madeFile = await waitFor(async () => fs.existsSync(path.join(docs, 'todo.txt')), Boolean, 40, 100);
    check('New file: an empty file, its name typed over (the .txt kept)', renaming === 'New file.txt' && madeFile && fs.readFileSync(path.join(docs, 'todo.txt'), 'utf8') === '', { renaming, madeFile });

    current = 'Places';
    const placeNames = () => files.evaluate(() => [...document.querySelectorAll('.files-place-group:first-child .files-place span')].map(el => el.textContent));
    const startPlaces = await placeNames();
    const menuPick = async (name, label) => {
      await place(name).click({ button: 'right' });
      const item = files.locator('.files-menu [role="menuitem"], .files-menu button, .files-menu .ctx-item').filter({ hasText: label }).first();
      await item.click();
    };
    await menuPick('Videos', 'Remove from Places');
    const removed = await waitFor(placeNames, list => !list.includes('Videos'), 40, 100);
    const file = fs.readFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), 'utf8');
    check('Places: Home and Downloads, then yours, then the Trash, until they\'re dragged (files.cjs); Remove from Places, written to GTK\'s bookmarks', startPlaces[0] === 'Home' && startPlaces.at(-1) === 'Trash' && !startPlaces.includes('Music')
      && !removed.includes('Videos') && !file.includes('Videos') && file.includes('Pictures'), { startPlaces, removed, file });

    current = 'Closing with text not saved';
    await place('Documents').click();
    await waitFor(() => files.locator('.files-item').filter({ hasText: 'todo.txt' }).count(), Boolean, 40, 100);
    const typeIn = async text => {
      if (!await lookState()) { await pick('todo.txt'); if (await files.evaluate(() => !!document.querySelector('.files-preview')?.hidden)) await files.keyboard.press('Alt+p'); await waitFor(lookState, value => value?.value != null, 40, 100); }
      await files.locator('.files-preview textarea').click();
      await files.keyboard.type(text);
    };
    const closeWindow = () => app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find(one => /panel\.html/.test(one.webContents.getURL()) && one.webContents.getURL().includes('files')); win?.close(); return !!win; });
    const question = () => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null);
    await typeIn('unsaved');
    const asksToClose = await closeWindow();
    const closing = await waitFor(question, Boolean, 40, 100);
    await files.keyboard.press('Escape');
    await sleep(300);
    const stayed = !files.isClosed() && (await lookState())?.value === 'unsaved';
    check('The window closed with text not saved: it asks; Esc keeps the window and the text', asksToClose && /Save the changes/.test(closing || '') && stayed, { asksToClose, closing, stayed });
    await closeWindow();
    await waitFor(question, Boolean, 40, 100);
    await files.locator('.files-dialog button').filter({ hasText: /^Save$/ }).click().catch(() => {});
    const shut = await waitFor(async () => files.isClosed(), Boolean, 40, 100);
    check('…closed again and Save chosen: saved, and the window closes', shut && fs.readFileSync(path.join(docs, 'todo.txt'), 'utf8') === 'unsaved', { shut, text: fs.readFileSync(path.join(docs, 'todo.txt'), 'utf8') });

    // Opened again, and its own ✕: Don't save (23 Dec: the text given up still counted as not saved, and the window stayed).
    current = 'Closing without saving';
    await page.evaluate(async () => (await import('/system/files/files-panel.js')).showFiles());
    const again = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
    await again.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    await again.locator('.files-place', { hasText: 'Documents' }).first().click();
    // Its labels are never highlighted as a web page's text (25 Dec): a drag down the sidebar, Ctrl+A with nothing focused.
    const lit = () => again.evaluate(() => String(getSelection()).trim());
    const side = await again.locator('.files-sidebar').boundingBox();
    await again.mouse.move(side.x + 60, side.y + side.height * .6);
    await again.mouse.down();
    await again.mouse.move(side.x + 20, side.y + 4, { steps: 6 });
    const litByDrag = await lit();
    await again.mouse.up();
    await again.evaluate(() => { getSelection().removeAllRanges(); document.activeElement?.blur(); });
    await again.keyboard.press('Control+a');
    const litByKey = await lit();
    check('A drag down the sidebar, or Ctrl+A, highlights none of its labels', !litByDrag && !litByKey, { litByDrag, litByKey });
    await again.evaluate(() => getSelection().removeAllRanges());
    // The middle button (25 Dec): a folder's name opens a tab behind; anywhere else, a file's name too, it scrolls the list.
    const tabCount = () => again.locator('.files-tab').count();
    const listed = name => again.locator('.files-item').filter({ hasText: name }).first();
    const tabsBefore = await tabCount();
    await listed('many').locator('.files-name').click({ button: 'middle' });
    check('A middle click on a folder’s name opens it in a new tab', await waitFor(tabCount, count => count === tabsBefore + 1, 20, 100) === tabsBefore + 1);
    await again.locator('.files-tab').last().click();
    await listed('file-003').waitFor();
    const at = await listed('file-003').locator('.files-name').boundingBox();
    const scrolled = () => again.evaluate(() => Math.max(...[...document.querySelectorAll('.files-item')].map(item => { let up = item; while (up && !(up.scrollHeight > up.clientHeight + 200 && getComputedStyle(up).overflowY !== 'visible')) up = up.parentElement; return up ? up.scrollTop : 0; })));
    await again.mouse.move(at.x + 10, at.y + 5);
    await again.mouse.click(at.x + 10, at.y + 5, { button: 'middle' });
    await again.mouse.move(at.x + 10, at.y + 300, { steps: 6 });
    const went = await waitFor(scrolled, top => top > 200, 30, 100);
    check('…on a file’s, it scrolls toward the pointer', went > 200, { went, at });
    await again.mouse.click(at.x + 10, at.y + 300, { button: 'middle' }).catch(() => {});
    await again.locator('.files-tab').last().click({ button: 'middle' });
    await waitFor(tabCount, count => count === tabsBefore, 20, 100);
    await again.locator('.files-item').filter({ hasText: 'todo.txt' }).first().click();
    if (await again.evaluate(() => !!document.querySelector('.files-preview')?.hidden)) await again.keyboard.press('Alt+p');
    await again.locator('.files-preview textarea').click();
    await again.keyboard.type('never kept');
    await again.locator('.panel-titlebar-buttons button').last().click();
    await again.locator('.files-dialog button').filter({ hasText: 'Don’t save' }).click();
    const left2 = await waitFor(async () => again.isClosed(), Boolean, 40, 100);
    check('…its ✕ and Don’t save: the window closes, the file as it was', left2 && fs.readFileSync(path.join(docs, 'todo.txt'), 'utf8') === 'unsaved', { left: left2 });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, String(error.stack || error));
  } finally {
    const passed = Object.values(checks).filter(Boolean).length;
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ passed, total: Object.keys(checks).length, checks, details }, null, 2));
    console.log(JSON.stringify({ passed, total: Object.keys(checks).length, details }, null, 1));
    await app.close().catch(() => {});
    cleanUp();
    process.exit(passed === Object.keys(checks).length ? 0 : 1);
  }
})();
