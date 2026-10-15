// How long Audio Player takes to read a music folder into its library
// (src/library.js), in Atmos's one window on a Wayland display (headless sway
// at 100% will do), with the bundled extensions, the folder dialog answered
// here. Reads the folder only; nothing in it is written.
//   - the folder added: the time to the first album shown, and to all of it;
//   - rescanned at once (nothing changed);
//   - Atmos started again on the same profile, rescanned (what's kept between launches);
//   - what was read, in tracks and albums.
// Usage: MUSIC_DIR=~/Music node scripts/e2e/music-scan.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'music-scan'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
const MUSIC = path.resolve(process.env.MUSIC_DIR || '');
fs.mkdirSync(out, { recursive: true });
if (!process.env.MUSIC_DIR || !fs.existsSync(MUSIC)) { console.error('music-scan.cjs: set MUSIC_DIR to a folder of music'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-music-scan-');
pageTaskbar(installRoot);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { folder: MUSIC };

async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${repo}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env });
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
  let engine = null;
  for (let i = 0; i < 200 && !engine; i++) {
    engine = page.frames().find(frame => frame.url().includes('ext=plugin%3Aaudio-player') && frame.url().includes('surface=boot')) || null;
    if (!engine) await sleep(100);
  }
  if (!engine) throw new Error('no Audio Player engine frame');
  await engine.waitForFunction(() => true);
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, MUSIC);
  return { app, page, engine };
}

/** Run `action` (a library.js export) in the engine; time until the first album and until done. */
async function timed(engine, action) {
  return engine.evaluate(async name => {
    const library = await import('/plugins/audio-player/src/library.js');
    const started = performance.now();
    let first = null;
    const watch = setInterval(() => { if (first === null && Object.keys(library.library.albums).length) first = performance.now() - started; }, 20);
    let lastCover = null;
    const coverless = () => Object.values(library.library.albums).filter(album => !album.cover).length;
    let coversBefore = coverless();
    const off = library.onLibraryUpdate(() => {
      if (first === null && Object.keys(library.library.albums).length) first = performance.now() - started;
      const now = coverless();
      if (now < coversBefore) lastCover = performance.now() - started; // the time the last picture came (announced)
      coversBefore = now;
    });
    await library[name](); // resolves once every track is read and added
    const total = performance.now() - started;
    clearInterval(watch); off?.();
    let albums = Object.values(library.library.albums);
    // Pictures come after the songs: waited for until none has come for 3 s (the frame's timers are coarse), timed by
    // the library's own announcement of the last one.
    let left = coverless(), quietSince = performance.now();
    while (performance.now() - quietSince < 3000 && performance.now() - started < 120000) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const now = coverless();
      if (now !== left) { left = now; quietSince = performance.now(); }
    }
    const coversMs = Math.round(lastCover ?? (performance.now() - started - 3000));
    albums = Object.values(library.library.albums);
    return { coversMs, withoutCover: left, firstAlbumMs: Math.round(first ?? total), totalMs: Math.round(total), albums: albums.length, tracks: albums.reduce((sum, album) => sum + album.tracks.length, 0) };
  }, action);
}

(async () => {
  let session;
  try {
    session = await launch();
    report.add = await timed(session.engine, 'addFolder');
    console.log('add', JSON.stringify(report.add));
    report.rescan = await timed(session.engine, 'rescanLibrary');
    console.log('rescan', JSON.stringify(report.rescan));
    await session.app.evaluate(({ app }) => app.quit()).catch(() => {});
    await sleep(3000);
    session = await launch();
    await sleep(2000); // its start (the library read back, folders reconnected)
    // As the engine starts: the saved state and library read back, the folders reconnected (in the copy of
    // the library module this script imports; the engine's own is loaded under another address).
    await session.engine.evaluate(async () => {
      const base = '/plugins/audio-player/src/';
      const [{ loadState, ENGINE_KEYS }, store, library] = await Promise.all([import(`${base}state.js`), import(`${base}store.js`), import(`${base}library.js`)]);
      await loadState({ keep: ENGINE_KEYS });
      library.setLibrary(await store.loadLibraryMeta());
      await library.reconnectFolders();
    });
    report.afterRestart = await timed(session.engine, 'rescanLibrary');
    console.log('after a restart', JSON.stringify(report.afterRestart));
  } catch (error) {
    report.error = String(error.stack || error);
  }
  await session?.app.evaluate(({ app }) => app.quit()).catch(() => {});
  await sleep(1500);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(report.error ? 1 : 0);
})();
