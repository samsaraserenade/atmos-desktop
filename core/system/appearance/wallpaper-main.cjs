'use strict';
/**
 * The wallpaper in the main process (moved out of main.js 25 Dec 2026, as it
 * was): which file it came from, a video served from where it is
 * (atmos-wallpaper://), Set as Wallpaper from Files, the `atmos` command and
 * Atmos Browser, and whether anyone can see it. What's drawn is the desktop
 * page's (core/system/wallpaper).
 *
 *   createWallpaperMain({ electron, page, roles, ROLE, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     files()             the file service (files-host.cjs)
 *     windows(), workArea(), screenLocked()   main.js's own, as they are now
 *   → { fromFile, answer, fromPage, background, visibility, registerProtocol }
 */
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { createWallpaperSource } = require('../../js/core/wallpaper-source.cjs');
const { wallpaperHidden } = require('../../js/core/wallpaper-visibility.cjs');

function createWallpaperMain({ electron, page: _page, roles: _roles, ROLE, files, showOpen, dialogOwner, windows, workArea, screenLocked }) {
  const { app, BrowserWindow, protocol } = electron;

  // Where the user's own wallpaper came from (wallpaper-source.cjs), for
  // rev/wallpaper next: the file they chose, and the next image in its folder.
  // A video Atmos made for it (a page's animation, Atmos Browser's Set as
  // Wallpaper) is kept in wallpaper-video/, the one shown and no other.
  const _wallpaperSource = createWallpaperSource({
    file: path.join(app.getPath('userData'), 'wallpaper-source.json'),
    keptFolder: path.join(app.getPath('userData'), 'wallpaper-video'),
  });
  _page.handle('wallpaper:remember', [ROLE.desktop], (_event, filePath) => _wallpaperSource.remember(typeof filePath === 'string' ? filePath : null));
  // A video wallpaper is played from where it is: its address is the main
  // process's (atmos-wallpaper://current/<n>, a new n for each video so
  // nothing is played from a cache), and only the one video remembered is
  // served there.
  let _wallpaperVideoGeneration = 0;
  const _wallpaperVideoReply = () => {
    const video = _wallpaperSource.currentVideo();
    return video ? { url: `atmos-wallpaper://current/${_wallpaperVideoGeneration}`, name: video.name, type: video.type } : null;
  };
  _page.handle('wallpaper:next', [ROLE.desktop], async () => {
    const next = await _wallpaperSource.next();
    if (next.error) return { error: next.error };
    if (next.video) { _wallpaperVideoGeneration += 1; return { name: next.name, type: next.type, video: _wallpaperVideoReply() }; }
    return { name: next.name, type: next.type, bytes: next.bytes };
  });
  // The desktop menu's Wallpaper… and the launcher's: which file, asked here, beginning where the last came from.
  _page.handle('wallpaper:choose', [ROLE.desktop], async event => {
    const current = _wallpaperSource.current();
    const { canceled, filePaths } = await showOpen(dialogOwner(event), {
      title: 'Wallpaper', properties: ['openFile'], ...(current ? { defaultPath: path.dirname(current) } : {}),
      filters: [{ name: 'Images and videos', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'mp4', 'webm'] }],
    });
    return !canceled && filePaths[0] ? _wallpaperFromFile(filePaths[0]) : false;
  });
  // A video chosen (its path, read by the preload from the chosen file): remembered if it's a good one, and its address.
  _page.handle('wallpaper:video', [ROLE.desktop], (_event, filePath) => {
    if (typeof filePath !== 'string' || !_wallpaperSource.remember(filePath) || !_wallpaperSource.currentVideo()) {
      return { error: 'That video can’t be a wallpaper: an MP4 or WebM file of at most 4 GB, on this computer.' };
    }
    _wallpaperVideoGeneration += 1;
    return _wallpaperVideoReply();
  });
  // The video wallpaper remembered (as Atmos starts), or null: gone, moved, or not a video now.
  _page.handle('wallpaper:current-video', [ROLE.desktop], () => _wallpaperVideoReply());
  // Set as Wallpaper elsewhere in Atmos (Files', Atmos Browser's): an image
  // read here ({ name, type, bytes }) or a video remembered here ({ name, type,
  // video }), which Atmos's page makes the wallpaper as your own, as it does
  // rev/wallpaper next's. Resolves null once it has, else what went wrong.
  const _wallpaperApplies = new Map(); // id -> settle
  let _wallpaperApplyCount = 0;
  function _applyWallpaper(reply) {
    const desktop = _roles.contentsOf([ROLE.desktop])[0];
    if (!desktop) return Promise.resolve('Atmos’s desktop isn’t there to show it');
    const id = ++_wallpaperApplyCount;
    return new Promise(resolve => {
      const settle = error => { clearTimeout(timer); _wallpaperApplies.delete(id); resolve(error); };
      const timer = setTimeout(() => settle('Atmos’s desktop didn’t answer'), 30_000);
      _wallpaperApplies.set(id, settle);
      desktop.send('wallpaper:apply', id, reply);
    });
  }
  _page.handle('wallpaper:applied', [ROLE.desktop], (_event, id, error) => {
    _wallpaperApplies.get(id)?.(error == null ? null : String(error).slice(0, 300));
    return true;
  });
  // Set as Wallpaper: the file checked as Files reads it (files-host.cjs
  // wallpaper), then the wallpaper, remembered for rev/wallpaper next. A video
  // is remembered first: it plays from its place, served from what's remembered.
  async function _wallpaperFromFile(where) {
    const chosen = await files().wallpaper(where);
    const refused = code => Object.assign(new Error('not the wallpaper'), { code });
    let reply;
    if (chosen.video) {
      if (!_wallpaperSource.remember(chosen.path) || !_wallpaperSource.currentVideo()) throw refused('ENOTWALLPAPER');
      _wallpaperVideoGeneration += 1;
      reply = { name: chosen.name, type: chosen.type, video: _wallpaperVideoReply() };
    } else {
      reply = { name: chosen.name, type: chosen.type, bytes: chosen.bytes };
    }
    const error = await _applyWallpaper(reply);
    if (error) { console.warn('[files] wallpaper not set:', error); throw refused('EWALLPAPER'); }
    if (!chosen.video) _wallpaperSource.remember(chosen.path);
    return true;
  }
  // A file as the wallpaper, answered { ok, text } (the `atmos` command).
  const _wallpaperAnswer = where => _wallpaperFromFile(String(where).replace(/^~(?=\/)/, app.getPath('home'))).then(
    () => ({ ok: true, text: 'Wallpaper set' }),
    error => ({ ok: false, text: error?.code === 'ENOENT' ? 'There is no such file' : error?.code === 'EFBIG' ? 'It’s too large for the wallpaper' : 'That isn’t an image or video Atmos can use' }));
  function _registerWallpaperProtocol() {
    protocol.handle('atmos-wallpaper', async request => {
      try {
        const url = new URL(request.url);
        if (request.method !== 'GET' || url.hostname !== 'current') return new Response('Not found', { status: 404 });
        const opened = _wallpaperSource.openVideo(request.headers.get('range'));
        const headers = { ...opened.headers, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': 'atmos-app://local' };
        if (opened.status !== 200 && opened.status !== 206) return new Response(null, { status: opened.status, headers });
        // Never through a link, never waiting on a FIFO put in its place since it was checked.
        const stream = fs.createReadStream(opened.path, { start: opened.start, end: opened.end, flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK });
        return new Response(Readable.toWeb(stream), { status: opened.status, headers });
      } catch (error) {
        console.warn('[wallpaper] video request failed:', error.message);
        return new Response('Not found', { status: 404 });
      }
    });
  }

  // Set as Wallpaper on a page's image: your own, like a pasted one (no folder for rev/wallpaper next).
  // An animation comes as the video the web engine made of it (its web-host.cjs
  // wallpaperVideo): kept in user data, then remembered and played from
  // there as a video you chose is, at every start too. The one before it is
  // deleted once it shows; if it doesn't, what was remembered is again.
  async function _wallpaperFromPage(image) {
    if (image.video) {
      const before = _wallpaperSource.current();
      const kept = _wallpaperSource.keepVideo(image.name, image.bytes);
      if (!kept || !_wallpaperSource.remember(kept.path) || !_wallpaperSource.currentVideo()) {
        _wallpaperSource.remember(before);
        _wallpaperSource.pruneKept(before);
        return 'The video couldn’t be kept for the wallpaper';
      }
      _wallpaperVideoGeneration += 1;
      const error = await _applyWallpaper({ name: kept.name, type: kept.type, video: _wallpaperVideoReply() });
      if (error) _wallpaperSource.remember(before);
      _wallpaperSource.pruneKept(error ? before : kept.path);
      return error;
    }
    const error = await _applyWallpaper({ name: image.name, type: image.type, bytes: image.bytes });
    if (!error) _wallpaperSource.remember(null);
    return error;
  }
  // What an animation's see-through parts become in its video: the theme's
  // workspace colour, which the desktop window has behind its page.
  function _wallpaperBackground() {
    const desktop = _roles.contentsOf([ROLE.desktop])[0];
    const win = desktop && BrowserWindow.fromWebContents(desktop);
    return win && !win.isDestroyed() ? win.getBackgroundColor() : null;
  }

  // Whether anyone can see the wallpaper (wallpaper-visibility.cjs): a video
  // one is paused while nobody can. Told to the desktop page as it changes,
  // and in the session's log.
  let _wallpaperHiddenWhy = null;
  function _wallpaperVisibility() {
    const why = windows()
      ? wallpaperHidden({ list: windows().list(), active: windows().active(), selfPid: process.pid, area: workArea(), locked: screenLocked() })
      : (screenLocked() ? 'the screen is locked' : null);
    if (why === _wallpaperHiddenWhy) return;
    _wallpaperHiddenWhy = why;
    console.log(why ? `[wallpaper] can't be seen: ${why}` : '[wallpaper] can be seen');
    for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('wallpaper:visibility', { visible: !why, why });
  }
  _page.handle('wallpaper:visibility', [ROLE.desktop], () => ({ visible: !_wallpaperHiddenWhy, why: _wallpaperHiddenWhy }));

  return {
    fromFile: _wallpaperFromFile, answer: _wallpaperAnswer, fromPage: _wallpaperFromPage, background: _wallpaperBackground,
    visibility: _wallpaperVisibility, registerProtocol: _registerWallpaperProtocol,
  };
}

module.exports = { createWallpaperMain };
