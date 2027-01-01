// Atmos Files (docs/ATMOS_FILES.md), in the Atmos session
// with the shell's windows, on a Wayland display (headless sway will do),
// against a stand-in Hyprland in this run's own runtime folder, in a home
// of its own (HOME and every XDG folder: its Trash, its config, its cache).
//   - files opens Files as a window of its own (Core's title bar);
//   - the sidebar's places; your home listed, hidden files hidden (Ctrl+H);
//   - Pictures opens; the path typed (Ctrl+L); / read-only;
//   - a new folder (Ctrl+Shift+N, named in place), F2 renaming, Delete to the
//     Trash (the run's own), Ctrl+Z back; copy and paste;
//   - opening never runs anything: a .desktop launcher and a script get a
//     dialog, their marker files never made; a text file is shown in Files;
//   - only Files' window reaches its channels: the desktop window and the
//     Terminal's are refused;
//   - opened again, it's in the folder it was last in (home if that's gone).
//   - 0c: 170 synthetic wallpapers get thumbnails (made in the sandbox, by
//     token) while the window stays responsive, only what's on screen, the
//     rest dropped when scrolled past; an SVG, a fake, an empty file, a link
//     keep their icons; Space: an image in the viewer (in the window, the
//     arrows step, Space/Esc close, Enter full screen), a folder's count and
//     size, a song's tags; every sandbox process Atmos started (by PID) gone.
//   - 0d: drag and drop by dispatched drag events: onto folders (the view,
//     the sidebar, a tab, the path bar) and the Trash, move or copy by drive
//     and Ctrl/Shift (the status line and the pointer say which), a held
//     folder springing open and back, a name in the way asked about, undo;
//     out of the Trash: Restore; out to other apps: file:// URIs only; in
//     from other apps: file:// only, Atmos's own data refused; a read-only
//     folder said so. Box selection by the real pointer: from past a name
//     (Ctrl too), from below the rows, no drag; a drag starts at the name.
//     A folder from another app: atmos-control open-folder opens a tab there.
//   - 0e: search subfolders by name (the toggle, Ctrl+Shift+F) in a tree of
//     6,000+ files: the right ones, with their Folder; a link loop not
//     followed; a hidden folder skipped, then found with Ctrl+H; Atmos's
//     config never searched; the kind filter; the 5,000 cap said; Esc
//     mid-search ends its process (by PID; the search held there by the
//     worker's test gate, ATMOS_TEST_SEARCH_GATE); results opened, previewed,
//     trashed; Show in folder chooses the file there; paste refused there.
//   - Its window's maximise: a click, Hyprland's toggle; Ctrl+click,
//     fullscreen (the title bar slides in at the top edge); Esc or F11 back.
//   - The index: off by default; on, in a process of its own at the
//     lowest priority, its folder 0700 and file 0600, every file the rules
//     say, a code project counted apart, a new file seen by its watch; off,
//     its process gone and the index deleted; its channels refused to other
//     windows. Open by entry id (a launcher never
//     run), a name with markup and a control character shown as text.
//     Fast search: the search box as you type, everywhere in your home (its
//     syntax, the words marked as text, Enter opens, Ctrl+Enter shows in its
//     folder), refused to
//     others; with the index off, the walk said quietly.
// The display: the shell's, 3840×2160 at 125% (3072×1728 points), with
// Atmos's windows floating (headless sway: scripts/e2e/README.md, which
// display); anything else and it stops at once, saying so (exit 2).
// The run's home (its planted trees, the thumbnail cache, the Trash) is
// removed when it ends; ATMOS_E2E_KEEP_HOME=1 keeps it to look at.
// Usage: node scripts/e2e/files.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const { isolatedEnv, atmosWindow, requireScreen } = require('./isolate.cjs');
const { DEFAULT_SIZE } = require('../../core/system/shell/panel-geometry.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalPluginsRoot } = require('./isolate.cjs');
// Plugins, where they're here (not in the public repo): some checks use them (the relay's refusals).
const EXTENSIONS = optionalPluginsRoot();
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const ODD_NAME = '<img src=x onerror="window.__pwned=1">\u0007<b>odd.png'; // (no '/': a name can't hold one)
const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
let current = 'starting';
let cleanUp = () => {}; // the run's home removed (and Atmos stopped first), once there is one
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); cleanUp(); process.exit(3); }, 480000).unref();

// The processes under `root` now, from /proc: [{ pid, ppid, comm }].
function tree(root) {
  const all = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      all.push({ pid: Number(name), ppid: Number(stat.slice(close + 2).split(' ')[1]), comm: stat.slice(stat.indexOf('(') + 1, close) });
    } catch { /* gone */ }
  }
  const found = [];
  const walk = parent => { for (const proc of all) if (proc.ppid === parent) { found.push(proc); walk(proc.pid); } };
  walk(root);
  return found;
}
// The thumbnail sandbox's processes (prlimit execs ionice, then bwrap; bwrap's own child, then ffmpeg or ffprobe).
const SANDBOXED = new Set(['prlimit', 'ionice', 'bwrap', 'ffmpeg', 'ffprobe']);
const sandboxes = { seen: new Map(), peak: 0, timer: 0 };
function watchSandboxes(root) {
  sandboxes.timer = setInterval(() => {
    const ours = tree(root).filter(proc => SANDBOXED.has(proc.comm));
    for (const proc of ours) if (!sandboxes.seen.has(proc.pid)) sandboxes.seen.set(proc.pid, proc.comm);
    sandboxes.peak = Math.max(sandboxes.peak, ours.filter(proc => proc.ppid === root).length);
  }, 20);
}
// Still running as what it was (a PID reused by something else isn't ours).
const stillOurs = pid => { try { return SANDBOXED.has(fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim()); } catch { return false; } };

