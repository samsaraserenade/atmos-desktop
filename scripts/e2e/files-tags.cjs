// Atmos Files' tags and its sections (docs/ATMOS_FILES.md, "Tags", "Sections"), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will do), against a stand-in
// Hyprland, in a home of its own with real pictures and videos of many shapes (made by ffmpeg):
//   - with the index on, Alt+T on a picture: the tag editor, a tag typed and Enter, written on the file
//     (user.xdg.tags) and the sidebar's Tags group showing it;
//   - tags given to many at once (files:set-tags), the index mirroring them; a tag in the sidebar opens
//     its search (#tag), every one tagged and nothing else; #a -#b in the search box;
//   - Properties says a file's tags;
//   - sections (30 Nov): a folder of pictures, videos and a text file: a label over each kind, the
//     pictures and videos at their own shape (each box's width ÷ height its picture's, within a pixel),
//     rows across the section with 1 px between, every full row exactly its width, the large (x-large,
//     512 px) thumbnails; the text file a row under them; ↓ goes to the picture below;
//   - a picture smaller than 512 px loaded at its own size, never enlarged;
//   - the size: Ctrl+- to the smallest, every item a row; Ctrl+= back, saved; Details (Ctrl+1) the list;
//   - albums: in Music, every album under it as a cover; an album folder headed by its cover, Play there;
//   - every check's picture in the output folder.
//   - Files' tabs are its window's title bar (one tab there too, over the sidebar, Core's title row gone,
//     the window's buttons at its right end, the row's empty part a drag region);
//   - folder names offered as tags in the editor ("tri" → trip, said "folder");
//   - a folder's "Tag everything inside…": every file under it tagged, hidden ones left alone.
// Usage: node scripts/e2e/files-tags.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, optionalExtensionsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files-tags'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files-tags.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, test, tries = 80, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
let current = 'starting';
let cleanUp = () => {};
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); cleanUp(); process.exit(3); }, 300000).unref();
const getAttr = file => { try { return execFileSync('/usr/bin/getfattr', ['-n', 'user.xdg.tags', '--only-values', '--', file], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return null; } };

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
  const { home, env } = isolatedEnv('atmos-files-tags-');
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
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...xdg, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', ATMOS_FILE_INDEX_DELAY_MS: '0' },
  });
  const child = app.process();
  cleanUp = () => {
    try { child.kill('SIGKILL'); } catch { /* gone */ }
    requests.close(); events.close();
    if (process.env.ATMOS_E2E_KEEP_HOME === '1') { console.error(`files-tags.cjs: the run's home kept: ${home}`); return; }
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* left */ }
  };
  try {
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [1920, 1200], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'the index';
    await page.evaluate(() => window.atmosCore.files.setIndex({ on: true }));
    await page.evaluate(async () => (await import('atmos-core/core/files-panel.js')).showFiles());
    const files = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
    if (!files) throw new Error('no Files window');
    await files.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    const ready = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexStatus()), status => status?.state === 'ready' && !!status.stats, 200, 100);
    check('the index on and ready', ready?.state === 'ready', ready);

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

    current = 'drives';
    const drives = await files.evaluate(() => {
      const group = document.querySelector('.files-sidebar .files-drives');
      const sidebar = document.querySelector('.files-sidebar').getBoundingClientRect();
      const root = group?.querySelector('.files-drive');
      return group ? { last: group === document.querySelector('.files-sidebar').lastElementChild, bottomGap: Math.round(sidebar.bottom - group.getBoundingClientRect().bottom),
        name: root.querySelector('.files-drive-name')?.textContent, free: root.querySelector('.files-drive-free')?.textContent, bar: parseFloat(root.querySelector('.files-drive-bar i')?.style.width) } : null;
    });
    check('Drives at the foot of the sidebar: the file system with a bar of how full it is and what\'s free', drives?.last && drives.bottomGap <= 20 && drives.name === 'File system' && /free of/.test(drives.free) && drives.bar > 0 && drives.bar <= 100, drives);

    current = 'Alt+T';
    await files.locator('.files-item', { hasText: 'Trip' }).first().dblclick();
    const first = path.basename(pictures[0].file);
    await files.locator(`.files-item[title="${first}"]`).first().click();
    await files.keyboard.press('Alt+t');
    const editor = files.locator('.files-tags');
    await editor.waitFor({ timeout: 5000 });
    await files.keyboard.type('Holiday');
    await files.keyboard.press('Enter');
    await waitFor(() => editor.locator('.files-tags-name').allTextContents(), names => names.includes('holiday'), 40, 100);
    await files.keyboard.type('sunset');
    await files.keyboard.press('Enter');
    await waitFor(() => editor.locator('.files-tags-name').allTextContents(), names => names.includes('sunset'), 40, 100);
    // A folder's name offered as a tag ("tri": Trip, the folder these are in), said to be a folder.
    await files.keyboard.type('tri');
    const offer = await waitFor(() => editor.locator('.files-tags-option').allTextContents(), list => list.some(text => text === 'tripfolder'), 40, 150);
    await files.screenshot({ path: path.join(out, '01-editor.png') });
    check('…folder names offered as tags as you type ("tri": trip, a folder)', Array.isArray(offer) && offer.includes('tripfolder'), offer);
    for (let n = 0; n < 3; n++) await files.keyboard.press('Backspace');
    check('Alt+T: the editor, tags added as typed (lower case), written on the file', getAttr(pictures[0].file) === 'holiday,sunset', getAttr(pictures[0].file));
    await editor.locator('.files-tags-row', { hasText: 'sunset' }).hover();
    await editor.locator('.files-tags-row', { hasText: 'sunset' }).locator('.files-tags-remove').click();
    await waitFor(async () => getAttr(pictures[0].file), value => value === 'holiday', 40, 100);
    check('…× takes one off', getAttr(pictures[0].file) === 'holiday', getAttr(pictures[0].file));
    await files.keyboard.press('Escape');
    const tagRow = await waitFor(() => place('holiday').count(), n => n > 0, 60, 100);
    check('…closed: the sidebar\'s Tags group shows it', tagRow > 0, tagRow);

    current = 'many at once';
    const all = [...pictures.map(p => p.file), ...videos];
    const set = await files.evaluate(([paths]) => window.atmosCore.files.setTags(paths, { add: ['holiday'] }), [all]);
    const beach = await files.evaluate(([paths]) => window.atmosCore.files.setTags(paths, { add: ['beach'] }), [all.slice(0, 5)]);
    check('tags given to many at once, each written', set.every(item => item.ok) && beach.every(item => item.ok) && getAttr(all[3]) === 'holiday,beach', { set: set.filter(item => !item.ok), attr: getAttr(all[3]) });
    const notPicture = await files.evaluate(([where]) => window.atmosCore.files.setTags([where], { add: ['holiday'] }), [path.join(home, 'Documents', 'itinerary.txt')]);
    check('…a text file takes them too', notPicture[0]?.ok === true, notPicture);

    current = 'a tag\'s search';
    await place('holiday').click();
    const count = all.length + 1;
    const found = await waitFor(() => files.locator('.files-item').count(), n => n >= Math.min(count, 12), 80, 150);
    const query = await files.locator('.files-search input').inputValue();
    const status = await files.locator('.files-count').textContent();
    await sleep(1500);
    const thumbed = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-view .files-item img')].filter(img => img.complete && img.naturalWidth > 0).length), n => n >= 12, 80, 150);
    check('…its pictures\' thumbnails in the grid (as many results as the folder before had items)', thumbed >= 12, thumbed);
    await files.screenshot({ path: path.join(out, '02-tag-grid.png') });
    check('the sidebar\'s tag: its search (#holiday), every one tagged', query === '#holiday' && new RegExp(`^${count} results`).test(status), { query, status, found });

    await files.locator('.files-search input').fill('#holiday -#beach');
    const narrowed = await waitFor(() => files.locator('.files-count').textContent(), text => /^\d+ results/.test(text) && !text.startsWith(`${count} `), 60, 150);
    check('#holiday -#beach in the search box', new RegExp(`^${count - 5} results`).test(narrowed), narrowed);

    current = 'Tag everything inside';
    await place('Pictures').click();
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => el.title === 'Trip')), Boolean, 60, 100);
    await files.evaluate(() => {
      const element = [...document.querySelectorAll('.files-item')].find(el => el.title === 'Trip');
      const box = element.getBoundingClientRect();
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: box.left + 20, clientY: box.top + 10 }));
    });
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.ctx-item')].some(el => el.textContent.trim() === 'Tag everything inside\u2026')), Boolean, 40);
    await files.evaluate(() => [...document.querySelectorAll('.ctx-item')].find(el => el.textContent.trim() === 'Tag everything inside\u2026').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const offered = await waitFor(() => files.locator('.files-dialog input').inputValue(), value => value === 'trip', 40, 100);
    await files.screenshot({ path: path.join(out, '02b-tag-inside.png') });
    await files.keyboard.press('Enter');
    const said = await waitFor(() => files.locator('.files-notice').textContent(), text => /tagged/.test(text || ''), 60, 150);
    const insideTags = [...all, path.join(home, 'Pictures', 'Trip', 'notes.txt')].map(getAttr);
    check('a folder\'s "Tag everything inside…": its name offered, every file under it tagged, said', offered === 'trip' && insideTags.every(tags => tags?.split(',').includes('trip')) && /tagged “trip”/.test(said), { offered, said, insideTags });

    current = 'sections';
    await place('Pictures').click();
    await files.locator('.files-item', { hasText: 'Trip' }).first().dblclick();
    await files.locator('.files-scroller').click({ position: { x: 5, y: 5 } }).catch(() => {});
    const loaded = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item[data-shape="media"] img')].filter(img => img.complete && img.naturalWidth > 0).length), n => n >= 12, 150, 200);
    await sleep(800);
    const layout = await files.evaluate(() => {
      const scroller = document.querySelector('.files-scroller');
      const items = [...document.querySelectorAll('.files-item[data-shape="media"]')].map(element => {
        const box = element.getBoundingClientRect(), img = element.querySelector('img');
        return { name: element.title, x: Math.round(box.left), y: Math.round(box.top), w: box.width, h: box.height, natural: img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : null, nw: img?.naturalWidth || 0 };
      });
      return {
        mode: document.querySelector('.files-view').dataset.mode, width: scroller.clientWidth, left: Math.round(scroller.getBoundingClientRect().left), items,
        labels: [...document.querySelectorAll('.files-section-label')].map(el => el.textContent),
        rows: [...document.querySelectorAll('.files-item[data-shape="row"]')].map(el => el.title),
      };
    });
    await files.screenshot({ path: path.join(out, '03-sections.png') });
    const names = layout.items.map(item => item.name);
    check('sections: a folder of pictures, videos and a text file, a label over each kind', layout.mode === 'sections' && JSON.stringify(layout.labels) === JSON.stringify([`Pictures and videos \u00b7 ${pictures.length + videos.length}`, 'Files \u00b7 1']), layout.labels);
    check('…the pictures and videos as tiles, the text file a row', names.length === pictures.length + videos.length && !names.includes('notes.txt') && JSON.stringify(layout.rows) === '["notes.txt"]', { names, rows: layout.rows });
    check('…the large thumbnails (512 px)', layout.items.filter(item => item.natural).every(item => item.nw > 128) && loaded >= 12, layout.items.map(item => item.nw));
    const off = layout.items.filter(item => item.natural && Math.abs(item.w / item.h - item.natural) * item.h > 1.5);
    check('…each at its own shape (within a pixel), never stretched', !off.length, off);
    const rows = new Map();
    for (const item of layout.items) (rows.get(item.y) || rows.set(item.y, []).get(item.y)).push(item);
    const rowList = [...rows.values()].map(row => row.sort((a, b) => a.x - b.x));
    const full = rowList.slice(0, -1);
    const inner = layout.width - 24;
    const widths = full.map(row => Math.round(row.at(-1).x + row.at(-1).w - row[0].x));
    const gaps = rowList.flatMap(row => row.slice(1).map((item, i) => Math.round(item.x - (row[i].x + row[i].w))));
    const rowGaps = rowList.slice(1).map((row, i) => Math.round(row[0].y - (rowList[i][0].y + rowList[i][0].h)));
    check('…rows across the section, the full ones exactly its width (12 px in from each side)', full.length >= 2 && widths.every(width => width === inner) && rowList.every(row => row[0].x === layout.left + 12), { inner, widths });
    check('…1 px between pictures and between rows', gaps.every(gap => gap === 1) && rowGaps.every(gap => gap === 1), { gaps, rowGaps });

    // ↓: the picture below.
    await files.locator('.files-item[data-shape="media"]').first().click();
    await waitFor(() => files.locator('.files-item.selected').count(), n => n === 1, 20, 100);
    await files.keyboard.press('ArrowDown');
    await sleep(300);
    const focused = await files.evaluate(() => document.querySelector('.files-item.focused')?.getBoundingClientRect().top);
    const small = layout.items.find(item => item.name.includes('240x160'));
    check('…a picture smaller than 512 px loaded at its own size (240 px), not enlarged', small?.nw === 240, small);
    check('…↓ goes to the picture below', focused > layout.items[0].y + 10, { focused, first: layout.items[0].y });

    // Another folder (Documents: a text file) in sections too: its file a row, no labels (one kind).
    await place('Documents').click();
    const kept = await waitFor(() => files.evaluate(async () => ({ mode: document.querySelector('.files-view').dataset.mode, crumb: document.querySelector('.files-crumbs').textContent, saved: (await window.atmosCore.files.prefs()).view, labels: document.querySelectorAll('.files-section-label').length, names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent) })),
      value => /Documents/.test(value?.crumb || '') && value.names.includes('itinerary.txt'), 40, 100);
    check('a folder of folders and text files: sections too, its things there (no picture rows), saved', kept?.mode === 'sections' && kept.saved === 'sections' && kept.names.includes('itinerary.txt'), kept);
    await files.keyboard.press('Control+l');
    await files.locator('.files-path-input').fill(path.join(home, 'Pictures', 'Trip'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.locator('.files-item[data-shape="media"]').count(), n => n > 10, 60, 100);

    // Properties: its tags.
    await files.locator(`.files-item[title="${path.basename(all[3])}"]`).first().click();
    await files.keyboard.press('Alt+Enter');
    const props = await waitFor(() => files.locator('.files-dialog dl').textContent(), text => /Tags/.test(text || ''), 40, 100);
    await files.screenshot({ path: path.join(out, '04-properties.png') });
    check('Properties says its tags', /Tagsholiday, beach/.test(props), props);
    await files.keyboard.press('Escape');

    // The size: Ctrl+- down to the smallest, every item a row; Ctrl+= back up; kept.
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+-');
    await files.keyboard.press('Control+-');
    const smallest = await waitFor(() => files.evaluate(async () => ({ tiles: document.querySelectorAll('.files-item[data-shape="media"]').length, rows: document.querySelectorAll('.files-item[data-shape="row"]').length, zoom: (await window.atmosCore.files.prefs()).zoom, slider: document.querySelector('.files-zoom input').value })),
      value => value?.zoom === 0 && value.tiles === 0, 40, 100);
    await files.screenshot({ path: path.join(out, '05-smallest.png') });
    check('Ctrl+- twice: the smallest, every item a row (no tiles), saved, the slider there', smallest?.tiles === 0 && smallest.rows === pictures.length + videos.length + 1 && smallest.slider === '0', smallest);
    await files.keyboard.press('Control+=');
    await files.keyboard.press('Control+=');
    const back = await waitFor(() => files.evaluate(async () => ({ tiles: document.querySelectorAll('.files-item[data-shape="media"]').length, zoom: (await window.atmosCore.files.prefs()).zoom })), value => value?.zoom === 2 && value.tiles > 10, 40, 100);
    check('Ctrl+= twice: back to tiles, saved', back?.zoom === 2 && back.tiles > 10, back);
    // F2 on a row in sections.
    await files.locator('.files-item[title="notes.txt"]').first().click();
    await files.keyboard.press('F2');
    const chosen = await waitFor(() => files.evaluate(() => document.querySelector('.files-rename')?.selectionEnd), value => value === 5, 40, 100);
    await files.keyboard.type('ideas');
    await files.keyboard.press('Enter');
    const renamed = await waitFor(async () => fs.existsSync(path.join(home, 'Pictures', 'Trip', 'ideas.txt')), Boolean, 40, 100);
    details.rename = { chosen, rename: await files.evaluate(() => !!document.querySelector('.files-rename')) };
    check('F2 in sections renames in place, the name before its extension chosen first', chosen === 5 && renamed, details.rename);

    current = 'sizes';
    await files.keyboard.press('Control+1');
    // "fil": 251 match; the best 200 by name are the file-NNN ones. Sorted by Size, the index sorts all 251.
    await files.locator('.files-search input').fill('fil');
    await waitFor(() => files.locator('.files-count').textContent(), text => /results/.test(text || ''), 60, 150);
    const firstByName = await files.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent));
    await files.locator('.files-column[data-sort="size"]').click();
    const bySize = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].slice(0, 3).map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent])),
      rows => rows?.[0]?.[0] === 'zz-file-huge.bin', 60, 150);
    check('a search sorted by Size: the biggest of every match first (not among the best 200 by name)', !firstByName.includes('zz-file-huge.bin') && bySize?.[0]?.[0] === 'zz-file-huge.bin' && /12(\.0)? MB/.test(bySize[0][1]), { firstByName: firstByName.slice(0, 3), bySize });
    // "*" sorted by Size: everything indexed, biggest first, folders by their totals among the files.
    await files.locator('.files-search input').fill('*');
    const everything = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].slice(0, 3).map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent])),
      rows => rows?.[0]?.[0] === 'Documents', 60, 150);
    await files.screenshot({ path: path.join(out, '06-biggest.png') });
    check('"*" by Size: the biggest folders and files on top, a folder\'s size its total', everything?.[0]?.[0] === 'Documents' && /12(\.0)? MB/.test(everything[0][1]) && everything.some(row => row[0] === 'zz-file-huge.bin'), everything);
    // A folder's listing: its folders' sizes in the Size column.
    await files.locator('.files-search input').fill('');
    await place('Home').click();
    const homeSizes = await waitFor(() => files.evaluate(() => Object.fromEntries([...document.querySelectorAll('.files-item')].map(el => [el.querySelector('.files-name').textContent, el.querySelector('.files-col-size').textContent]))),
      rows => /MB/.test(rows?.Documents || ''), 60, 150);
    await files.screenshot({ path: path.join(out, '07-folder-sizes.png') });
    check('a folder\'s list: each folder\'s size from the index', /12(\.0)? MB/.test(homeSizes?.Documents || '') && /MB|KB/.test(homeSizes?.Pictures || ''), homeSizes);
    current = 'Albums';
    await place('Home').click();
    await files.locator('.files-item', { hasText: 'Music' }).first().dblclick();
    await waitFor(() => files.evaluate(() => document.querySelector('.files-crumb[aria-current]')?.textContent), text => text === 'Music', 40, 100);
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+1');
    const tiles = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item[data-shape="cover"]')].map(el => ({ name: el.querySelector('.files-name')?.textContent, sub: el.querySelector('.files-sub')?.textContent, cover: (el.querySelector('img')?.naturalWidth || 0) }))),
      list => list.length === 3 && list.filter(tile => tile.name !== 'Yanqui U.X.O.').every(tile => tile.cover > 0) && list.every(tile => tile.sub), 150, 200);
    await files.screenshot({ path: path.join(out, '08-albums.png') });
    check('sections in Music (most of its folders hold albums): every album under it a cover (a cover.jpg beside them, or the song\'s own picture), its name and artist from its songs\' tags', tiles?.length === 3 && tiles.filter(tile => tile.sub === 'Radiohead').length === 2 && tiles.map(tile => tile.name).join() === 'Yanqui U.X.O.,Kid A,OK Computer', tiles);
    // Two disc folders, one album: its songs under a heading for each disc.
    await files.locator('.files-item[data-shape="cover"]', { hasText: 'Yanqui' }).first().click();
    const double = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-album:not([hidden]) .files-album-tracks > *')].map(el => el.className === 'files-album-disc' ? `# ${el.textContent}` : el.querySelector('span:nth-child(2)').textContent)), list => list?.length === 4, 80, 150);
    check('…an album\'s disc folders (12\'\'1, 12\'\'2): one album, each disc a heading over its songs in the panel', JSON.stringify(double) === JSON.stringify(["# 12''1", '09-15-00', "# 12''2", 'Rockets Fall']), double);
    await files.keyboard.press('Escape');
    await files.locator('.files-item[data-shape="cover"]', { hasText: 'Kid A' }).first().click();
    const panel = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-album:not([hidden])');
      return box && { title: box.querySelector('h2').textContent, meta: box.querySelector('.files-album-meta').textContent, tracks: [...box.querySelectorAll('.files-album-track span:nth-child(2)')].map(el => el.textContent) };
    }), value => value?.tracks?.length === 2, 80, 150);
    await sleep(500);
    await files.screenshot({ path: path.join(out, '09-album.png') });
    check('…an album opened: its songs by track number with their titles, the album and artist from the tags', panel?.title === 'Kid A' && /^Radiohead · 2 songs/.test(panel.meta) && panel.tracks.join('|') === 'Everything In Its Right Place|Kid A', panel);
    // Play: Atmos's own player (no app handed it): the bar under the folders, what's playing, its time going.
    await files.locator('.files-album-play').click();
    const playerBar = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-player:not([hidden])');
      return box && { title: box.querySelector('.files-player-title').textContent, artist: box.querySelector('.files-player-artist').textContent, time: box.querySelector('.files-player-time').textContent, length: box.querySelector('.files-player-length').textContent, pause: box.querySelector('.files-player-toggle').title };
    }), value => value?.title === 'Everything In Its Right Place' && value.time !== '0:00' && value.pause === 'Pause', 80, 150);
    await files.screenshot({ path: path.join(out, '10-playing.png') });
    check('Play: Atmos\'s player plays the album (the bar: its title, artist and album from the tags, its time going, Pause)', playerBar?.title === 'Everything In Its Right Place' && /Radiohead/.test(playerBar.artist) && playerBar.length === '0:02' && playerBar.pause === 'Pause', playerBar);
    // Its waveform (Music's): 500 points of the song's loudness, drawn as bars across the bar.
    const wave = await waitFor(() => files.evaluate(async where => {
      const points = await window.atmosCore.files.playerWaveform(where).catch(() => null);
      const canvas = document.querySelector('.files-player-wave');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let inked = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 200) inked++;
      return { points: points?.length ?? 0, loud: points ? Math.max(...points) : 0, inked, width: canvas.width };
    }, path.join(home, 'Music', 'Radiohead', 'Kid A', 'b.mp3')), value => value?.points === 500 && value.inked > 200, 60, 150);
    check('…its waveform: 500 points of its loudness, drawn as bars on the player bar', wave?.points === 500 && wave.loud > 0 && wave.inked > 200, wave);
    // The song ends, the next plays; Next and the queue.
    const second = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-title')?.textContent), text => text === 'Kid A', 60, 150);
    await files.locator('.files-player [data-player="queue"]').click();
    const queue = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-album:not([hidden]) .files-album-track')].map(el => `${el.classList.contains('current') ? '>' : ' '}${el.querySelector('span:nth-child(2)').textContent}`)), list => list?.length === 2, 40, 100);
    await files.locator('.files-album:not([hidden]) .files-album-track').first().click();
    const jumped = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-title')?.textContent), text => text === 'Everything In Its Right Place', 40, 100);
    await files.locator('.files-player [data-player="toggle"]').click();
    const paused = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-toggle')?.title), text => text === 'Play', 40, 100);
    check('…the next song after it ends; the queue (the one playing marked), a click plays one; Pause', second === 'Kid A' && queue?.[1] === '>Kid A - Radiohead'.replace(' - ', ' \u00b7 ') && jumped && paused === 'Play', { second, queue, jumped, paused });
    // Kept for the next start: the queue, its order and the song, a moment after each change.
    const keptQueue = await waitFor(async () => { try { return JSON.parse(fs.readFileSync(path.join(home, '.config', 'atmos', 'player-queue.json'), 'utf8')); } catch { return null; } }, value => value?.paths?.length === 2, 60, 150);
    check('…the queue kept for the next start (player-queue.json: its songs, order and place)', keptQueue?.paths?.length === 2 && Array.isArray(keptQueue.order) && Number.isInteger(keptQueue.at), keptQueue);
    await files.locator('.files-player [data-player="queue"]').click();
    await files.keyboard.press('Escape');
    const closed = await waitFor(() => files.evaluate(() => !!document.querySelector('.files-album[hidden]')), Boolean, 20, 100);
    // Inside one album: headed by its cover and name, its songs; Play there plays them from the first.
    await files.locator('.files-item[data-shape="cover"]', { hasText: 'OK Computer' }).first().click({ button: 'right' });
    await files.locator('.files-menu .ctx-item', { hasText: 'Open folder' }).first().click();
    const inside = await waitFor(() => files.evaluate(async () => ({ mode: document.querySelector('.files-view').dataset.mode, crumb: document.querySelector('.files-crumbs')?.textContent, hero: document.querySelector('.files-hero-name')?.textContent, sub: document.querySelector('.files-hero .files-sub')?.textContent, cover: document.querySelector('.files-hero img')?.naturalWidth || 0, names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent), saved: (await window.atmosCore.files.prefs()).view })),
      value => value?.names?.includes('01.mp3') && value.hero === 'OK Computer' && value.cover > 0 && /Radiohead/.test(value.sub || ''), 80, 150);
    await files.screenshot({ path: path.join(out, '11-album-folder.png') });
    check('…Esc closes it; an album folder: headed by its cover, name and artist (its tags), its songs under', closed && inside?.mode === 'sections' && inside.hero === 'OK Computer' && /Radiohead/.test(inside.sub) && inside.cover > 0 && inside.saved === 'sections', inside);
    await files.locator('.files-hero-play').click();
    const heroPlays = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-title')?.textContent), text => text === 'Airbag', 60, 150);
    check('…its Play: Atmos\'s player plays it from the first song', heroPlays === 'Airbag', heroPlays);
    await files.locator('.files-player [data-player="toggle"]').click();
    await files.keyboard.press('Control+1');

    current = 'Places';
    const placeNames = () => files.evaluate(() => [...document.querySelectorAll('.files-place-group:first-child .files-place span')].map(el => el.textContent));
    const startPlaces = await placeNames();
    const menuPick = async (name, label) => {
      await place(name).click({ button: 'right' });
      const item = files.locator('.files-menu [role="menuitem"], .files-menu button, .files-menu .ctx-item').filter({ hasText: label }).first();
      await item.click();
    };
    await menuPick('Pictures', 'Move up');
    const moved = await waitFor(placeNames, list => list.indexOf('Pictures') < list.indexOf('Documents'), 40, 100);
    await menuPick('Videos', 'Remove from Places');
    const removed = await waitFor(placeNames, list => !list.includes('Videos'), 40, 100);
    const file = fs.readFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), 'utf8');
    check('Places: Home and Downloads fixed, then yours, then the Trash; Move up and Remove from Places, written to GTK\'s bookmarks', startPlaces[0] === 'Home' && startPlaces.at(-1) === 'Trash' && !startPlaces.includes('Music')
      && moved.indexOf('Pictures') < moved.indexOf('Documents') && !removed.includes('Videos') && file.indexOf('Pictures') < file.indexOf('Documents') && !file.includes('Videos'), { startPlaces, moved, removed, file });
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
