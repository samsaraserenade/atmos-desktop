// Atmos Files' tags and its one view (docs/ATMOS_FILES.md, "Tags", "One view: Details"), in the Atmos
// session with the shell's windows, on a Wayland display (headless sway will do), against a stand-in
// Hyprland, in a home of its own with real pictures and videos of many shapes (made by ffmpeg):
//   - with the index on, Alt+T on a picture: the tag editor, a tag typed and Enter, written on the file
//     (user.xdg.tags) and the sidebar's Tags group showing it;
//   - tags given to many at once (files:set-tags), the index mirroring them; a tag in the sidebar opens
//     its search (#tag), every one tagged and nothing else; #a -#b in the search box;
//   - Properties says a file's tags;
//   - the one view (3 Dec): a folder of pictures, videos and a text file, every item a row with its
//     columns, the pictures' small thumbnails (128 px, a smaller picture never enlarged); ↓ the next row;
//   - a song opened: Atmos's player plays it and queues the folder's others (the bar, its waveform, the
//     queue, kept for the next start);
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

    current = 'one view';
    await place('Pictures').click();
    await files.locator('.files-item', { hasText: 'Trip' }).first().dblclick();
    await files.locator('.files-scroller').click({ position: { x: 5, y: 5 } }).catch(() => {});
    const loaded = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item img')].filter(img => img.complete && img.naturalWidth > 0).length), n => n >= 12, 150, 200);
    const layout = await files.evaluate(() => ({
      mode: document.querySelector('.files-view').dataset.mode,
      columns: !!document.querySelector('.files-columns') && getComputedStyle(document.querySelector('.files-columns')).display !== 'none',
      rows: [...document.querySelectorAll('.files-item')].map(el => ({ name: el.title, h: el.getBoundingClientRect().height, y: Math.round(el.getBoundingClientRect().top), size: el.querySelector('.files-col-size')?.textContent || '', nw: el.querySelector('img')?.naturalWidth || 0 })),
      gone: document.querySelectorAll('.files-section-label, .files-zoom, .files-details, .files-hero').length,
    }));
    await files.screenshot({ path: path.join(out, '03-one-view.png') });
    const names = layout.rows.map(row => row.name);
    check('one view: every item a row with its columns, nothing of sections left', layout.mode === 'list' && layout.columns && layout.gone === 0 && names.length === pictures.length + videos.length + 1 && names.includes('notes.txt') && layout.rows.every(row => row.h === 30), { mode: layout.mode, columns: layout.columns, gone: layout.gone, count: names.length });
    check('…the pictures\' small thumbnails (at most 128 px), loaded', loaded >= 12 && layout.rows.every(row => row.nw <= 128), layout.rows.map(row => row.nw));
    await files.locator('.files-item').first().click();
    await waitFor(() => files.locator('.files-item.selected').count(), n => n === 1, 20, 100);
    await files.keyboard.press('ArrowDown');
    await sleep(300);
    const focused = await files.evaluate(() => Math.round(document.querySelector('.files-item.focused')?.getBoundingClientRect().top));
    check('…↓ goes to the next row', focused === layout.rows[1].y, { focused, second: layout.rows[1].y });
    await place('Documents').click();
    const kept = await waitFor(() => files.evaluate(async () => ({ mode: document.querySelector('.files-view').dataset.mode, crumb: document.querySelector('.files-crumbs').textContent, prefs: await window.atmosCore.files.prefs(), names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent) })),
      value => /Documents/.test(value?.crumb || '') && value.names.includes('itinerary.txt'), 40, 100);
    check('…every folder the same list; no view or size saved', kept?.mode === 'list' && !('view' in kept.prefs) && !('zoom' in kept.prefs), kept && { mode: kept.mode, prefs: Object.keys(kept.prefs) });
    await files.keyboard.press('Control+l');
    await files.locator('.files-path-input').fill(path.join(home, 'Pictures', 'Trip'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.locator('.files-item').count(), n => n > 10, 60, 100);

    // Properties: its tags.
    await files.locator(`.files-item[title="${path.basename(all[3])}"]`).first().click();
    await files.keyboard.press('Alt+Enter');
    const props = await waitFor(() => files.locator('.files-dialog dl').textContent(), text => /Tags/.test(text || ''), 40, 100);
    await files.screenshot({ path: path.join(out, '04-properties.png') });
    check('Properties says its tags', /Tagsholiday, beach/.test(props), props);
    await files.keyboard.press('Escape');

    // F2 on a row.
    await files.locator('.files-item[title="notes.txt"]').first().click();
    await files.keyboard.press('F2');
    const chosen = await waitFor(() => files.evaluate(() => document.querySelector('.files-rename')?.selectionEnd), value => value === 5, 40, 100);
    await files.keyboard.type('ideas');
    await files.keyboard.press('Enter');
    const renamed = await waitFor(async () => fs.existsSync(path.join(home, 'Pictures', 'Trip', 'ideas.txt')), Boolean, 40, 100);
    details.rename = { chosen, rename: await files.evaluate(() => !!document.querySelector('.files-rename')) };
    check('F2 renames in place, the name before its extension chosen first', chosen === 5 && renamed, details.rename);

    current = 'sizes';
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
    current = 'Player';
    await files.keyboard.press('Control+l');
    await files.locator('.files-path-input').fill(path.join(home, 'Music', 'Radiohead', 'Kid A'));
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent)), list => list?.includes('a.mp3'), 40, 100);
    // A song opened: Atmos's own player (no app handed it), the folder's other songs queued after it.
    await files.locator('.files-item[title="a.mp3"]').first().dblclick();
    const playerBar = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-player:not([hidden])');
      return box && { title: box.querySelector('.files-player-title').textContent, artist: box.querySelector('.files-player-artist').textContent, time: box.querySelector('.files-player-time').textContent, length: box.querySelector('.files-player-length').textContent, pause: box.querySelector('.files-player-toggle').title };
    }), value => value?.title === 'Kid A' && value.time !== '0:00' && value.pause === 'Pause', 80, 150);
    await files.screenshot({ path: path.join(out, '10-playing.png') });
    check('a song opened: Atmos\'s player plays it (the bar: its title, artist and album from the tags, its time going, Pause)', playerBar?.title === 'Kid A' && /Radiohead/.test(playerBar.artist) && playerBar.length === '0:02' && playerBar.pause === 'Pause', playerBar);
    // Its waveform (Music's): 500 points of the song's loudness, drawn as bars across the bar.
    const wave = await waitFor(() => files.evaluate(async where => {
      const points = await window.atmosCore.files.playerWaveform(where).catch(() => null);
      const canvas = document.querySelector('.files-player-wave');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let inked = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 200) inked++;
      return { points: points?.length ?? 0, loud: points ? Math.max(...points) : 0, inked, width: canvas.width };
    }, path.join(home, 'Music', 'Radiohead', 'Kid A', 'a.mp3')), value => value?.points === 500 && value.inked > 200, 60, 150);
    check('…its waveform: 500 points of its loudness, drawn as bars on the player bar', wave?.points === 500 && wave.loud > 0 && wave.inked > 200, wave);
    // The song ends, the next plays; Next and the queue.
    const second = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-title')?.textContent), text => text === 'Everything In Its Right Place', 60, 150);
    // The folder is the queue: the song playing marked in its list; Next plays the one after it there.
    const marked = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item.playing .files-name')].map(el => el.textContent)), list => list?.[0] === 'b.mp3', 40, 100);
    await files.locator('.files-player [data-player="previous"]').click();
    const jumped = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-title')?.textContent), text => text === 'Kid A', 40, 100);
    const markedAfter = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item.playing .files-name')].map(el => el.textContent)), list => list?.[0] === 'a.mp3', 40, 100);
    await files.locator('.files-player [data-player="toggle"]').click();
    const paused = await waitFor(() => files.evaluate(() => document.querySelector('.files-player-toggle')?.title), text => text === 'Play', 40, 100);
    check('…the next song after it ends, marked in the folder\'s list (the folder is the queue); Previous; Pause', second === 'Everything In Its Right Place' && marked?.[0] === 'b.mp3' && jumped === 'Kid A' && markedAfter?.[0] === 'a.mp3' && paused === 'Play' && !(await files.locator('.files-album').count()), { second, marked, jumped, markedAfter, paused });
    // Kept for the next start: the queue, its order and the song, a moment after each change.
    const keptQueue = await waitFor(async () => { try { return JSON.parse(fs.readFileSync(path.join(home, '.config', 'atmos', 'player-queue.json'), 'utf8')); } catch { return null; } }, value => value?.paths?.length === 2, 60, 150);
    check('…the queue kept for the next start (player-queue.json: its songs, order and place)', keptQueue?.paths?.length === 2 && Array.isArray(keptQueue.order) && Number.isInteger(keptQueue.at), keptQueue);
    // The cover: the song's folder, the song chosen there (from elsewhere).
    await files.keyboard.press('Alt+Home');
    await waitFor(() => files.evaluate(() => document.querySelector('.files-crumbs [aria-current="page"]')?.textContent), text => text === 'Home', 40, 100);
    await files.locator('.files-player-cover').click();
    const shownAt = await waitFor(() => files.evaluate(() => ({ here: document.querySelector('.files-crumbs [aria-current="page"]')?.textContent, chosen: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent) })), value => value?.here === 'Kid A' && value.chosen[0] === 'a.mp3', 40, 100);
    check('…its cover goes to its folder, the song chosen there', shownAt?.here === 'Kid A' && shownAt.chosen[0] === 'a.mp3', shownAt);

    // Shuffle and Repeat: in the player's right-click menu (no buttons for them on the row).
    await files.locator('.files-player-title').click({ button: 'right' });
    const menuLabels = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.ctx-menu-surface')].map(el => el.textContent).join('|')), text => /Shuffle/.test(text || ''), 30, 100);
    await files.keyboard.press('Escape');
    check('the player: no Shuffle/Repeat/Queue buttons; Shuffle, Repeat and Stop in its right-click menu', /Shuffle/.test(menuLabels) && /Repeat this song/.test(menuLabels) && /Stop/.test(menuLabels) && !(await files.locator('.files-player [data-player="shuffle"]').count()), menuLabels);

    current = 'Text';
    const docs = path.join(home, 'Documents');
    const notes = path.join(docs, 'notes.md');
    fs.writeFileSync(notes, '# Notes\r\nfirst line\r\n');
    fs.writeFileSync(path.join(docs, 'blob.dat'), Buffer.from([1, 0, 2, 0, 3]));
    await files.keyboard.press('Control+l');
    await files.locator('.files-path-input').fill(docs);
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].some(el => /notes\.md/.test(el.textContent))), Boolean, 40, 100);
    const pick = async name => { await files.locator('.files-item').filter({ hasText: name }).first().click(); };
    const lookState = () => files.evaluate(() => {
      const look = document.querySelector('.files-text');
      return look ? { value: look.querySelector('textarea').value, state: look.querySelector('.files-text-state').textContent, focused: document.activeElement?.classList.contains('files-text-area') } : null;
    });
    await pick('notes.md');
    await files.keyboard.press(' ');
    const shown = await waitFor(lookState, value => value?.value != null, 40, 100);
    check('Space on a text file: its content in the window, the cursor in it', shown?.value === '# Notes\nfirst line\n' && shown.focused, shown);
    await files.keyboard.press('Control+End');
    await files.keyboard.type('added');
    const edited = await lookState();
    if (process.env.ATMOS_E2E_SHOTS === '1') await files.screenshot({ path: path.join(out, 'text-look.png') });
    check('…typing changes it ("Edited")', edited?.state === 'Edited', edited);
    await files.keyboard.press('Control+s');
    const onDisk = await waitFor(async () => fs.readFileSync(notes, 'utf8'), text => text.endsWith('added'), 40, 100);
    const savedState = await lookState();
    check('…Ctrl+S saves it in place, its CRLF line endings kept', onDisk === '# Notes\r\nfirst line\r\nadded' && savedState?.state === 'Saved', { onDisk, savedState });
    await files.keyboard.type('!');
    await files.keyboard.press('Escape');
    const asked = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 30, 100);
    await files.locator('.files-dialog button').filter({ hasText: 'Don’t save' }).click();
    const gone = await waitFor(lookState, value => value === null, 30, 100);
    check('…Esc with changes asks; Don’t save closes, the file as it was', /Save the changes/.test(asked || '') && gone === null && fs.readFileSync(notes, 'utf8').endsWith('added'), { asked, gone });
    await pick('notes.md');
    await files.keyboard.press(' ');
    await waitFor(lookState, value => value?.value != null, 40, 100);
    fs.writeFileSync(notes, 'someone else wrote this');
    await files.keyboard.type('mine');
    await files.keyboard.press('Control+s');
    const conflict = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 30, 100);
    await files.locator('.files-dialog button').filter({ hasText: 'Read it again' }).click();
    const reread = await waitFor(lookState, value => value?.value === 'someone else wrote this', 30, 100);
    check('…changed on the disk meanwhile: asked before saving over it; Read it again shows what\'s there', /changed on the disk/.test(conflict || '') && reread?.value === 'someone else wrote this' && fs.readFileSync(notes, 'utf8') === 'someone else wrote this', { conflict, reread });
    await files.keyboard.press('Escape');
    await waitFor(lookState, value => value === null, 30, 100);
    await pick('blob.dat');
    await files.keyboard.press(' ');
    const blob = await waitFor(() => files.evaluate(() => ({ look: !!document.querySelector('.files-text'), dialog: document.querySelector('.files-dialog h2')?.textContent || null })), value => value?.dialog, 30, 100);
    check('Space on a file that isn\'t text: its properties, as before (no text look)', blob?.dialog === 'blob.dat' && !blob.look, blob);
    await files.keyboard.press('Escape');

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