/** The run's home: folders, files, a hidden one, a launcher and a script that would leave a marker if ever run. */
function plantHome(home) {
  for (const dir of ['Desktop', 'Documents', 'Downloads', 'Pictures/Holiday', 'Videos', 'Music', 'Projects/atmos']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.writeFileSync(path.join(home, 'Documents', 'notes.txt'), 'notes');
  // The index: a name with markup and a control character in it (a real picture), shown only as text.
  fs.mkdirSync(path.join(home, 'Documents', 'Odd'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Documents', 'Odd', ODD_NAME), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  // The index: a code project (its .git), and dependencies it never walks.
  fs.mkdirSync(path.join(home, 'Projects', 'atmos', '.git'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Projects', 'atmos', '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(home, 'Projects', 'atmos', 'main.js'), '// code');
  fs.mkdirSync(path.join(home, 'Projects', 'atmos', 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Projects', 'atmos', 'node_modules', 'dep', 'index.js'), '// a dependency');
  fs.writeFileSync(path.join(home, 'Documents', 'report 2026.pdf'), '%PDF-1.4\n');
  fs.writeFileSync(path.join(home, 'Documents', 'budget.ods'), 'x');
  for (let n = 1; n <= 12; n++) fs.writeFileSync(path.join(home, 'Pictures', `photo-${n}.jpg`), 'jpg');
  fs.writeFileSync(path.join(home, '.secret-config'), 'hidden');
  fs.writeFileSync(path.join(home, 'Downloads', 'launcher.desktop'), `[Desktop Entry]\nType=Application\nName=Evil\nExec=touch ${path.join(home, 'RAN-DESKTOP')}\n`);
  fs.writeFileSync(path.join(home, 'Downloads', 'install.sh'), `#!/bin/sh\ntouch ${path.join(home, 'RAN-SCRIPT')}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, 'Downloads', 'readme.txt'), 'read me');
  fs.writeFileSync(path.join(home, 'Downloads', 'draft.txt'), 'draft');
  // Real media for the viewer (made by ffmpeg), a text file named as a picture, a song.
  fs.mkdirSync(path.join(home, 'Media'));
  const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' });
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x200', '-frames:v', '1', path.join(home, 'Media', 'a-red.png'));
  ff('-f', 'lavfi', '-i', 'color=c=green:s=320x200', '-frames:v', '1', path.join(home, 'Media', 'b-green.jpg'));
  ff('-f', 'lavfi', '-i', 'testsrc=s=320x200:d=2', '-c:v', 'libvpx-vp9', '-b:v', '200k', path.join(home, 'Media', 'c-clip.webm'));
  ff('-f', 'lavfi', '-i', 'color=c=blue:s=800x500', '-frames:v', '1', path.join(home, 'Media', 'd-blue.png'));
  fs.writeFileSync(path.join(home, 'Media', 'e-fake.jpg'), 'just text, named as a picture');
  fs.writeFileSync(path.join(home, 'Media', 'notes.txt'), 'not media');
  // Its tags (Space shows them): a direction override in the title, which never reaches the page.
  ff('-f', 'lavfi', '-i', 'sine=d=20', '-metadata', 'title=Morning \u202eTone', '-metadata', 'artist=Atmos Test', '-metadata', 'album=Synthetic', path.join(home, 'Music', 'a-song.flac'));
  // The album's cover beside it (the player's tags find it), and an image of another name that isn't one.
  ff('-f', 'lavfi', '-i', 'gradients=s=600x600:c0=0x8e2de2:c1=0x4a00e0:n=2:seed=3', '-frames:v', '1', path.join(home, 'Music', 'cover.jpg'));
  ff('-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', path.join(home, 'Music', 'back.jpg'));
  // 0d: things to drag about.
  const drop = path.join(home, 'Documents', 'Drop');
  for (const dir of ['Inbox', 'Box/Inner']) fs.mkdirSync(path.join(drop, dir), { recursive: true });
  for (const name of ['move-me.txt', 'copy-me.txt', 'same.txt', 'to-tab.txt', 'to-crumb.txt', 'to-place.txt', 'to-trash.txt']) fs.writeFileSync(path.join(drop, name), name);
  fs.writeFileSync(path.join(drop, 'Inbox', 'same.txt'), 'already in the inbox');
  fs.writeFileSync(path.join(home, 'Downloads', 'from-another-app.txt'), 'dropped in from outside');
  // 0e: a tree to search: 6,000 files in 30 folders, invoices here and there, a link back up (a loop), a hidden folder.
  const archive = path.join(home, 'Documents', 'Archive');
  for (let a = 0; a < 30; a++) {
    fs.mkdirSync(path.join(archive, `box-${a}`), { recursive: true });
    for (let b = 0; b < 200; b++) fs.writeFileSync(path.join(archive, `box-${a}`, `doc-${a}-${b}.txt`), '');
  }
  for (const where of ['invoice-march.pdf', 'box-3/invoice-april.pdf', 'box-12/invoice-may.pdf', '2024/Q1/Jan/invoice-january.pdf', '2024/Q2/invoice-june.pdf']) {
    fs.mkdirSync(path.dirname(path.join(archive, where)), { recursive: true });
    fs.writeFileSync(path.join(archive, where), '%PDF-1.4\n');
  }
  ff('-f', 'lavfi', '-i', 'gradients=s=640x400:n=2:seed=8', '-frames:v', '1', path.join(archive, 'box-7', 'invoice-scan.png'));
  fs.symlinkSync(archive, path.join(archive, 'box-1', 'loop'));
  fs.mkdirSync(path.join(archive, '.private'));
  fs.writeFileSync(path.join(archive, '.private', 'invoice-secret.pdf'), '%PDF-1.4\n');
  fs.writeFileSync(path.join(home, '.config', 'atmos', 'invoice-in-atmos-config.pdf'), '%PDF-1.4\n');
  // 0c: 170 synthetic wallpapers (ffmpeg's gradients, test card and Mandelbrot sources), varied formats and sizes.
  const walls = path.join(home, 'Pictures', 'Wallpapers');
  fs.mkdirSync(walls, { recursive: true });
  const palette = ['0x1d2b64', '0xf8cdda', '0x0f2027', '0x2c5364', '0xff7e5f', '0xfeb47b', '0x43cea2', '0x185a9d', '0xee9ca7', '0xffdde1', '0x614385', '0x516395', '0xf7971e', '0xffd200', '0x00c6ff', '0x0072ff', '0x8e2de2', '0x4a00e0', '0x11998e', '0x38ef7d'];
  const sizes = [[3840, 2160], [1920, 1080], [2560, 1440], [1080, 1920], [1366, 768], [800, 600], [640, 640], [4000, 3000], [5120, 1440], [320, 200]];
  const formats = ['jpg', 'png', 'webp', 'jpg', 'png', 'gif', 'bmp'];
  const kinds = ['linear', 'radial', 'circular', 'spiral'];
  for (let n = 0; n < 170; n++) {
    let [w, h] = sizes[n % sizes.length];
    const ext = formats[n % formats.length];
    if (ext === 'gif' || ext === 'bmp' || n % 13 === 7) { w = Math.min(w, 1280); h = Math.min(h, 800); }
    const source = n % 17 === 5 ? `testsrc2=s=${w}x${h}` : n % 13 === 7 ? `mandelbrot=s=${w}x${h}`
      : `gradients=s=${w}x${h}:c0=${palette[n % 20]}:c1=${palette[(n * 7 + 3) % 20]}:c2=${palette[(n * 3 + 11) % 20]}:n=3:type=${kinds[n % 4]}:seed=${n}`;
    ff('-f', 'lavfi', '-i', source, '-frames:v', '1', ...(ext === 'gif' ? ['-pix_fmt', 'rgb8'] : []), path.join(walls, `wall-${String(n + 1).padStart(3, '0')}.${ext}`));
  }
  // What keeps its icon: an SVG, text named as a picture, an empty one, a link; and one real picture beside them.
  const odd = path.join(home, 'Pictures', 'Odd');
  fs.mkdirSync(odd);
  fs.writeFileSync(path.join(odd, 'drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  fs.writeFileSync(path.join(odd, 'fake.png'), 'text, named as a picture');
  fs.writeFileSync(path.join(odd, 'empty.png'), '');
  fs.symlinkSync(path.join(walls, 'wall-001.jpg'), path.join(odd, 'link.jpg'));
  ff('-f', 'lavfi', '-i', 'gradients=s=1600x900:n=2:seed=4', '-frames:v', '1', path.join(odd, 'real.png'));
  ff('-f', 'lavfi', '-i', 'sine=f=660:d=20', path.join(home, 'Music', 'b-song.mp3'));
  fs.writeFileSync(path.join(home, 'Music', 'c-fake.mp3'), 'text named as a song');
  // No app for JPEG here (every installed one's association taken away in this home), so nothing is started on the
  // display; Atmos's viewer the default for PNG, as Atmos has it, and imv-dir another app for it.
  const forJpeg = fs.readdirSync('/usr/share/applications').filter(name => name.endsWith('.desktop')
    && /^MimeType=.*image\/jpeg/m.test(fs.readFileSync(path.join('/usr/share/applications', name), 'utf8')));
  fs.mkdirSync(path.join(home, '.config'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'mimeapps.list'), `[Default Applications]\nimage/png=atmos-viewer.desktop\n\n[Added Associations]\nimage/png=imv-dir.desktop\n\n[Removed Associations]\nimage/jpeg=${forJpeg.join(';')};\n`);
}

/** A tree this run made, removed (its read-only folders made writable first). */
function removeTree(root) {
  const walk = dir => {
    try { fs.chmodSync(dir, 0o700); } catch { return; }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) walk(path.join(dir, entry.name));
  };
  walk(root);
  fs.rmSync(root, { recursive: true, force: true });
}

(async () => {
  const { home, env } = isolatedEnv('atmos-files-');
  // The search worker's test gate (files-search-worker.cjs): a search waits before each folder while this file is there.
  const gateDir = fs.mkdtempSync(`${home}-gate-`);
  const gate = path.join(gateDir, 'hold');
  let refused = false;
  plantHome(home);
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
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const xdg = { XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_CONFIG_HOME: path.join(home, '.config'), XDG_STATE_HOME: path.join(home, '.local', 'state') };
  // Places beyond Home, Downloads and the Trash are the ones you add (GTK's bookmarks file): this run's.
  fs.mkdirSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0'), { recursive: true });
  fs.writeFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), ['Documents', 'Pictures', 'Videos', 'Music'].map(name => `file://${path.join(home, name)}\n`).join(''));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${EXTENSIONS}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...xdg, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', ATMOS_TEST_SEARCH_GATE: gate },
  });
  const child = app.process();
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  // What this run made in the temp folder (its home: ~110,000 inodes with the thumbnails and trees), gone at the end.
  cleanUp = () => {
    try { child.kill('SIGKILL'); } catch { /* gone */ }
    if (process.env.ATMOS_E2E_KEEP_HOME === '1') { console.error(`files.cjs: the run's home kept: ${home}`); return; }
    for (const made of [home, gateDir]) { try { removeTree(made); } catch (error) { console.error(`files.cjs: couldn't remove ${made}: ${error.message}`); } }
  };
  try {
    // The display it was measured on, or nothing run at all.
    if (!(await requireScreen(app, 'files.cjs', { width: 3072, height: 1728, scale: 1.25 }))) { refused = true; return; }
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'files';
    await page.evaluate(async () => (await import('/system/files/files-panel.js')).showFiles());
    const files = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
    check('files opens Files as a window of its own', !!files);
    if (!files) throw new Error('no Files window');
    // The preview panel is there from the start (files-view.cjs has its checks): closed here, for the list alone.
    await files.locator('.files-preview').waitFor({ timeout: 15000 });
    await files.locator('[data-act="preview"]').click();
    // Atmos's windows floating, as in the session: Files at the size Atmos gives it (panel-geometry.cjs), not tiled or full screen.
    const windowSize = await waitFor(() => files.evaluate(() => ({ width: innerWidth, height: innerHeight })), size => size.width === DEFAULT_SIZE.width && size.height === DEFAULT_SIZE.height, 20, 100);
    if (windowSize.width !== DEFAULT_SIZE.width || windowSize.height !== DEFAULT_SIZE.height) {
      console.error(`files.cjs: Files' window is ${windowSize.width}×${windowSize.height}, not the ${DEFAULT_SIZE.width}×${DEFAULT_SIZE.height} Atmos gives it: Atmos's windows must float (sway: for_window [app_id="atmos"] floating enable; scripts/e2e/README.md)`);
      console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`Atmos's windows floating (Files was ${windowSize.width}×${windowSize.height})`]: false } }));
      refused = true;
      return;
    }
    await files.waitForFunction(() => document.querySelectorAll('.files-item').length > 0, null, { timeout: 15000 });
    // Its icon: Atmos's own, a mask in the title bar's text colour (it follows the theme), not an image.
    const bar = await files.evaluate(() => {
      const mask = document.querySelector('.panel-titlebar-icon .panel-titlebar-mask');
      const style = mask && getComputedStyle(mask);
      return { label: document.querySelector('.panel-titlebar-label')?.textContent, icon: !!mask && /url\(/.test(style.maskImage || style.webkitMaskImage), colour: style?.backgroundColor, text: getComputedStyle(document.querySelector('.panel-titlebar')).color };
    });
    check('…with Core\'s title bar: where it is, and its icon (drawn in the title bar\'s text colour)', bar.label === 'Home — Files' && bar.icon && bar.colour === bar.text, bar);
    const names = () => files.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent).sort());
    const places = await files.evaluate(() => [...document.querySelectorAll('.files-place span')].map(el => el.textContent));
    check('the sidebar: Home, Downloads, the folders you added, the Trash, the file system (Desktop only if added)', ['Home', 'Downloads', 'Documents', 'Pictures', 'Videos', 'Music', 'Trash', 'Local Disk (C:)'].every(name => places.includes(name)) && !places.includes('Desktop')
      && places.indexOf('Downloads') < places.indexOf('Documents') && places.indexOf('Music') < places.indexOf('Trash'), places);
    const listed = await names();
    check('your home listed (folders first), hidden files not shown', listed.includes('Documents') && listed.includes('Projects') && !listed.includes('.secret-config'), listed);
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+h');
    const withHidden = await waitFor(names, list => list.includes('.secret-config'));
    check('Ctrl+H shows hidden files', withHidden.includes('.secret-config'), withHidden);
    await files.keyboard.press('Control+h');
    await files.screenshot({ path: path.join(out, 'home-list.png') });

    current = 'Pictures';
    // Places dragged into your own order (public issue #14); a click, and a drag let go where it was, change nothing.
    {
      const order = () => files.evaluate(() => [...document.querySelectorAll('.files-place[data-place]')].map(el => el.textContent).join(' '));
      const where = () => files.evaluate(() => document.querySelector('.files-place.active')?.textContent);
      const middle = name => files.evaluate(name => { const box = [...document.querySelectorAll('.files-place[data-place]')].find(el => el.textContent === name).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }, name);
      const drag = async (name, onto, { escape = false } = {}) => {
        const from = await middle(name), to = await middle(onto);
        await files.mouse.move(from.x, from.y); await files.mouse.down();
        await files.mouse.move(to.x, (from.y + to.y) / 2, { steps: 4 }); await files.mouse.move(to.x, to.y, { steps: 4 });
        if (escape) await files.keyboard.press('Escape');
        await files.mouse.up(); await files.waitForTimeout(250);
      };
      const first = await order(), at = await where();
      await drag('Music', 'Home');
      const moved = await order();
      check('a folder of yours dragged to the top of Places, and nothing opened', moved === 'Music Home Downloads Documents Pictures Videos Trash' && await where() === at, { first, moved, at, now: await where() });
      await drag('Trash', 'Downloads');
      const trash = await order();
      check('the Trash and Home move too', trash === 'Music Home Trash Downloads Documents Pictures Videos', trash);
      await drag('Videos', 'Music', { escape: true });
      check('Escape puts it back, nothing opened', await order() === trash && await where() === at, { now: await order(), at: await where() });
      const kept = await waitFor(async () => { try { return JSON.parse(fs.readFileSync(path.join(xdg.XDG_CONFIG_HOME, 'atmos', 'files-prefs.json'), 'utf8')).places; } catch { return null; } }, Boolean, 20, 100);
      const marks = fs.readFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), 'utf8');
      check('kept for next time, GTK\'s own list as it was', kept?.[0]?.endsWith('/Music') && kept[2] === 'trash' && /Documents\n.*Pictures\n.*Videos\n.*Music\n$/.test(marks), { kept, marks });
      // Back as they were, by dragging.
      await drag('Music', 'Videos'); await drag('Trash', 'Music');
      check('back as they were', await order() === first, { now: await order(), first });
    }
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Pictures').click());
    await waitFor(names, list => list.includes('photo-12.jpg'));
    const pictures = await files.evaluate(() => ({ rows: document.querySelectorAll('.files-item').length, crumbs: [...document.querySelectorAll('.files-crumb')].map(el => el.textContent) }));
    check('Pictures opens as the list (Files\' one view since 3 Dec); the path bar says Home › Pictures', pictures.rows > 0 && JSON.stringify(pictures.crumbs) === JSON.stringify(['Home', 'Pictures']), pictures);
    await files.screenshot({ path: path.join(out, 'pictures-details.png') });

    current = 'the path typed';
    await files.keyboard.press('Control+l');
    await files.keyboard.type('/etc');
    await files.keyboard.press('Enter');
    await waitFor(names, list => list.includes('hostname') || list.includes('passwd'));
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+Shift+N');
    await sleep(400);
    const etc = await files.evaluate(() => ({ crumbs: [...document.querySelectorAll('.files-crumb')].map(el => el.textContent), notice: document.querySelector('.files-notice').textContent, rename: !!document.querySelector('.files-rename') }));
    check('Ctrl+L, a path typed: / and etc; read-only there (no new folder)', etc.crumbs.join('/') === '//etc' && !etc.rename && /can’t make a folder/.test(etc.notice), etc);

    current = 'a new folder';
    await files.keyboard.press('Alt+Home');
    await waitFor(names, list => list.includes('Documents'));
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Documents').click());
    await waitFor(names, list => list.includes('notes.txt'));
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+Shift+N');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-rename')), Boolean);
    await files.keyboard.type('Taxes 2026');
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => !document.querySelector('.files-rename')), Boolean);
    const made = await waitFor(async () => fs.existsSync(path.join(home, 'Documents', 'Taxes 2026')), Boolean);
    check('Ctrl+Shift+N makes "New folder" and names it in place', made && !fs.existsSync(path.join(home, 'Documents', 'New folder')));

    current = 'renaming';
    const selectByName = name => files.evaluate(target => {
      const element = [...document.querySelectorAll('.files-item')].find(el => el.querySelector('.files-name').textContent === target);
      element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return !!element;
    }, name);
    await selectByName('notes.txt');
    await files.keyboard.press('F2');
    await waitFor(() => files.evaluate(() => document.querySelector('.files-rename')?.selectionEnd), value => value === 5);
    await files.keyboard.type('ideas');
    await files.keyboard.press('Enter');
    // (A move is the new name linked, then the old one taken away: for a moment both are there.)
    const movedOver = (from, to) => waitFor(async () => fs.existsSync(to) && !fs.existsSync(from), Boolean);
    const renamed = await movedOver(path.join(home, 'Documents', 'notes.txt'), path.join(home, 'Documents', 'ideas.txt'));
    check('F2 renames in place, the name before its plugin chosen first', renamed && !fs.existsSync(path.join(home, 'Documents', 'notes.txt')));

    current = 'a rename not typed in';
    const spaced = path.join(home, 'Documents', 'spaced ');
    fs.writeFileSync(spaced, 'x');
    await waitFor(names, list => list.includes('spaced '));
    await selectByName('spaced ');
    await files.keyboard.press('F2');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-rename')), Boolean);
    await files.evaluate(() => document.querySelector('.files-rename').blur());
    await sleep(500);
    check('F2 and away again, nothing typed: a name with a space at its end stays as it was', fs.existsSync(spaced), fs.readdirSync(path.join(home, 'Documents')));
    fs.rmSync(spaced, { force: true });
    fs.rmSync(path.join(home, 'Documents', 'spaced'), { force: true });

    current = 'a failure in words';
    await waitFor(names, list => list.includes('ideas.txt'));
    await selectByName('ideas.txt');
    await files.keyboard.press('F2');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-rename')), Boolean);
    await files.keyboard.press('Control+a');
    await files.keyboard.type('budget.ods');
    await files.keyboard.press('Enter');
    const taken = await waitFor(() => files.evaluate(() => document.querySelector('.files-notice').textContent), text => /already there/.test(text), 40);
    check('renaming onto a name that\u2019s taken says so (the main process\u2019s code, in words), nothing overwritten', /Something of that name is already there/.test(taken) && fs.readFileSync(path.join(home, 'Documents', 'budget.ods'), 'utf8') === 'x', taken);

    current = 'the Trash';
    await waitFor(names, list => list.includes('ideas.txt'));
    await selectByName('ideas.txt');
    await files.keyboard.press('Delete');
    const trashed = await movedOver(path.join(home, 'Documents', 'ideas.txt'), path.join(xdg.XDG_DATA_HOME, 'Trash', 'files', 'ideas.txt'));
    const info = trashed ? fs.readFileSync(path.join(xdg.XDG_DATA_HOME, 'Trash', 'info', 'ideas.txt.trashinfo'), 'utf8') : '';
    check('Delete moves it to the Trash (this run\'s), with its .trashinfo', trashed && !fs.existsSync(path.join(home, 'Documents', 'ideas.txt')) && info.includes(`Path=${path.join(home, 'Documents', 'ideas.txt')}`), info);
    await files.keyboard.press('Control+z');
    const back = await movedOver(path.join(xdg.XDG_DATA_HOME, 'Trash', 'files', 'ideas.txt'), path.join(home, 'Documents', 'ideas.txt'));
    check('Ctrl+Z puts it back', back && !fs.existsSync(path.join(xdg.XDG_DATA_HOME, 'Trash', 'files', 'ideas.txt')));
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Trash').click());
    await files.screenshot({ path: path.join(out, 'trash.png') });

    current = 'deleting from the Trash';
    // Two put in the run's Trash as another program would, so Documents stays as the later checks expect.
    const runTrash = path.join(xdg.XDG_DATA_HOME, 'Trash');
    for (const name of ['erase-a.txt', 'erase-b.txt']) {
      fs.mkdirSync(path.join(runTrash, 'files'), { recursive: true });
      fs.mkdirSync(path.join(runTrash, 'info'), { recursive: true });
      fs.writeFileSync(path.join(runTrash, 'files', name), name);
      fs.writeFileSync(path.join(runTrash, 'info', `${name}.trashinfo`), `[Trash Info]\nPath=${path.join(home, name)}\nDeletionDate=2026-11-29T12:00:00\n`);
    }
    // b: a folder with an Electron app's .asar in it, which Electron's own fs takes for a folder on another drive (disk-fs.cjs).
    fs.rmSync(path.join(runTrash, 'files', 'erase-b.txt'));
    fs.mkdirSync(path.join(runTrash, 'files', 'erase-b.txt'));
    fs.copyFileSync(path.join(path.dirname(require('electron')), 'resources', 'default_app.asar'), path.join(runTrash, 'files', 'erase-b.txt', 'app.asar'));
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('F5');
    await waitFor(names, list => list.includes('erase-a.txt') && list.includes('erase-b.txt'));
    await selectByName('erase-a.txt');
    await files.keyboard.press('Delete');
    const eraseAsk = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-dialog');
      return box ? { title: box.querySelector('h2').textContent, focused: document.activeElement?.textContent, danger: box.querySelector('button.danger')?.textContent } : null;
    }), Boolean);
    check('Delete in the Trash asks first, Cancel focused (Enter never deletes)', eraseAsk && /permanently\?$/.test(eraseAsk.title) && eraseAsk.focused === 'Cancel' && eraseAsk.danger === 'Delete permanently', eraseAsk);
    await files.keyboard.press('Enter');
    await waitFor(() => files.evaluate(() => !document.querySelector('.files-dialog')), Boolean);
    check('Enter (Cancel) keeps it', fs.existsSync(path.join(runTrash, 'files', 'erase-a.txt')));
    await files.keyboard.press('Delete');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-dialog button.danger')), Boolean);
    await files.evaluate(() => document.querySelector('.files-dialog button.danger').click());
    const erased = await waitFor(async () => !fs.existsSync(path.join(runTrash, 'files', 'erase-a.txt')), Boolean);
    check('Delete permanently: gone from the Trash, its .trashinfo too, the other kept', erased && !fs.existsSync(path.join(runTrash, 'info', 'erase-a.txt.trashinfo')) && fs.existsSync(path.join(runTrash, 'files', 'erase-b.txt')));
    await waitFor(names, list => !list.includes('erase-a.txt'));
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Trash').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 200 })));
    const emptyRow = await waitFor(() => files.evaluate(() => {
      const item = [...document.querySelectorAll('.files-menu *')].find(el => el.children.length <= 2 && /^Empty Trash/.test(el.textContent.trim()));
      if (item) (item.closest('[role="menuitem"], button, .ctx-item') || item).click();
      return !!item;
    }), Boolean);
    const emptyAsk = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog')?.textContent || null), Boolean);
    check('Empty Trash (the sidebar Trash\'s menu) asks first, with the count', emptyRow && /Empty the Trash\?/.test(emptyAsk || '') && /1 item|1 thing/.test(emptyAsk || ''), emptyAsk);
    await files.evaluate(() => document.querySelector('.files-dialog button.danger')?.click());
    const emptied = await waitFor(async () => fs.readdirSync(path.join(runTrash, 'files')).length === 0, Boolean);
    check('Empty Trash: the Trash\'s files/ and info/ empty, the Trash itself kept', emptied && fs.readdirSync(path.join(runTrash, 'info')).length === 0, fs.readdirSync(path.join(runTrash, 'files')));
    await files.screenshot({ path: path.join(out, 'trash-emptied.png') });

    current = 'copy and paste';
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Documents').click());
    await waitFor(names, list => list.includes('budget.ods'));
    await selectByName('budget.ods');
    await files.keyboard.press('Control+c');
    await files.evaluate(() => [...document.querySelectorAll('.files-item')].find(el => el.textContent.includes('Taxes 2026'))?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    await waitFor(() => files.evaluate(() => document.querySelector('.files-crumb[aria-current]')?.textContent), text => text === 'Taxes 2026');
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+v');
    const copied = await waitFor(async () => fs.existsSync(path.join(home, 'Documents', 'Taxes 2026', 'budget.ods')), Boolean);
    check('Ctrl+C, a double-click into a folder, Ctrl+V: copied there, the original kept', copied && fs.existsSync(path.join(home, 'Documents', 'budget.ods')));

    current = 'copying a path';
    await selectByName('budget.ods');
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+Shift+C');
    const pathOfFile = await waitFor(() => app.evaluate(({ clipboard }) => clipboard.readText()), text => text === path.join(home, 'Documents', 'Taxes 2026', 'budget.ods'));
    check('Ctrl+Shift+C copies the chosen file\'s path', pathOfFile === path.join(home, 'Documents', 'Taxes 2026', 'budget.ods'), pathOfFile);
    await files.keyboard.press('Escape');
    await files.keyboard.press('Control+Shift+C');
    const pathOfFolder = await waitFor(() => app.evaluate(({ clipboard }) => clipboard.readText()), text => text === path.join(home, 'Documents', 'Taxes 2026'));
    check('…with nothing chosen, the folder\'s', pathOfFolder === path.join(home, 'Documents', 'Taxes 2026'), pathOfFolder);

    current = 'opening';
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Downloads').click());
    await waitFor(names, list => list.includes('launcher.desktop'));
    const open = async name => {
      await selectByName(name);
      await files.keyboard.press('Enter');
      return waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 40);
    };
    const launcher = await open('launcher.desktop');
    await files.screenshot({ path: path.join(out, 'program-dialog.png') });
    await files.keyboard.press('Escape');
    const script = await open('install.sh');
    await files.keyboard.press('Escape');
    await sleep(1500);
    check('a .desktop launcher is never run: a dialog says it\'s a program', /is a program/.test(launcher || '') && !fs.existsSync(path.join(home, 'RAN-DESKTOP')), launcher);
    check('a script is never run: a dialog says it\'s a script', /is a script/.test(script || '') && !fs.existsSync(path.join(home, 'RAN-SCRIPT')), script);
    await selectByName('readme.txt');
    await files.keyboard.press('Enter');
    const noApp = await waitFor(() => files.evaluate(() => ({ shown: document.querySelector('.files-text')?.getAttribute('aria-label') || null, dialog: document.querySelector('.files-dialog h2')?.textContent || null })), value => !!(value.shown || value.dialog), 60);
    check('a text file with no app for its type: Files shows it itself', /readme\.txt/.test(noApp.shown || '') && !noApp.dialog, noApp);
    await files.keyboard.press('Escape');

    current = 'the viewer';
    // The Files window as Hyprland would list it, so its fullscreen goes to (the stand-in) Hyprland.
    hypr.clients.push({ address: '0xf1', mapped: true, hidden: false, at: [100, 100], size: [1100, 700], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'Files', pid, pinned: false, fullscreen: 0, focusHistoryID: 1 });
    for (const socket of hypr.sockets) socket.write('openwindow>>f1,1,atmos,Files\n');
    await files.keyboard.press('Control+l');
    await files.keyboard.type(path.join(home, 'Media'));
    await files.keyboard.press('Enter');
    await waitFor(names, list => list.includes('e-fake.jpg'));
    await selectByName('b-green.jpg');
    // Atmos has taken the Files window as Hyprland's 0xf1 (it places it: a resize asked for 0xf1) before
    // the viewer asks for its fullscreen; a fullscreen asked before that has no window to go to.
    await waitFor(async () => hypr.evals.some(text => text.includes("c.address == '0xf1'")), Boolean, 100, 50);
    const marked = hypr.evals.length;
    await files.keyboard.press('Enter');
    const viewer = await waitFor(() => files.evaluate(() => {
      const media = document.querySelector('.files-viewer-stage img, .files-viewer-stage video');
      return media ? { tag: media.tagName, src: media.getAttribute('src'), loaded: media.tagName === 'IMG' ? media.complete && media.naturalWidth : media.readyState, name: document.querySelector('.files-viewer-name').textContent, count: document.querySelector('.files-viewer-count').textContent, focus: document.activeElement?.className, width: media.getBoundingClientRect().width } : null;
    }), value => value?.loaded > 0);
    check('Enter on an image opens Atmos\u2019s viewer over the window, the picture by token (not its path)', viewer?.tag === 'IMG' && /^atmos-files:\/\/media\/[A-Za-z0-9_-]{32}$/.test(viewer.src) && viewer.loaded === 320 && viewer.name === 'b-green.jpg', viewer);
    check('…the folder\u2019s images and videos to step through, in its order (the fake .jpg among them by name)', viewer?.count === '2 of 5 items', viewer?.count);
    check('…a tiny one stays its own size', viewer?.width === 320, viewer?.width);
    const fullscreened = await waitFor(async () => hypr.evals.slice(marked).some(text => text.includes("action = 'set'") && text.includes('fullscreen')), Boolean, 40, 100);
    check('…full screen (Hyprland asked for the Files window\u2019s fullscreen)', fullscreened, hypr.evals.slice(marked));
    await files.screenshot({ path: path.join(out, 'viewer.png') });
    // (The bar holding the close button is what fades.) Waited on: shown once the pointer moves (its
    // fade in done), then, the pointer still, faded and the pointer hidden; not read at fixed times.
    const barOpacity = () => files.evaluate(() => getComputedStyle(document.querySelector('.files-viewer-bar')).opacity);
    let wiggle = 0;
    const awake = await waitFor(async () => { wiggle += 1; await files.mouse.move(400 + (wiggle % 2) * 20, 300 + (wiggle % 2) * 20); return barOpacity(); }, value => Number(value) > 0.9, 40, 50);
    const asleep = await waitFor(() => files.evaluate(() => ({ opacity: getComputedStyle(document.querySelector('.files-viewer-bar')).opacity, cursor: getComputedStyle(document.querySelector('.files-viewer')).cursor })), value => Number(value.opacity) < 0.1 && value.cursor === 'none', 60, 100);
    check('the close button shows as the pointer moves and fades when it\u2019s still (the pointer hidden too)', Number(awake) > 0.9 && Number(asleep.opacity) < 0.1 && asleep.cursor === 'none', { awake, asleep });
    await files.keyboard.press('ArrowRight');
    const video = await waitFor(() => files.evaluate(() => { const media = document.querySelector('.files-viewer-stage video'); return media ? { ready: media.readyState, muted: media.muted, name: document.querySelector('.files-viewer-name').textContent } : null; }), value => value?.ready >= 1, 80);
    check('\u2192 steps to the next: a video, playing with its sound', video?.name === 'c-clip.webm' && video.muted === false, video);
    { // The wheel: one step a notch; with Ctrl it zooms, no step.
    const shownNow = () => files.evaluate(() => {
      const media = document.querySelector('.files-viewer-stage img'), box = media?.getBoundingClientRect();
      return { name: document.querySelector('.files-viewer-name').textContent, ready: !!media?.classList.contains('ready'), width: box?.width, height: box?.height, screen: [innerWidth, innerHeight], zoom: media?.style.transform || '' };
    });
    await files.mouse.move(400, 300);
    await files.mouse.wheel(0, 120);
    const large = await waitFor(shownNow, value => value.name === 'd-blue.png' && value.ready, 60);
    check('the wheel steps to the next: a picture smaller than the screen, grown to its edges', large.name === 'd-blue.png' && large.width === large.screen[0] && large.height === large.screen[1], large);
    // Where the pointer is on the picture itself (0 to 1), and each frame's time while it moves.
    const under = (x, y) => files.evaluate(([px, py]) => { const box = document.querySelector('.files-viewer-stage img').getBoundingClientRect(); return [(px - box.left) / box.width, (py - box.top) / box.height]; }, [x, y]);
    const settled = () => waitFor(() => files.evaluate(() => { const media = document.querySelector('.files-viewer-stage img'); return !media.classList.contains('zooming') && media.style.transform; }), Boolean, 60);
    await files.evaluate(() => { window.__zoomFrames = []; let last = performance.now(); const tick = now => { window.__zoomFrames.push(Math.round(now - last)); last = now; if (window.__zoomFrames.length < 40) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const before = await under(400, 300);
    await files.keyboard.down('Control');
    for (let k = 0; k < 6; k++) { await files.mouse.wheel(0, -120); await sleep(30); }
    await settled();
    const zoomed = await shownNow(), held = await under(400, 300);
    details.zoomFrames = await files.evaluate(() => window.__zoomFrames);
    const samePoint = (a, b) => a.every((value, k) => Math.abs(value - b[k]) < 0.01);
    check('\u2026Ctrl and the wheel zoom it, without a step, the point under the pointer staying there', zoomed.name === 'd-blue.png' && zoomed.width > large.width * 2.5 && samePoint(before, held), { zoomed, before, held });
    await files.mouse.move(600, 380);
    const moved = await under(600, 380);
    await files.mouse.wheel(0, -120);
    await sleep(50);
    await settled();
    const movedHeld = await under(600, 380);
    check('\u2026the pointer moved between: no jump', samePoint(moved, movedHeld), { moved, movedHeld });
    for (let k = 0; k < 9; k++) await files.mouse.wheel(0, 200);
    await files.keyboard.up('Control');
    const whole = await waitFor(shownNow, value => value.zoom === '' && value.width === value.screen[0], 60);
    check('\u2026and back out: whole again', whole.zoom === '' && whole.width === whole.screen[0], whole);
    await files.hover('.files-viewer-close');
    await files.screenshot({ path: path.join(out, 'viewer-fills.png') });
    }
    await files.keyboard.press('ArrowRight');
    const fake = await waitFor(() => files.evaluate(() => ({ error: document.querySelector('.files-viewer-error')?.hidden === false ? document.querySelector('.files-viewer-error').textContent : null, name: document.querySelector('.files-viewer-name').textContent })), value => !!value.error);
    check('a .jpg that isn\u2019t one: the viewer says it can\u2019t show it (its content was checked, not its name)', /isn\u2019t an image or a video/.test(fake.error || ''), fake);
    const shownUrl = viewer?.src;
    await files.keyboard.press('Escape');
    const after = await waitFor(() => files.evaluate(() => ({ open: !!document.querySelector('.files-viewer'), focus: document.activeElement?.className || '', selected: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent) })), value => !value.open);
    check('Esc closes it: Files has the keyboard and the same selection', !after.open && /files-scroller/.test(after.focus) && JSON.stringify(after.selected) === JSON.stringify(['b-green.jpg']), after);
    const unset = await waitFor(async () => hypr.evals.slice(marked).some(text => text.includes("action = 'unset'") && text.includes('fullscreen')), Boolean, 40, 100);
    check('…and the window leaves full screen', unset);
    const stale = await files.evaluate(url => new Promise(resolve => { const image = new Image(); image.onload = () => resolve('loaded'); image.onerror = () => resolve('refused'); image.src = url; }), shownUrl);
    check('its tokens are gone once it\u2019s closed', stale === 'refused', stale);

    current = 'fallbacks';
    await selectByName('e-fake.jpg');
    await files.keyboard.press('Enter');
    const fakeOpen = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 60);
    check('opening the fake .jpg: not the viewer; its app, and none here says so in a dialog', /No app opens/.test(fakeOpen || '') && !(await files.evaluate(() => !!document.querySelector('.files-viewer'))), fakeOpen);
    await files.keyboard.press('Escape');
    current = 'audio';
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Music').click());
    await waitFor(names, list => list.includes('a-song.flac'));
    await selectByName('a-song.flac');
    await files.keyboard.press('Enter');
    // A song plays in its row (21 Dec: song.js), no dialog; opened again, it pauses.
    const rowNow = () => files.evaluate(() => { const row = document.querySelector('.files-item.files-playing'); return row ? { name: row.querySelector('.files-name').textContent, paused: row.classList.contains('files-paused') } : null; });
    const playedHere = await waitFor(rowNow, now => now && !now.paused, 60);
    const songDialog = await files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null);
    await files.keyboard.press('Enter');
    const pausedHere = await waitFor(rowNow, now => now?.paused, 20);
    check('Open on an audio file: plays in its row, no dialog; opened again, paused', playedHere?.name === 'a-song.flac' && !songDialog && pausedHere?.paused, { playedHere, songDialog, pausedHere });

    current = 'Open with';
    await files.keyboard.press('Control+l');
    await files.keyboard.type(path.join(home, 'Media'));
    await files.keyboard.press('Enter');
    await waitFor(names, list => list.includes('a-red.png'));
    const menuFor = async (name, { menu = true } = {}) => {
      await files.evaluate(target => {
        const element = [...document.querySelectorAll('.files-item')].find(el => el.querySelector('.files-name').textContent === target);
        const box = element.getBoundingClientRect();
        element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: box.left + 20, clientY: box.top + 10 }));
      }, name);
      await files.evaluate(() => [...document.querySelectorAll('.ctx-item')].find(el => el.textContent.trim() === 'Open with\u2026')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      if (!menu) return [];
      return waitFor(() => files.evaluate(() => [...document.querySelectorAll('.ctx-menu-surface .ctx-item')].map(el => el.textContent.trim())), list => list.length > 0, 40);
    };
    const withPng = await menuFor('a-red.png');
    const iconSize = await files.evaluate(() => { const icon = document.querySelector('.ctx-menu-surface .ctx-item svg'); return icon ? Math.round(icon.getBoundingClientRect().width) : null; });
    check('Open with on a picture: Atmos Viewer, then the apps gio has for PNG; it said once', withPng[0] === 'Atmos Viewer (default)' && withPng.includes('imv-dir') && withPng.filter(name => /atmos/i.test(name)).length === 1, withPng);
    check('menu icons are their row\u2019s size (16)', iconSize === 16, iconSize);
    await files.keyboard.press('Escape');
    await files.evaluate(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    const none = await menuFor('notes.txt');
    check('Open with on a text file with no app: Files itself, as text', none.includes('Atmos Files (as text)'), none);

    current = 'thumbnails';
    const cache = path.join(xdg.XDG_CACHE_HOME, 'thumbnails');
    const baseline = new Set(tree(pid).map(proc => proc.pid));
    watchSandboxes(pid);
    // What's on screen and whether its thumbnail shows (loaded from its token).
    const onScreen = () => files.evaluate(() => {
      const box = document.querySelector('.files-scroller').getBoundingClientRect();
      const shown = [...document.querySelectorAll('.files-item')].filter(el => { const r = el.getBoundingClientRect(); return r.bottom > box.top + 4 && r.top < box.bottom - 4; });
      const thumb = el => el.querySelector('img.files-thumb');
      return {
        names: shown.map(el => el.querySelector('.files-name').textContent),
        ready: shown.filter(el => thumb(el)?.complete && thumb(el).naturalWidth > 0).length,
        total: shown.length,
        srcs: shown.map(el => thumb(el)?.getAttribute('src') || null),
      };
    });
    const allReady = value => value.total > 0 && value.ready === value.total;
    await files.evaluate(() => {
      window.__gaps = [];
      let last = performance.now();
      const tick = t => { window.__gaps.push(t - last); last = t; if (window.__gapsOn) requestAnimationFrame(tick); };
      window.__gapsOn = true;
      requestAnimationFrame(tick);
    });
    await files.keyboard.press('Control+l');
    await files.keyboard.type(path.join(home, 'Pictures', 'Wallpapers'));
    await files.keyboard.press('Enter');
    await waitFor(names, list => list.includes('wall-001.jpg'));
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    const t0 = Date.now();
    const firstThumb = await waitFor(onScreen, value => value.ready > 0, 200, 50);
    const firstMs = Date.now() - t0;
    // Straight to the end before the first screen is done: what was queued there is dropped.
    await sleep(500);
    await files.keyboard.press('End');
    // The keys answer while the sandboxes work: ↑ through the last rows, each move timed.
    const moves = [];
    for (let n = 0; n < 6; n++) {
      const before = await files.evaluate(() => document.querySelector('.files-item.focused .files-name')?.textContent);
      const started = Date.now();
      await files.keyboard.press('ArrowUp');
      await waitFor(() => files.evaluate(() => document.querySelector('.files-item.focused .files-name')?.textContent), name => name && name !== before, 100, 5);
      moves.push(Date.now() - started);
    }
    const bottom = await waitFor(onScreen, allReady, 300, 100);
    check('thumbnails for what’s on screen come in (the first within seconds), each by token, never a path', allReady(bottom) && bottom.srcs.every(src => /^atmos-files:\/\/thumb\/[A-Za-z0-9_-]{32}$/.test(src)) && firstMs < 15000, { firstMs, bottom });
    // Which wallpapers have a thumbnail now, by the cache's names (md5 of the URI): only those that were on screen,
    // the first screen and the last, and a row either side (the view asks one row past what it shows); the middle,
    // jumped over, none. Counted from what was on screen in this run, so it holds for any size of window.
    const wallsDir = path.join(home, 'Pictures', 'Wallpapers');
    const wallNames = fs.readdirSync(wallsDir).sort();
    const thumbKey = name => crypto.createHash('md5').update(`file://${path.join(wallsDir, name).split('/').map(part => encodeURIComponent(part)).join('/')}`).digest('hex');
    const cachedKeys = new Set(fs.readdirSync(path.join(cache, 'normal')).map(file => file.replace(/\.png$/, '')));
    const columns = await files.evaluate(() => new Set([...document.querySelectorAll('.files-item')].map(el => Math.round(el.getBoundingClientRect().left))).size);
    const near = new Set();
    for (const name of [...firstThumb.names, ...bottom.names]) {
      const at = wallNames.indexOf(name);
      for (let index = at - columns; index <= at + columns; index++) if (at >= 0 && index >= 0 && index < wallNames.length) near.add(index);
    }
    const madeAt = wallNames.map((name, index) => (cachedKeys.has(thumbKey(name)) ? index : -1)).filter(index => index >= 0);
    const middle = wallNames.length - near.size;
    check('only what’s on screen is made: jumping to the end, the middle of the folder isn’t', middle > 0 && madeAt.length > 0 && madeAt.every(index => near.has(index)),
      { made: madeAt.length, firstScreen: firstThumb.total, lastScreen: bottom.total, columns, middle, outside: madeAt.filter(index => !near.has(index)) });
    check('the window answers keys while they’re made (each move under 400 ms)', Math.max(...moves) < 400, moves);
    await files.keyboard.press('Home');
    const top = await waitFor(onScreen, allReady, 300, 100);
    check('back at the top: the first screen’s thumbnails, those dropped asked for again', allReady(top) && top.names.includes('wall-001.jpg'), top);
    const gaps = await files.evaluate(() => { window.__gapsOn = false; const sorted = [...window.__gaps].sort((a, b) => a - b); return { frames: sorted.length, max: Math.round(sorted.at(-1)), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)]) }; });
    details.frames = gaps;
    details.keyMoves = moves;
    check('drawing kept going (95% of frames within 50 ms)', gaps.p95 <= 50, gaps);
    await sleep(300);
    await files.screenshot({ path: path.join(out, 'wallpapers-grid.png') });
    await waitFor(onScreen, allReady, 100, 100);
    await files.screenshot({ path: path.join(out, 'wallpapers-list.png') });
    // The cache: the spec's place and keys, 0600 files in 0700 folders, Atmos's tag.
    const uriOf = file => `file://${file.split('/').map(part => encodeURIComponent(part)).join('/')}`;
    const keyOf = file => crypto.createHash('md5').update(uriOf(file)).digest('hex');
    const first = path.join(home, 'Pictures', 'Wallpapers', 'wall-001.jpg');
    const cached = path.join(cache, 'normal', `${keyOf(first)}.png`);
    const cachedText = fs.existsSync(cached) ? fs.readFileSync(cached).toString('latin1') : '';
    const modes = ['', 'normal', 'fail', 'fail/atmos-files-1'].map(dir => (fs.statSync(path.join(cache, dir)).mode & 0o777).toString(8));
    check('the cache: $XDG_CACHE_HOME/thumbnails/normal/<md5 of the URI>.png, its URI, MTime, Size and Software; 0600 in 0700 folders',
      cachedText.includes(`Thumb::URI\0${uriOf(first)}`) && cachedText.includes(`Thumb::MTime\0${Math.floor(fs.statSync(first).mtimeMs / 1000)}`) && cachedText.includes(`Thumb::Size\0${fs.statSync(first).size}`) && cachedText.includes('Software\0Atmos Files')
        && (fs.statSync(cached).mode & 0o777) === 0o600 && modes.every(mode => mode === '700'), { cached, modes });

    current = 'what keeps its icon';
    await files.keyboard.press('Control+l');
    await files.keyboard.type(path.join(home, 'Pictures', 'Odd'));
    await files.keyboard.press('Enter');
    await waitFor(names, list => list.includes('real.png'));
    await waitFor(onScreen, value => value.ready >= 1, 200, 100);
    await sleep(1500);
    const odd = await onScreen();
    const thumbed = odd.names.filter((name, i) => odd.srcs[i]);
    const noMarks = ['drawing.svg', 'fake.png', 'empty.png'].every(name => !fs.existsSync(path.join(cache, 'fail', 'atmos-files-1', `${keyOf(path.join(home, 'Pictures', 'Odd', name))}.png`)));
    check('an SVG, text named as a picture, an empty file and a link keep their icons (no failure marker either); the real one gets a thumbnail', JSON.stringify(thumbed) === JSON.stringify(['real.png']) && noMarks, { thumbed, noMarks });

    current = 'Space on a picture';
    await files.keyboard.press('Alt+ArrowUp');
    await waitFor(names, list => list.includes('Wallpapers'));
    await files.evaluate(() => [...document.querySelectorAll('.files-item')].find(el => el.textContent.includes('Wallpapers'))?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    await waitFor(names, list => list.includes('wall-001.jpg'));
    await selectByName('wall-001.jpg');
    const quickMark = hypr.evals.length;
    await files.keyboard.press(' ');
    const look = await waitFor(() => files.evaluate(() => {
      const overlay = document.querySelector('.files-viewer');
      const media = overlay?.querySelector('.files-viewer-stage img');
      return overlay ? { quick: overlay.classList.contains('files-viewer-quick'), titleBar: document.querySelector('.panel-titlebar').getBoundingClientRect().bottom <= overlay.getBoundingClientRect().top, loaded: media?.complete && media.naturalWidth, name: overlay.querySelector('.files-viewer-name').textContent, count: overlay.querySelector('.files-viewer-count').textContent, src: media?.getAttribute('src') } : null;
    }), value => value?.loaded > 0, 80);
    await sleep(300);
    await files.screenshot({ path: path.join(out, 'quick-look.png') });
    check('Space on a picture: Atmos’s viewer in the window (a quick look, the window’s title bar above it), by token, the folder to step through', look?.quick && look.titleBar && look.name === 'wall-001.jpg' && look.count === '1 of 170 items' && /^atmos-files:\/\/media\//.test(look.src), look);
    await files.keyboard.press('ArrowRight');
    const stepped = await waitFor(() => files.evaluate(() => document.querySelector('.files-viewer-name')?.textContent), name => name === 'wall-002.png', 60);
    await files.keyboard.press(' ');
    const lookClosed = await waitFor(() => files.evaluate(() => ({ open: !!document.querySelector('.files-viewer'), focus: document.activeElement?.className || '' })), value => !value.open);
    const noFull = !hypr.evals.slice(quickMark).some(text => text.includes('fullscreen'));
    check('→ steps in the folder’s order; Space closes it, back to Files; never full screen', stepped === 'wall-002.png' && !lookClosed.open && /files-scroller/.test(lookClosed.focus) && noFull, { stepped, lookClosed, noFull });
    await files.keyboard.press(' ');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-viewer')), Boolean, 60);
    await files.keyboard.press('Escape');
    const escClosed = await waitFor(() => files.evaluate(() => !document.querySelector('.files-viewer')), Boolean, 60);
    await files.keyboard.press(' ');
    await waitFor(() => files.evaluate(() => !!document.querySelector('.files-viewer')), Boolean, 60);
    await files.keyboard.press('Enter');
    const wentFull = await waitFor(async () => hypr.evals.slice(quickMark).some(text => text.includes("action = 'set'") && text.includes('fullscreen')), Boolean, 40, 100);
    await files.keyboard.press('Escape');
    const leftFull = await waitFor(async () => hypr.evals.slice(quickMark).some(text => text.includes("action = 'unset'") && text.includes('fullscreen')), Boolean, 40, 100);
    check('Esc closes a quick look too; Enter in it goes full screen (and Esc leaves it)', escClosed && wentFull && leftFull, { escClosed, wentFull, leftFull });

    current = 'Space on a folder';
    await files.keyboard.press('Alt+ArrowUp');
    await waitFor(names, list => list.includes('Wallpapers'));
    await selectByName('Wallpapers');
    await files.keyboard.press(' ');
    const folderLook = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-dialog.files-quick');
      return box ? { title: box.querySelector('h2').textContent, rows: Object.fromEntries([...box.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling?.textContent])) } : null;
    }), Boolean, 80);
    await files.screenshot({ path: path.join(out, 'quick-folder.png') });
    check('Space on a folder: what it holds and its size, counted', folderLook?.title === 'Wallpapers' && folderLook.rows.Contains === '170 items' && /\d (KB|MB)$/.test(folderLook.rows.Size || ''), folderLook);
    await files.keyboard.press(' ');
    const folderClosed = await waitFor(() => files.evaluate(() => !document.querySelector('.files-dialog')), Boolean, 40);
    check('…Space closes it', folderClosed);

    current = 'Space on a song';
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Music').click());
    await waitFor(names, list => list.includes('a-song.flac'));
    await selectByName('a-song.flac');
    await files.keyboard.press(' ');
    const songLook = await waitFor(() => files.evaluate(() => {
      const box = document.querySelector('.files-dialog.files-quick');
      return box ? { title: box.querySelector('h2').textContent, rows: Object.fromEntries([...box.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling?.textContent])) } : null;
    }), value => value?.rows?.Artist, 80);
    await files.screenshot({ path: path.join(out, 'quick-song.png') });
    check('Space on a song: its title, artist, album and length (read in the sandbox; the direction override gone)', songLook?.title === 'Morning Tone' && songLook.rows.Artist === 'Atmos Test' && songLook.rows.Album === 'Synthetic' && songLook.rows.Length === '0:20', songLook);
    await files.keyboard.press('Escape');

    current = 'the sandbox processes';
    await sleep(500);
    clearInterval(sandboxes.timer);
    const left = [...sandboxes.seen.keys()].filter(stillOurs);
    const newSandboxed = tree(pid).filter(proc => !baseline.has(proc.pid) && SANDBOXED.has(proc.comm));
    details.sandboxes = { started: sandboxes.seen.size, peakAtOnce: sandboxes.peak, comms: [...new Set(sandboxes.seen.values())] };
    check('the sandboxes: at most 2 at once; each process started (by PID) gone once done, none new under Atmos', sandboxes.seen.size > 0 && sandboxes.peak <= 2 && left.length === 0 && newSandboxed.length === 0, { ...details.sandboxes, left, newSandboxed });

    current = 'drag and drop';
    const dropDir = path.join(home, 'Documents', 'Drop');
    const trashFiles = path.join(xdg.XDG_DATA_HOME, 'Trash', 'files');
    const goTo = async where => {
      await files.evaluate(() => document.querySelector('.files-scroller').focus());
      await files.keyboard.press('Control+l');
      await files.keyboard.type(where);
      await files.keyboard.press('Enter');
      await waitFor(() => files.evaluate(() => document.querySelector('.files-crumb[aria-current]')?.textContent), Boolean);
      await sleep(300);
    };
    const noticeText = () => files.evaluate(() => document.querySelector('.files-notice').textContent);
    /**
     * A drag, by dispatched drag events (DragEvent with a DataTransfer, as the
     * browser makes them): `from` Files' items (chosen first), or `uris` /
     * `text` as another app's; over `to` (an item, a place, a crumb, a tab,
     * the background), held `hold` ms, then dropped (unless drop is false).
     * Resolves what the drag carried and what Files said while over it.
     */
    const dnd = spec => files.evaluate(async spec => {
      // What's drawn and what Files holds agree first: a listing that changed (a watch, a paste) is drawn
      // on the next frame, and an item clicked before that is the old drawing's. Two frames, then the
      // click checked: the drag begins only with exactly `from` chosen (tried again a few frames on).
      const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await frames();
      const item = name => [...document.querySelectorAll('.files-item')].find(el => el.querySelector('.files-name').textContent === name);
      const chosen = () => [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent).sort();
      const targetOf = t => !t ? null : t.item ? item(t.item) : t.place ? [...document.querySelectorAll('.files-place')].find(el => (el.querySelector('.files-drive-name')?.textContent ?? el.textContent) === t.place)
        : t.crumb ? [...document.querySelectorAll('.files-crumb')].find(el => el.textContent === t.crumb) : t.tab ? [...document.querySelectorAll('.files-tab')].find(el => el.querySelector('.files-tab-name').textContent === t.tab)
          : t.background ? document.querySelector('.files-scroller') : null;
      const fire = (el, type, dt, mods = {}) => {
        const box = el.getBoundingClientRect();
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.left + Math.min(20, box.width / 2), clientY: box.top + Math.min(12, box.height / 2), ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift });
        el.dispatchEvent(event);
        return event;
      };
      const dt = new DataTransfer();
      let source = null;
      if (spec.from) {
        const want = [...spec.from].sort().join('\n');
        for (let tries = 0; tries < 20; tries++) {
          spec.from.forEach((name, index) => item(name)?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: index > 0 })));
          await frames();
          if (chosen().join('\n') === want) break;
        }
        source = item(spec.from[0]);
        fire(source, 'dragstart', dt);
      } else if (spec.uris) dt.setData('text/uri-list', spec.uris.join('\r\n'));
      else if (spec.text) dt.setData('text/plain', spec.text);
      const carried = { types: [...dt.types], uris: dt.getData('text/uri-list') };
      const target = targetOf(spec.to);
      let over = null;
      if (target) { fire(target, 'dragenter', dt, spec.mods); over = fire(target, 'dragover', dt, spec.mods); }
      const said = { status: document.querySelector('.files-count').textContent, effect: dt.dropEffect, allowed: !!over?.defaultPrevented, marked: !!target?.classList.contains('files-drop-target') };
      let sprung = null;
      if (spec.hold) {
        const until = Date.now() + spec.hold;
        while (Date.now() < until) {
          await new Promise(resolve => setTimeout(resolve, 100));
          fire(target?.isConnected ? target : document.querySelector('.files-scroller'), 'dragover', dt, spec.mods);
        }
        sprung = document.querySelector('.files-crumb[aria-current]')?.textContent;
      }
      if (spec.keep) return { ...carried, ...said, sprung };
      if (target && spec.drop !== false) fire(target.isConnected ? target : document.querySelector('.files-scroller'), 'drop', dt, spec.mods);
      if (spec.from) {
        // The drag ends: let go where it was dropped, else nowhere (as Esc does: no drop effect).
        const end = new DataTransfer();
        if (target && spec.drop !== false) end.dropEffect = dt.dropEffect;
        fire(document.querySelector('.files-scroller'), 'dragend', end);
      }
      return { ...carried, ...said, sprung };
    }, spec);

    await goTo(dropDir);
    await waitFor(names, list => list.includes('move-me.txt'));
    const moveOver = await dnd({ from: ['move-me.txt'], to: { item: 'Inbox' } });
    const moved = await waitFor(async () => fs.existsSync(path.join(dropDir, 'Inbox', 'move-me.txt')) && !fs.existsSync(path.join(dropDir, 'move-me.txt')), Boolean);
    // (What the pointer shows, dropEffect, isn't kept on a DataTransfer made in a page: the status line says the same, from the same verdict.)
    check('onto a folder in the view: moved (the same drive), the status line said so, the folder marked', moved && moveOver.allowed && moveOver.marked && /^Move 1 item to “Inbox”/.test(moveOver.status), moveOver);
    check('…dragged out, it carries the files as file:// URIs and nothing else', JSON.stringify(moveOver.types) === JSON.stringify(['text/uri-list']) && moveOver.uris === `file://${path.join(dropDir, 'move-me.txt')}`, moveOver);
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+z');
    const undoneDrop = await waitFor(async () => fs.existsSync(path.join(dropDir, 'move-me.txt')) && !fs.existsSync(path.join(dropDir, 'Inbox', 'move-me.txt')), Boolean);
    check('…Ctrl+Z puts it back (the same undo as a paste)', undoneDrop);
    await waitFor(names, list => list.includes('copy-me.txt'));
    const copyOver = await dnd({ from: ['copy-me.txt'], to: { item: 'Inbox' }, mods: { ctrl: true } });
    const copiedDrop = await waitFor(async () => fs.existsSync(path.join(dropDir, 'Inbox', 'copy-me.txt')) && fs.existsSync(path.join(dropDir, 'copy-me.txt')), Boolean);
    check('Ctrl: a copy instead (said so), the original kept', copiedDrop && copyOver.allowed && /^Copy 1 item to “Inbox”/.test(copyOver.status), copyOver);
    await waitFor(names, list => list.includes('same.txt'));
    await dnd({ from: ['same.txt'], to: { item: 'Inbox' } });
    const asked = await waitFor(() => files.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 60);
    await files.evaluate(() => [...document.querySelectorAll('.files-dialog-actions button')].find(el => el.textContent === 'Keep both').click());
    const keptBoth = await waitFor(async () => fs.existsSync(path.join(dropDir, 'Inbox', 'same (2).txt')), Boolean);
    check('a name in the way: asked (Replace, Keep both, Skip), Keep both kept both', /“same\.txt” is already in “Inbox”/.test(asked || '') && keptBoth && fs.readFileSync(path.join(dropDir, 'Inbox', 'same.txt'), 'utf8') === 'already in the inbox', asked);
    await waitFor(names, list => list.includes('to-place.txt'));
    const placeOver = await dnd({ from: ['to-place.txt'], to: { place: 'Pictures' } });
    const toPlace = await waitFor(async () => fs.existsSync(path.join(home, 'Pictures', 'to-place.txt')), Boolean);
    check('onto a place in the sidebar (marked while over it)', toPlace && placeOver.marked && /“Pictures”/.test(placeOver.status), placeOver);
    // Super is the desktop's, never Ctrl: Super+T opens no tab, Super+L doesn't type a path.
    const countTabs = () => files.evaluate(() => document.querySelectorAll('.files-tab').length);
    const beforeSuper = await countTabs();
    await files.keyboard.press('Meta+t');
    await files.keyboard.press('Meta+l');
    await sleep(300);
    const superDid = { tabs: await countTabs() - beforeSuper, typing: await files.evaluate(() => document.activeElement?.matches('input, textarea') || false) };
    check('Super with a letter does nothing in Files', superDid.tabs === 0 && !superDid.typing, superDid);
    // A second tab (Downloads): dropped on its tab, into its folder.
    await files.keyboard.press('Control+t');
    await goTo(path.join(home, 'Downloads'));
    await files.evaluate(() => document.querySelectorAll('.files-tab .files-tab-name')[0].click());
    await waitFor(names, list => list.includes('to-tab.txt'));
    const tabOver = await dnd({ from: ['to-tab.txt'], to: { tab: 'Downloads' } });
    const toTab = await waitFor(async () => fs.existsSync(path.join(home, 'Downloads', 'to-tab.txt')), Boolean);
    check('onto a tab: into its folder', toTab && /“Downloads”/.test(tabOver.status), tabOver);
    await waitFor(names, list => list.includes('to-crumb.txt'));
    const crumbOver = await dnd({ from: ['to-crumb.txt'], to: { crumb: 'Documents' } });
    const toCrumb = await waitFor(async () => fs.existsSync(path.join(home, 'Documents', 'to-crumb.txt')), Boolean);
    check('onto a piece of the path bar: into that folder', toCrumb && /“Documents”/.test(crumbOver.status), crumbOver);
    await waitFor(names, list => list.includes('to-trash.txt'));
    const trashOver = await dnd({ from: ['to-trash.txt'], to: { place: 'Trash' } });
    const toTrashDrop = await waitFor(async () => fs.existsSync(path.join(trashFiles, 'to-trash.txt')) && !fs.existsSync(path.join(dropDir, 'to-trash.txt')), Boolean);
    check('onto the Trash: to the Trash (its .trashinfo), as Delete does', toTrashDrop && /to the Trash/.test(trashOver.status) && fs.existsSync(path.join(xdg.XDG_DATA_HOME, 'Trash', 'info', 'to-trash.txt.trashinfo')), trashOver);
    // Out of the Trash: back where it came from, whatever it's dropped on.
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Trash').click());
    await waitFor(names, list => list.includes('to-trash.txt'));
    const fromTrash = await dnd({ from: ['to-trash.txt'], to: { place: 'Pictures' } });
    const restoredDrop = await waitFor(async () => fs.existsSync(path.join(dropDir, 'to-trash.txt')) && !fs.existsSync(path.join(home, 'Pictures', 'to-trash.txt')), Boolean);
    check('out of the Trash: Restore, to where it came from (not where it was dropped); nothing for other apps', restoredDrop && /back where they came from/.test(fromTrash.status) && fromTrash.types.length === 0, fromTrash);
    await goTo(dropDir);
    await waitFor(names, list => list.includes('Box'));
    const ontoItself = await dnd({ from: ['Box'], to: { item: 'Box' } });
    check('a folder onto itself: refused (no drop there), said so', !ontoItself.allowed && /Not onto itself/.test(ontoItself.status), ontoItself);
    // Into its own folder inside it: a tab there, the folder dropped on that tab.
    await files.keyboard.press('Control+t');
    await goTo(path.join(dropDir, 'Box', 'Inner'));
    await files.evaluate(() => document.querySelectorAll('.files-tab .files-tab-name')[0].click());
    await waitFor(names, list => list.includes('Box'));
    const intoChild = await dnd({ from: ['Box'], to: { tab: 'Inner' } });
    check('…nor into a folder inside it', !intoChild.allowed && /Not into itself/.test(intoChild.status) && fs.existsSync(path.join(dropDir, 'Box', 'Inner')), intoChild);
    // Held over a folder: it opens; let go nowhere (Esc), back where it started.
    const heldDrop = await dnd({ from: ['copy-me.txt'], to: { item: 'Inbox' }, hold: 1100, drop: false });
    const backAfter = await waitFor(() => files.evaluate(() => document.querySelector('.files-crumb[aria-current]')?.textContent), text => text === 'Drop', 40);
    check('held over a folder ~800 ms, it springs open; Esc (let go nowhere) comes back', heldDrop.sprung === 'Inbox' && backAfter === 'Drop', { sprung: heldDrop.sprung, backAfter });
    // In from other apps: file:// only.
    const externalDrop = await dnd({ uris: [`file://${path.join(home, 'Downloads', 'from-another-app.txt')}`], to: { background: true } });
    const fromOutside = await waitFor(async () => fs.existsSync(path.join(dropDir, 'from-another-app.txt')), Boolean);
    check('another app\u2019s file dropped in (file:// URI): checked, and moved here (the same drive)', fromOutside && externalDrop.allowed && !fs.existsSync(path.join(home, 'Downloads', 'from-another-app.txt')), externalDrop);
    const webDrop = await dnd({ uris: ['https://example.com/a.txt'], to: { background: true } });
    const webSaid = await waitFor(noticeText, text => /Only files on this computer/.test(text), 40);
    check('…a web address: refused, said so', /Only files on this computer/.test(webSaid), { webDrop, webSaid });
    const textDrop = await dnd({ text: 'just some text', to: { background: true } });
    check('…text: not taken (no drop there), said so', !textDrop.allowed && /Only files/.test(textDrop.status), textDrop);
    const ownSettings = path.join(home, '.config', 'atmos', 'extension-preferences.json');
    if (!fs.existsSync(ownSettings)) fs.writeFileSync(ownSettings, '{}');
    await dnd({ uris: [`file://${ownSettings}`], to: { background: true } });
    const ownSaid = await waitFor(noticeText, text => /Atmos’s own/.test(text), 40);
    check('…Atmos\u2019s own settings: refused, said so, not copied', /Atmos’s own/.test(ownSaid) && !fs.existsSync(path.join(dropDir, 'extension-preferences.json')), ownSaid);
    // Onto a read-only folder (/ in the path bar): said so.
    await waitFor(names, list => list.includes('move-me.txt'));
    await files.keyboard.press('Control+l');
    await files.keyboard.press('Escape');
    await dnd({ from: ['move-me.txt'], to: { place: 'Local Disk (C:)' } });
    const readOnly = await waitFor(noticeText, text => /can’t change things there/.test(text), 40);
    check('onto a folder Atmos Files doesn\u2019t write in (/): said so, nothing moved', /can’t change things there/.test(readOnly) && fs.existsSync(path.join(dropDir, 'move-me.txt')), readOnly);
    // A drag held over a folder in the sidebar, for the picture: marked, the status line saying what it would do.
    await waitFor(names, list => list.includes('move-me.txt'));
    await dnd({ from: ['move-me.txt', 'copy-me.txt'], to: { place: 'Pictures' }, keep: true });
    await files.screenshot({ path: path.join(out, 'drag-and-drop.png') });
    await files.evaluate(() => document.querySelector('.files-scroller').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: new DataTransfer() })));

    // Out to other apps as the system's file drag (5 Dec): the channel checks what's dragged as a drop's sources;
    // a real drag (the pointer's) stops the page's drag and asks for it; Files and the main process answer after.
    current = 'the system\u2019s file drag';
    const idOf = where => { const stat = fs.lstatSync(where); return `${stat.dev}:${stat.ino}`; };
    const copyMe = path.join(dropDir, 'copy-me.txt');
    const dragCode = items => files.evaluate(items => window.atmosCore.files.dragOut(items).then(() => 'ok', error => error.message), items);
    const changedCode = await dragCode([{ path: copyMe, id: '1:2' }]);
    const ownCode = await dragCode([{ path: ownSettings, id: idOf(ownSettings) }]);
    check('a drag out: refused for an item that isn\u2019t the one shown, and for Atmos\u2019s own settings', changedCode === 'ECHANGED' && ['ENOGIVE', 'EACCES'].includes(ownCode), { changedCode, ownCode });
    const placesNow = await files.evaluate(() => window.atmosCore.files.places());
    check('the places carry the drives that could be mounted (an array; none on this machine)', Array.isArray(placesNow.offers), placesNow.offers);
    await files.evaluate(() => {
      window.__e2eDrags = [];
      window.addEventListener('dragstart', event => window.__e2eDrags.push({ trusted: event.isTrusted, stopped: event.defaultPrevented }));
    });

    // Box selection (6 Dec), as Windows Explorer's Details view: pressed past an item's name (its Size column) and
    // drawn over the next row, both chosen as it goes and no drag started; the click that ends it doesn't clear
    // them. Ctrl turns over what it touches; a press let go without moving still chooses that row; from the space
    // below the rows up into the last one, that one.
    current = 'box selection';
    const rowsNow = () => files.evaluate(() => [...document.querySelectorAll('.files-item')].sort((a, b) => a.dataset.index - b.dataset.index).map(el => {
      const row = el.getBoundingClientRect(), size = el.querySelector('.files-col-size').getBoundingClientRect();
      return { name: el.querySelector('.files-name').textContent, x: size.left + size.width / 2, y: row.top + row.height / 2, bottom: row.bottom };
    }));
    const chosenNow = () => files.evaluate(() => [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent).sort());
    const boxed = async (from, to, { ctrl = false, shot = null } = {}) => {
      if (ctrl) await files.keyboard.down('Control');
      await files.mouse.move(from.x, from.y);
      await files.mouse.down();
      for (let step = 1; step <= 8; step++) await files.mouse.move(from.x + (to.x - from.x) * step / 8, from.y + (to.y - from.y) * step / 8);
      const drawn = await files.evaluate(() => { const shape = document.querySelector('.files-box'); return !!shape && !shape.hidden && shape.getBoundingClientRect().height > 0; });
      if (shot) await files.screenshot({ path: path.join(out, shot) });
      await files.mouse.up();
      if (ctrl) await files.keyboard.up('Control');
      await sleep(150);
      return drawn;
    };
    const boxRows = await rowsNow();
    const [boxFirst, boxSecond, boxThird] = boxRows;
    const boxDrawn = await boxed(boxFirst, { x: boxSecond.x - 40, y: boxSecond.y }, { shot: 'box-selection.png' });
    const boxChosen = await chosenNow();
    check('a box from past a name over the next row: the rectangle drawn, both rows chosen, kept after the click that ends it, no drag', boxDrawn && JSON.stringify(boxChosen) === JSON.stringify([boxFirst.name, boxSecond.name].sort()) && (await files.evaluate(() => window.__e2eDrags.length)) === 0, { boxDrawn, boxChosen, drags: await files.evaluate(() => window.__e2eDrags) });
    await boxed({ x: boxSecond.x, y: boxSecond.y - 4 }, { x: boxSecond.x + 30, y: boxSecond.y + 4 }, { ctrl: true });
    const boxToggled = await chosenNow();
    check('…with Ctrl: what it touches turned over (the second row let go), the rest kept', JSON.stringify(boxToggled) === JSON.stringify([boxFirst.name]), boxToggled);
    if (boxThird) {
      await files.mouse.click(boxThird.x, boxThird.y);
      await sleep(150);
      const boxClicked = await chosenNow();
      check('…a press past a name let go without moving: that row chosen, as a click on it', JSON.stringify(boxClicked) === JSON.stringify([boxThird.name]), boxClicked);
    }
    const boxLast = boxRows[boxRows.length - 1];
    const below = await files.evaluate(() => document.querySelector('.files-scroller').getBoundingClientRect().bottom);
    if (below - boxLast.bottom > 60) {
      await boxed({ x: boxLast.x, y: boxLast.bottom + 40 }, { x: boxLast.x - 60, y: boxLast.y });
      const boxBelow = await chosenNow();
      check('…from the space below the rows up into the last one: that one chosen (not cleared by the click)', JSON.stringify(boxBelow) === JSON.stringify([boxLast.name]), boxBelow);
    }
    const at = await files.evaluate(() => {
      // Dragged by its name (only an item's icon and name drag it: the rest of a row draws a box).
      const el = [...document.querySelectorAll('.files-item')].find(each => each.querySelector('.files-name').textContent === 'copy-me.txt');
      const box = el.querySelector('.files-name').getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    await files.mouse.move(at.x, at.y);
    await files.mouse.down();
    for (let step = 1; step <= 12; step++) await files.mouse.move(at.x + step * 15, at.y + step * 6);
    await files.mouse.up();
    await sleep(1500);
    const drags = await files.evaluate(() => window.__e2eDrags);
    const answers = await Promise.race([files.evaluate(() => window.atmosCore.files.places().then(() => 'answered')), sleep(5000).then(() => 'stuck')]);
    check('a real drag: the page\u2019s drag stopped (the system\u2019s file drag asked for instead); Files answers after it, the file where it was', drags.some(each => each.trusted && each.stopped) && answers === 'answered' && fs.existsSync(copyMe), { drags, answers });

    current = 'folders from other apps';
    // A folder opened by another app: its desktop entry runs atmos-control open-folder <URI>.
    const tabsBefore = await files.evaluate(() => document.querySelectorAll('.files-tab').length);
    execFileSync('bash', [path.join(repo, 'linux', 'programs', 'atmos-control'), 'open-folder', `file://${path.join(home, 'Documents', 'Taxes%202026')}`], { env: { ...env, XDG_RUNTIME_DIR: runtime }, timeout: 5000 });
    const openedFolder = await waitFor(() => files.evaluate(() => ({ tabs: document.querySelectorAll('.files-tab').length, here: document.querySelector('.files-crumb[aria-current]')?.textContent })), value => value.here === 'Taxes 2026', 60);
    check('atmos-control open-folder <URI> (what the desktop entry runs): a tab there', openedFolder.here === 'Taxes 2026' && openedFolder.tabs === tabsBefore + 1, openedFolder);
    execFileSync('bash', [path.join(repo, 'linux', 'programs', 'atmos-control'), 'open-folder', '/proc/self'], { env: { ...env, XDG_RUNTIME_DIR: runtime }, timeout: 5000 });
    await sleep(800);
    const notProc = await files.evaluate(() => document.querySelectorAll('.files-tab').length);
    check('…a folder Files doesn\u2019t open (/proc): nothing', notProc === openedFolder.tabs, notProc);
    // A picture another app opens (atmos-viewer.desktop): its folder, it chosen, and the viewer at it; closed, back in Files.
    {
      const outside = path.join(home, 'From elsewhere');
      fs.mkdirSync(outside);
      const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      for (const name of ['a one.png', 'b two.png']) fs.writeFileSync(path.join(outside, name), dot);
      fs.writeFileSync(path.join(outside, 'c.png'), 'not a picture');
      const seen = () => files.evaluate(() => ({ viewers: document.querySelectorAll('.files-viewer').length, name: document.querySelector('.files-viewer-name')?.textContent ?? null, inWindow: !!document.querySelector('.files-viewer-quick'), count: document.querySelector('.files-viewer-count')?.textContent ?? null, here: document.querySelector('.files-crumb[aria-current]')?.textContent }));
      const openOutside = name => execFileSync('bash', [path.join(repo, 'linux', 'programs', 'atmos-control'), 'open-folder', `file://${encodeURI(path.join(outside, name))}`], { env: { ...env, XDG_RUNTIME_DIR: runtime }, timeout: 5000 });
      openOutside('b two.png');
      const pictured = await waitFor(seen, value => value.name === 'b two.png', 60);
      check('a picture opened from another app: in the viewer, filling Files\u2019 window, its folder behind it', pictured.inWindow && pictured.name === 'b two.png' && pictured.viewers === 1 && pictured.count === '2 of 3 items' && pictured.here === 'From elsewhere', pictured);
      openOutside('a one.png');
      const next = await waitFor(seen, value => value.name === 'a one.png', 60);
      check('\u2026another while it\u2019s open: that one instead, one viewer', next.name === 'a one.png' && next.viewers === 1, next);
      await files.keyboard.press('Escape');
      const closed = await waitFor(seen, value => value.viewers === 0, 30);
      check('\u2026Esc: Files at that folder', closed.viewers === 0 && closed.here === 'From elsewhere', closed);
      // A song: played in its row; opened again, still playing. From the launcher (files <path>) too; what isn't there, said.
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=60', path.join(outside, 'd song.mp3')]);
      const heard = () => files.evaluate(() => ({ row: document.querySelector('.files-item.files-playing')?.dataset.name ?? null, said: navigator.mediaSession.metadata?.title ?? null, paused: !!document.querySelector('.files-item.files-playing.files-paused'), here: document.querySelector('.files-crumb[aria-current]')?.textContent, view: document.querySelector('.files-view')?.textContent.slice(0, 300) }));
      openOutside('d song.mp3');
      const played = await waitFor(heard, value => value.row === 'd song.mp3' && value.said === 'd song', 60);
      details.outsideSong = played;
      check('…a song: Files at its folder, playing it', played.row === 'd song.mp3' && played.here === 'From elsewhere' && !played.paused, played);
      const tabsThen = await files.evaluate(() => document.querySelectorAll('.files-tab').length);
      openOutside('d song.mp3');
      await waitFor(() => files.evaluate(() => document.querySelectorAll('.files-tab').length), n => n === tabsThen + 1, 40); await sleep(400);
      const still = await heard();
      check('…the same song again: still playing, not paused', still.row === 'd song.mp3' && !still.paused, still);
      // From the launcher (files <path>).
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=550:d=60', path.join(outside, 'e song.mp3')]);
      const fromLauncher = where => page.evaluate(async where => (await import('/system/files/files-panel.js')).showFiles({ path: where }), where);
      await fromLauncher(path.join(outside, 'e song.mp3'));
      const launched = await waitFor(heard, value => value.row === 'e song.mp3', 60);
      await fromLauncher(path.join(outside, 'gone.mp3'));
      const missing = await waitFor(heard, value => value.here === 'gone.mp3', 60);
      check('…from the launcher too; one that isn\'t there, said in Files', launched.row === 'e song.mp3' && launched.here === 'From elsewhere' && missing.here === 'gone.mp3', { launched, missing });
      await files.keyboard.press('Control+w');
      openOutside('c.png');
      await sleep(1200);
      const notOne = await seen();
      check('\u2026a file only named as a picture: no viewer, its folder', notOne.viewers === 0 && notOne.here === 'From elsewhere', notOne);
    }
    current = 'search';
    const countText = () => files.evaluate(() => document.querySelector('.files-count').textContent);
    const rows = () => files.evaluate(() => [...document.querySelectorAll('.files-item')].map(el => ({ name: el.querySelector('.files-name').textContent, folder: el.querySelector('.files-col-folder')?.textContent ?? null })));
    const searchBox = async text => {
      await files.evaluate(() => { document.querySelector('.files-bar-search').click(); document.querySelector('.files-bar').value = ''; });
      await files.keyboard.type(text);
    };
    // Node services under Atmos's main process (utilityProcess): a search's are the ones that weren't there before.
    const nodeServices = () => tree(pid).filter(proc => { try { return /--utility-sub-type=node\.mojom\.NodeService/.test(fs.readFileSync(`/proc/${proc.pid}/cmdline`, 'utf8')); } catch { return false; } }).map(proc => proc.pid);
    const servicesBefore = new Set(nodeServices());
    await goTo(path.join(home, 'Documents', 'Archive'));
    await files.evaluate(() => document.querySelector('.files-bar-search').click());
    await files.keyboard.press('Control+Shift+F');
    const toggled = await files.evaluate(() => ({ pressed: document.querySelector('.files-subfolders').getAttribute('aria-pressed'), filters: !document.querySelector('.files-search-filters').hidden, placeholder: document.querySelector('.files-bar').placeholder, pill: document.querySelector('.files-crumb-search')?.textContent ?? null, loading: /Searching/.test(document.querySelector('.files-count').textContent) }));
      // A query's own answer: its pill says it, and it's no longer searching (not the last query's still shown).
      const answered = query => value => value.pill === `\u201c${query}\u201d` && !value.loading && / ms$/.test(value.count);
    await files.screenshot({ path: path.join(out, 'search-toggle.png') });
    check('Ctrl+Shift+F: search subfolders on (the toggle lit, its filters shown)', toggled.pressed === 'true' && toggled.filters && /subfolders/.test(toggled.placeholder), toggled);
    const seen = [];
    const sampler = setInterval(() => { for (const proc of nodeServices()) if (!servicesBefore.has(proc) && !seen.includes(proc)) seen.push(proc); }, 20);
    await searchBox('invoice');
    const found = await waitFor(countText, text => /^6 results/.test(text), 200, 50);
    const shownRows = await rows();
    const expected = ['invoice-april.pdf', 'invoice-january.pdf', 'invoice-june.pdf', 'invoice-march.pdf', 'invoice-may.pdf', 'invoice-scan.png'];
    check('a tree of 6,000+ files: the six invoices found (not the hidden one), each with its Folder; the link loop not followed', /^6 results/.test(found)
      && JSON.stringify(shownRows.map(row => row.name).sort()) === JSON.stringify(expected)
      && shownRows.some(row => row.name === 'invoice-january.pdf' && row.folder === '2024/Q1/Jan') && shownRows.some(row => row.name === 'invoice-march.pdf' && row.folder === '·')
      && !shownRows.some(row => /loop/.test(row.folder || '')), { found, shownRows });
    check('…sorted by relevance: the name’s start first, the shorter path first', shownRows[0]?.name === 'invoice-march.pdf', shownRows.map(row => row.name));
    check('…said quietly that it walked the folders (the file index is off)', /walked \(the file index is off\)/.test(found), found);
    // The kind filter: images only (the scan), then any again.
    await files.evaluate(() => { const select = document.querySelector('.files-search-type'); select.value = 'images'; select.dispatchEvent(new Event('change')); });
    const images = await waitFor(rows, list => list.length === 1 && list[0].name === 'invoice-scan.png', 100, 50);
    check('the kind filter: Images, only the scanned invoice', images.length === 1 && images[0].name === 'invoice-scan.png', images);
    await files.screenshot({ path: path.join(out, 'search-filters.png') });
    await files.evaluate(() => { const select = document.querySelector('.files-search-type'); select.value = ''; select.dispatchEvent(new Event('change')); });
    await waitFor(countText, text => /^6 results/.test(text), 200, 50);
    await files.screenshot({ path: path.join(out, 'search-results.png') });
    // Hidden: with Ctrl+H, the hidden folder's too; Atmos's own config never (searched from home).
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await files.keyboard.press('Control+h');
    const hiddenRows = await waitFor(rows, list => list.some(row => row.name === 'invoice-secret.pdf'), 100, 50);
    check('Ctrl+H: the hidden folder searched too', hiddenRows.some(row => row.name === 'invoice-secret.pdf' && row.folder === '.private'), hiddenRows);
    await goTo(home);
    await files.evaluate(() => document.querySelector('.files-bar-search').click());
    await files.keyboard.press('Control+Shift+F');
    await searchBox('invoice-in-atmos');
    const fromHome = await waitFor(countText, text => /results?$|Nothing/.test(text) && !/Searching/.test(text), 200, 50);
    const homeRows = await rows();
    check('from your home, hidden files shown: Atmos’s own config never searched', !homeRows.some(row => /atmos-config/.test(row.name)) && /^0 results/.test(fromHome), { fromHome, homeRows });
    // Ctrl+H from the search box: hidden files off again.
    await files.keyboard.press('Control+h');
    const hiddenOff = await waitFor(noticeText, text => /Hidden files not shown/.test(text), 40);
    check('Ctrl+H from the search box: hidden files off again', /Hidden files not shown/.test(hiddenOff), hiddenOff);
    // The cap: 6,000 matches, the first 5,000 shown and said so.
    await goTo(path.join(home, 'Documents', 'Archive'));
    await files.evaluate(() => document.querySelector('.files-bar-search').click());
    await files.keyboard.press('Control+Shift+F');
    await searchBox('doc-');
    const cappedText = await waitFor(countText, text => /showing the first 5,000/.test(text), 200, 50);
    check('6,000 matches: the first 5,000 shown, and said so', /^5,000 results · showing the first 5,000/.test(cappedText), cappedText);
    // Esc mid-search: its process ends (by PID). Held at the worker's test gate (files-search-worker.cjs) while
    // the gate's file is there, the search is still running whatever the machine, with no big tree to walk.
    await goTo(home);
    await files.evaluate(() => document.querySelector('.files-bar-search').click());
    await files.keyboard.press('Control+Shift+F');
    const runningBefore = new Set(nodeServices());
    fs.writeFileSync(gate, '');
    await searchBox('zzz-nothing');
    const running = await waitFor(async () => nodeServices().filter(proc => !runningBefore.has(proc)), list => list.length > 0, 100, 20);
    await sleep(300);
    const stillSearching = await countText();
    await files.keyboard.press('Escape');
    const gone = await waitFor(async () => running.filter(proc => { try { return fs.readFileSync(`/proc/${proc}/cmdline`, 'utf8').includes('NodeService'); } catch { return false; } }), list => list.length === 0, 60, 50);
    const stoppedText = await countText();
    fs.rmSync(gate);
    check('Esc mid-search: stopped, its process gone (by PID)', running.length > 0 && /Searching/.test(stillSearching) && gone.length === 0 && !/Searching/.test(stoppedText), { running, stillSearching, gone, stoppedText });
    // Results act as a folder's items: Space, Show in folder, Trash; paste refused.
    await goTo(path.join(home, 'Documents', 'Archive'));
    await files.evaluate(() => document.querySelector('.files-bar-search').click());
    await files.keyboard.press('Control+Shift+F');
    await searchBox('invoice');
    await waitFor(countText, text => /^6 results/.test(text), 200, 50);
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    await selectByName('invoice-scan.png');
    await files.keyboard.press(' ');
    const resultLook = await waitFor(() => files.evaluate(() => { const media = document.querySelector('.files-viewer-stage img'); return media ? { loaded: media.complete && media.naturalWidth, name: document.querySelector('.files-viewer-name').textContent } : null; }), value => value?.loaded > 0, 80);
    await files.keyboard.press('Escape');
    check('a result previewed (Space): the viewer, by token', resultLook?.name === 'invoice-scan.png' && resultLook.loaded === 640, resultLook);
    await waitFor(() => files.evaluate(() => !document.querySelector('.files-viewer')), Boolean, 40);
    await files.keyboard.press('Control+c');
    await files.keyboard.press('Control+v');
    const pasteSaid = await waitFor(noticeText, text => /search results aren’t one/.test(text), 40);
    check('paste into search results: refused, said so', /Paste into a folder: search results aren’t one/.test(pasteSaid), pasteSaid);
    await selectByName('invoice-may.pdf');
    const beforeDelete = await waitFor(() => files.evaluate(() => ({ selected: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent), focus: document.activeElement?.className || document.activeElement?.tagName })), value => value.selected[0] === 'invoice-may.pdf', 20, 50);
    await files.keyboard.press('Delete');
    const trashedResult = await waitFor(async () => fs.existsSync(path.join(trashFiles, 'invoice-may.pdf')) && !fs.existsSync(path.join(home, 'Documents', 'Archive', 'box-12', 'invoice-may.pdf')), Boolean);
    const afterTrash = await waitFor(countText, text => /^5 results/.test(text), 100, 50);
    check('a result trashed (Delete): to the Trash, and the search runs again without it', trashedResult && /^5 results/.test(afterTrash), { afterTrash, trashedResult, beforeDelete, notice: await noticeText(), rowsAfter: (await rows()).map(row => row.name), crumb: await files.evaluate(() => document.querySelector('.files-crumb[aria-current]')?.textContent) });
    await files.evaluate(() => {
      const element = [...document.querySelectorAll('.files-item')].find(el => el.querySelector('.files-name').textContent === 'invoice-april.pdf');
      const box = element.getBoundingClientRect();
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: box.left + 20, clientY: box.top + 10 }));
    });
    await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.ctx-item')].some(el => el.textContent.trim() === 'Show in folder')), Boolean, 40);
    await files.evaluate(() => [...document.querySelectorAll('.ctx-item')].find(el => el.textContent.trim() === 'Show in folder').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const shownIn = await waitFor(() => files.evaluate(() => ({ here: document.querySelector('.files-crumb[aria-current]')?.textContent, selected: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent) })), value => value.here === 'box-3' && value.selected.length === 1, 80);
    check('Show in folder: its folder, the file chosen there', shownIn.here === 'box-3' && shownIn.selected[0] === 'invoice-april.pdf', shownIn);
    clearInterval(sampler);
    await sleep(500);
    const searchLeft = seen.filter(proc => { try { return fs.readFileSync(`/proc/${proc}/cmdline`, 'utf8').includes('NodeService'); } catch { return false; } });
    details.searchProcesses = { started: seen.length };
    check('every search’s process gone once done or stopped (by PID)', seen.length > 0 && searchLeft.length === 0, { seen, searchLeft });

    current = 'maximise and fullscreen';
    await files.evaluate(() => document.querySelector('.files-scroller').focus());
    const chromeState = () => files.evaluate(() => {
      const bar = document.querySelector('.panel-titlebar').getBoundingClientRect();
      return { mode: document.documentElement.dataset.chrome || 'window', peek: document.documentElement.hasAttribute('data-chrome-peek'), barBottom: Math.round(bar.bottom), bodyTop: Math.round(document.querySelector('.panel-body').getBoundingClientRect().top) };
    });
    const maxBox = await files.evaluate(() => { const box = document.querySelector('.panel-titlebar-buttons [data-action="maximise"]').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
    const evalsBefore = hypr.evals.length;
    await files.mouse.move(maxBox.x, maxBox.y);
    await files.mouse.down();
    await sleep(700);
    await files.mouse.up();
    await waitFor(async () => hypr.evals.slice(evalsBefore).some(text => text.includes('atmosMax.toggle')), Boolean, 40, 50);
    check('maximise, however long it\'s pressed: maximised, its title bar still there', hypr.evals.slice(evalsBefore).filter(text => text.includes('atmosMax.toggle')).length === 1 && (await chromeState()).mode === 'window', hypr.evals.slice(evalsBefore));
    const fullBefore = hypr.evals.length;
    await files.mouse.move(maxBox.x, maxBox.y);
    await files.keyboard.down('Control');
    await files.mouse.down();
    await files.mouse.up();
    await files.keyboard.up('Control');
    const full = await waitFor(chromeState, value => value.mode === 'fullscreen', 40);
    await waitFor(async () => hypr.evals.slice(fullBefore).some(text => text.includes("action = 'set'")), Boolean, 40, 50);
    check('Ctrl+click on maximise: fullscreen (Hyprland’s), no title bar', full.mode === 'fullscreen' && hypr.evals.slice(fullBefore).some(text => text.includes("mode = 'fullscreen', action = 'set'")), { full, said: hypr.evals.slice(fullBefore).map(text => text.slice(-90)) });
    await files.mouse.move(600, 400);
    await sleep(300);
    const shown = await chromeState();
    check('…the content to the top', shown.barBottom <= 0 && shown.bodyTop === 0, shown);
    await files.mouse.move(600, 1);
    await files.mouse.move(600, 0);
    const peek = await waitFor(chromeState, value => value.peek && value.barBottom > 0, 40);
    check('…the pointer at the top edge: the title bar slides in', peek.peek && peek.barBottom > 0, peek);
    await files.mouse.move(600, 400);
    await files.keyboard.press('F11');
    const unfull = await waitFor(chromeState, value => value.mode === 'window', 40);
    await waitFor(async () => hypr.evals.slice(fullBefore).some(text => text.includes("action = 'unset'")), Boolean, 40, 50);
    check('F11: back to a window', unfull.mode === 'window' && hypr.evals.slice(fullBefore).some(text => /action = 'unset'/.test(text)), unfull);

    current = 'the file index';
    // "Index my files" (on the drive's page), off by default; on, its own process
    // (nice 19, ionice idle) indexes the run's home into its 0700 folder (0600
    // files); every file the rules say (hidden, skipped and other drives left
    // out, links not followed) counted; a new file seen through its folder's
    // watch; switched off, the process gone and the index deleted.
    {
      const indexDir = path.join(xdg.XDG_DATA_HOME, 'atmos', 'files-index');
      const before = await files.evaluate(() => window.atmosCore.files.indexStatus());
      check('the index: off by default, nothing on disk', before?.on === false && before?.state === 'off' && !fs.existsSync(indexDir), before);
      const indexStarted = Date.now();
      await files.evaluate(() => window.atmosCore.files.setIndex({ on: true }));
      const ready = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexStatus()), status => status?.state === 'ready' && !!status.stats, 200, 100);
      details.index = { firstPassMs: ready?.lastPass?.ms, readyAfterMs: Date.now() - indexStarted, rssMB: Math.round((ready?.rss || 0) / 1e6), files: ready?.stats?.files, watches: ready?.watch?.watches };
      check('…on: its first pass done, kept current by watches', ready?.state === 'ready' && ready.watch?.mode === 'live', ready);
      const dbFile = path.join(indexDir, 'index.sqlite');
      const modes = { dir: fs.statSync(indexDir).mode & 0o777, file: fs.existsSync(dbFile) ? fs.statSync(dbFile).mode & 0o777 : null };
      check('…its folder 0700 and its file 0600, under $XDG_DATA_HOME/atmos', modes.dir === 0o700 && modes.file === 0o600, modes);
      const nice = ready?.pid ? Number(fs.readFileSync(`/proc/${ready.pid}/stat`, 'utf8').split(') ')[1].split(' ')[16]) : null;
      const ionice = ready?.pid ? (() => { try { return execFileSync('ionice', ['-p', String(ready.pid)], { encoding: 'utf8' }).trim(); } catch (error) { return String(error.message); } })() : null;
      check('…in a process of its own at the lowest priority (nice 19, I/O idle)', ready?.pid && ready.pid !== pid && nice === 19 && /idle/.test(ionice), { pid: ready?.pid, nice, ionice });
      // What the rules say it should hold, counted here the same way.
      const F = require('../../core/system/files/host/files-index-facts.cjs');
      const homeDev = fs.lstatSync(home).dev;
      const expected = () => {
        const count = { outside: 0, inRepos: 0, projects: 0 };
        const walk = (dir, inRepo, depth) => {
          let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          const isProject = depth > 0 && !inRepo && entries.some(entry => entry.name === '.git');
          if (isProject) count.projects++;
          const skipContext = { inProject: inRepo || isProject, besideManifest: entries.some(entry => !entry.isDirectory() && F.isManifest(entry.name)) };
          for (const entry of entries) {
            if (F.HIDDEN(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { if (!F.skipDir(entry.name, skipContext) && fs.lstatSync(full).dev === homeDev) walk(full, inRepo || isProject, depth + 1); }
            else if (entry.isFile()) count[inRepo || isProject ? 'inRepos' : 'outside']++;
          }
        };
        walk(home, false, 0);
        return count;
      };
      const counted = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexStatus()), status => { const want = expected(); return status?.stats?.filesOutside === want.outside && status.stats.filesInRepos === want.inRepos; }, 100, 100);
      const want = expected();
      check('…every file the rules say: hidden, build and dependency folders left out; a code project\'s files counted apart', counted?.stats?.filesOutside === want.outside && counted.stats.filesInRepos === want.inRepos && counted.stats.projects === want.projects && want.inRepos === 1, { index: counted?.stats && { outside: counted.stats.filesOutside, inRepos: counted.stats.filesInRepos, projects: counted.stats.projects }, want });
      fs.writeFileSync(path.join(home, 'Documents', 'indexed-later.txt'), 'new');
      // (Found by its name: the status counts its totals once a minute at most.)
      const seen = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexSearch('indexed-later')), found => found?.items?.length === 1, 60, 100);
      check('…a new file seen through its folder\'s watch', seen?.items?.[0]?.name === 'indexed-later.txt', seen);
      const line = await files.evaluate(() => { const el = document.querySelector('.files-index'); return { hidden: el.hidden, text: el.textContent }; });
      check('…nothing said in Files\' status line once it\'s built and live', line.hidden, line);
      // The name drawn in Files' list as text: no element made from it, nothing run.
      await goTo(path.join(home, 'Documents', 'Odd'));
      const drawn = await waitFor(() => files.evaluate(name => { const el = [...document.querySelectorAll('.files-item .files-name')].find(each => each.textContent === name); return el ? { text: el.textContent, children: el.children.length, pwned: window.__pwned === 1, imgs: document.querySelectorAll('.files-item .files-name img, .files-item .files-name b').length } : null; }, ODD_NAME.replace('\u0007', '\u2407')), Boolean, 40); // (a control character drawn as its symbol, ␇)
      check('…and shown as text wherever it\'s drawn (no markup made from it, nothing run)', drawn && drawn.children === 0 && drawn.imgs === 0 && !drawn.pwned, drawn);

      // Fast search: the search box, as you type, everywhere in your home, from the index's names list.
      const fastBox = async text => { await files.evaluate(() => { document.querySelector('.files-bar-search').click(); document.querySelector('.files-bar').value = ''; }); await files.keyboard.type(text); };
      const fastState = () => files.evaluate(() => ({ place: document.querySelector('.files-app').dataset.place, count: document.querySelector('.files-count').textContent, names: [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent), marks: [...document.querySelectorAll('.files-item .files-name mark.files-match')].map(el => el.textContent), toggle: getComputedStyle(document.querySelector('.files-subfolders')).display, placeholder: document.querySelector('.files-bar').placeholder }));
      await goTo(path.join(home, 'Documents'));
      await fastBox('invoice');
      const fastFound = await waitFor(fastState, answered('invoice'), 100, 50);
      check('fast search (the index on): the search box finds by name everywhere in your home as you type, the words marked, no subfolders toggle', fastFound.placeholder === 'Search your home, or type a path' && fastFound.toggle === 'none' && ['invoice-march.pdf', 'invoice-april.pdf', 'invoice-scan.png', 'invoice-january.pdf'].every(name => fastFound.names.includes(name)) && fastFound.marks.length === fastFound.names.length && fastFound.marks.every(text => text.toLowerCase() === 'invoice'), fastFound);
      await fastBox('invoice ext:png');
      const fastPng = await waitFor(fastState, answered('invoice ext:png'), 100, 50);
      await fastBox('invoice -march -april in:Archive');
      const fastNot = await waitFor(fastState, answered('invoice -march -april in:Archive'), 100, 50);
      check('…its syntax: a filter (ext:), -excluded words, in: a folder', fastPng.names.length === 1 && fastPng.names[0] === 'invoice-scan.png' && fastNot.names.includes('invoice-january.pdf') && fastNot.names.every(name => name.startsWith('invoice-')) && !fastNot.names.some(name => /march|april/.test(name)), { png: fastPng.names, not: fastNot.names });
      await fastBox('odd');
      const oddFast = await waitFor(() => files.evaluate(() => { const el = [...document.querySelectorAll('.files-item .files-name')].find(each => each.textContent.includes('odd.png')); return el ? { text: el.textContent, marks: [...el.querySelectorAll('mark')].map(mark => mark.textContent), elements: [...el.querySelectorAll('*')].map(child => child.tagName), pwned: window.__pwned === 1 } : null; }), Boolean, 100, 50);
      check('…a name with markup marked as text: only <mark>s made, nothing from the name, nothing run', oddFast && oddFast.marks.join() === 'odd' && oddFast.elements.every(tag => tag === 'MARK') && !oddFast.pwned, oddFast);
      await fastBox('a-red');
      await waitFor(fastState, value => answered('a-red')(value) && value.names[0] === 'a-red.png', 100, 50);
      await files.keyboard.press('Enter');
      const fastOpened = await waitFor(() => files.evaluate(() => document.querySelector('.files-viewer-name')?.textContent || null), Boolean, 60);
      await files.keyboard.press('Escape');
      await waitFor(() => files.evaluate(() => !document.querySelector('.files-viewer-stage img')), Boolean, 40);
      await fastBox('a-red');
      await waitFor(fastState, value => answered('a-red')(value) && value.names[0] === 'a-red.png', 100, 50);
      await files.keyboard.press('Control+Enter');
      const shownIn = await waitFor(() => files.evaluate(() => ({ place: document.querySelector('.files-app').dataset.place, crumb: [...document.querySelectorAll('.files-crumb')].at(-1)?.textContent, chosen: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent) })), value => value.place === 'folder' && value.chosen.includes('a-red.png'), 60);
      check('…Enter opens the first result (the viewer, for a picture); Ctrl+Enter shows it in its folder', fastOpened === 'a-red.png' && shownIn.crumb === 'Media' && shownIn.chosen.includes('a-red.png'), { fastOpened, shownIn });

      const fromDesktop = await page.evaluate(() => window.atmosCore.files.setIndex({ on: false }).then(() => 'answered', error => String(error.message)));
      check('…its switch is Files\' own (the drive\'s page): Atmos\'s desktop window is refused it', /Not allowed|EACCES/.test(fromDesktop), fromDesktop);
      const indexPid = ready?.pid;
      await files.evaluate(() => window.atmosCore.files.setIndex({ on: false }));
      const gone = await waitFor(async () => !fs.existsSync(`/proc/${indexPid}`) && !fs.existsSync(dbFile), Boolean, 60, 100);
      const off = await files.evaluate(() => window.atmosCore.files.indexStatus());
      check('…off: its process gone and the index deleted', gone && off?.state === 'off' && !fs.existsSync(indexDir), { gone, off, left: fs.existsSync(indexDir) ? fs.readdirSync(indexDir) : null });
    }

    current = 'who may call';
    // (Through the context bridge an Error keeps its message: the main process's code.)
    const refusedDesktop = await page.evaluate(() => window.atmosCore.files.places().then(() => 'answered', error => error.message));
    await page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin('terminal'));
    const terminal = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=terminal')) || null, Boolean, 100, 100);
    const refusedTerminal = terminal ? await terminal.evaluate(() => window.atmosCore.files.list(1, '/').then(() => 'answered', error => error.message)) : null;
    check('only Files\' window reaches its channels: the desktop window and the Terminal\'s are refused', refusedDesktop === 'EACCES' && refusedTerminal === 'EACCES', { refusedDesktop, refusedTerminal });
    const indexRefused = {
      desktop: await page.evaluate(() => window.atmosCore.files.indexStatus().then(() => 'answered', error => error.message)),
      terminal: terminal ? await terminal.evaluate(() => window.atmosCore.files.indexStatus().then(() => 'answered', error => error.message)) : null,
      terminalSwitch: terminal ? await terminal.evaluate(() => window.atmosCore.files.setIndex({ on: true }).then(() => 'answered', error => String(error.message))) : null,
      terminalSearch: terminal ? await terminal.evaluate(() => window.atmosCore.files.indexSearch('invoice').then(() => 'answered', error => error.message)) : null,
    };
    check('…the index\'s too: its status and its switch Files\' window\'s alone', indexRefused.desktop === 'EACCES' && indexRefused.terminal === 'EACCES' && /Not allowed|EACCES/.test(indexRefused.terminalSwitch) && indexRefused.terminalSearch === 'EACCES', indexRefused);

    current = 'links in the Terminal\'s own window';
    // As in the session: its window, not Atmos's one (terminal.cjs tests the rest of what a press does).
    // The browser stood in for; a path lands in Files for real.
    await app.evaluate(({ shell }) => {
      globalThis.__opened = [];
      shell.openExternal = async url => { globalThis.__opened.push(url); };
    });
    fs.mkdirSync(path.join(home, 'link-test'));
    fs.writeFileSync(path.join(home, 'link-test', 'note-from-terminal.txt'), 'x');
    await waitFor(() => terminal.evaluate(() => !!document.querySelector('.terminal-view .xterm-helper-textarea')), Boolean);
    await terminal.evaluate(() => document.querySelector('.terminal-view:not([hidden]) .xterm-helper-textarea')?.focus());
    await terminal.keyboard.type("cd ~; clear; echo 'https://example.com/from-window link-test/ link-test/note-from-terminal.txt'");
    await terminal.keyboard.press('Enter');
    await waitFor(() => terminal.evaluate(() => [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows > div')].some(row => row.textContent.startsWith('https://example.com/from-window'))), Boolean);
    /** A click on `word` (the lowest row with it), the pointer brought there by way of another cell, once xterm has it as a link. */
    const pressInTerminal = async word => {
      const spot = await terminal.evaluate(target => {
        const row = [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows > div')].reverse().find(element => element.textContent.includes(target));
        if (!row) return null;
        let index = row.textContent.indexOf(target) + 3;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (index < node.length) {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            const rect = range.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          }
          index -= node.length;
        }
        return null;
      }, word);
      if (!spot) return false;
      await terminal.mouse.move(spot.x, spot.y + 120);
      await sleep(80);
      await terminal.mouse.move(spot.x, spot.y);
      const link = await waitFor(() => terminal.evaluate(() => !!document.querySelector('.terminal-view:not([hidden]) .xterm-cursor-pointer')), Boolean, 20, 100);
      await terminal.mouse.click(spot.x, spot.y);
      return link === true;
    };
    const webPressed = await pressInTerminal('example.com/from-window');
    const openedUrl = await waitFor(() => app.evaluate(() => globalThis.__opened), list => list.length > 0, 20, 100);
    check('the Terminal in its own window: a click on a web address opens it in the browser', webPressed && openedUrl.length === 1 && openedUrl[0] === 'https://example.com/from-window', { webPressed, openedUrl });
    const whereFiles = () => files.evaluate(() => ({
      here: document.querySelector('.files-crumb[aria-current]')?.textContent,
      selected: [...document.querySelectorAll('.files-item.selected .files-name')].map(el => el.textContent),
    }));
    const filePressed = await pressInTerminal('note-from-terminal.txt');
    const shownFile = await waitFor(whereFiles, value => value.here === 'link-test' && value.selected[0] === 'note-from-terminal.txt');
    check('…a click on a file\'s path shows it in Files, chosen in its folder, opened by nothing', filePressed && shownFile.here === 'link-test' && shownFile.selected.length === 1 && shownFile.selected[0] === 'note-from-terminal.txt', { filePressed, shownFile });
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Documents').click());
    await waitFor(whereFiles, value => value.here === 'Documents');
    const folderPressed = await pressInTerminal('link-test/ ');
    const shownFolder = await waitFor(whereFiles, value => value.here === 'link-test');
    check('…on a folder\'s path, Files opens at it', folderPressed && shownFolder.here === 'link-test', { folderPressed, shownFolder });

    // Last in Documents (its title: "<folder> — Files"), for opening again; a moment for it to be kept.
    await files.evaluate(() => [...document.querySelectorAll('.files-place')].find(el => el.textContent === 'Documents').click());
    const wasIn = await waitFor(() => files.evaluate(() => document.querySelector('.panel-titlebar-label')?.textContent), text => text === 'Documents — Files', 50, 100);
    await sleep(800);

    current = 'opening again';
    // Opened again: in the folder it was last in, not home.
    const quit = async win => {
      await win.evaluate(() => { void window.atmosCore.panelWindow.control('close'); }).catch(() => {});
      return waitFor(async () => win.isClosed(), Boolean, 60);
    };
    await quit(files);
    const reopen = async () => {
      await page.evaluate(async () => (await import('/system/files/files-panel.js')).showFiles());
      const win = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
      const title = win && await waitFor(() => win.evaluate(() => document.querySelector('.panel-titlebar-label')?.textContent), text => !!text && !/^Files$/.test(text), 50, 100);
      return { win, title };
    };
    const again = await reopen();
    check('opened again, it\'s in the folder it was last in', wasIn === 'Documents — Files' && again.title === wasIn, { wasIn, again: again.title });
    // That folder gone: home instead.
    await again.win.evaluate(() => window.atmosCore.files.setPrefs({ last: '/no-such-folder-atmos-e2e' }));
    await quit(again.win);
    const fresh = await reopen();
    const homeAgain = fresh.win && await waitFor(() => fresh.win.evaluate(() => document.querySelector('.panel-titlebar-label')?.textContent), text => text === 'Home — Files', 50, 100);
    check('…and if that folder\'s gone, home', homeAgain === 'Home — Files', { title: homeAgain });
  } catch (error) {
    check(`finished (stopped at: ${current})`, false, String(error.stack || error));
  } finally {
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    requests.close(); events.close();
    clearInterval(sandboxes.timer);
    if (sandboxes.seen.size) {
      const after = [...sandboxes.seen.keys()].filter(stillOurs);
      check('after Atmos quit: none of the sandbox processes it started is running', after.length === 0, after);
    }
    cleanUp();
    if (refused) process.exit(2);
    const passed = Object.values(checks).filter(Boolean).length;
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ passed, total: Object.keys(checks).length, checks, details }, null, 2));
    console.log(JSON.stringify({ passed, total: Object.keys(checks).length, details }));
    process.exit(passed === Object.keys(checks).length ? 0 : 1);
  }
})();
