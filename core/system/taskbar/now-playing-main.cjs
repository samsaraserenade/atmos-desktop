'use strict';
/**
 * What's playing, in the main process (moved out of main.js 25 Dec 2026, as
 * it was): the players on the session bus (core/js/core/now-playing.cjs),
 * their covers and windows, for extensions that declare "nowPlaying".
 *
 *   createNowPlayingMain({ electron, page, roles, ROLE, shell, windows, ... })
 *     shell(), windows(), panelWindows()   main.js's own, as they are now
 *     closePopupOf(contents)               a slot's small panel, if that's whose page asks
 *   → { may(entry), stop() }
 */
const fs = require('fs');
const { createNowPlaying } = require('../../js/core/now-playing.cjs');
const { createExtensionFetch } = require('../../js/core/extension-fetch.cjs');
const { refOf } = require('../../js/core/extension-dependencies.cjs');
const { normalizePermissions } = require('../../js/core/extension-permissions.cjs');

function createNowPlayingMain({
  electron, page: _page, roles: _roles, ROLE, isAppUrl: _isAppUrl, shell: _shell, windows: _windows, panelWindows: _panelWindows,
  panelWindowSpecs: _panelWindowSpecs, framedEntries: _framedEntries, askingExtension: _askingExtension, closePopupOf,
}) {
  const { BrowserWindow, nativeImage, webContents } = electron;

  // ── What's playing (now-playing.cjs; atmos.nowPlaying, SDK 1.27) ─────────────
  // For extensions declaring "nowPlaying", and watched only while one runs.
  const _mayNowPlaying = entry => { try { return normalizePermissions(entry.manifest?.permissions).nowPlaying === true; } catch { return false; } };
  let _nowPlayingStore = null;
  /** The window of Atmos's that's playing (its own pages all say "Atmos" on the bus): its panel's window id and label. */
  let _ownPlayingWindow = null;
  function _ownPlaying() {
    const audible = webContents.getAllWebContents().find(contents => { try { return contents.isCurrentlyAudible(); } catch { return false; } });
    if (audible) {
      const win = audible.getOwnerBrowserWindow?.() || BrowserWindow.fromWebContents(audible.hostWebContents || audible);
      const record = win && !win.isDestroyed() ? _roles.ofContents(win.webContents, _isAppUrl) : null;
      const spec = record?.panel ? _panelWindowSpecs().get(record.panel) : null;
      _ownPlayingWindow = spec ? { id: record.panel, label: spec.label } : null;
    }
    return _ownPlayingWindow;
  }
  // A cover: a picture file the player wrote (Chromium's are), or an https address (Spotify's), small and as a JPEG.
  // Anything else is no cover. Fetched with no cookies, never from this computer or the local network (extension-fetch.cjs).
  const _covers = new Map();
  let _coverFetch = null;
  async function _playingCover(url) {
    let bytes = null, key = url;
    if (url.startsWith('file:///')) {
      const file = require('url').fileURLToPath(url), stat = await fs.promises.stat(file);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
      key = `${url} ${stat.mtimeMs}`;
      if (!_covers.has(key)) bytes = await fs.promises.readFile(file);
    } else if (url.startsWith('https://')) {
      if (!_covers.has(key)) {
        _coverFetch ||= createExtensionFetch({ userAgent: 'Atmos', limits: { maxResponseBytes: 4 * 1024 * 1024, timeoutMs: 6000 } });
        const answer = await _coverFetch.fetch('atmos:cover', ['*'], { url, method: 'GET', headers: [['accept', 'image/jpeg,image/png']] });
        if (answer.status !== 200) return null;
        bytes = Buffer.from(answer.body);
      }
    } else return null;
    if (bytes) {
      let image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) _covers.set(key, null);
      else {
        const { width, height } = image.getSize();
        if (Math.max(width, height) > 256) image = image.resize(width >= height ? { width: 256, quality: 'good' } : { height: 256, quality: 'good' });
        _covers.set(key, `data:image/jpeg;base64,${image.toJPEG(86).toString('base64')}`);
      }
      if (_covers.size > 12) _covers.delete(_covers.keys().next().value);
    }
    return _covers.get(key) ?? null;
  }
  const _nowPlaying = () => (_nowPlayingStore ??= createNowPlaying({
    cover: _playingCover,
    nameFor: (player, pid) => {
      if (pid !== process.pid) return null;
      const own = player.playing ? _ownPlaying() : _ownPlayingWindow;
      return own?.label || 'Atmos';
    },
    tell: players => {
      for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.background, ROLE.panel])) {
        const record = _roles.ofContents(contents, _isAppUrl);
        if (record && (record.extensions === '*' || _framedEntries().some(entry => record.extensions.has(refOf(entry)) && _mayNowPlaying(entry)))) contents.send('now-playing', players);
      }
    },
  }));
  /** A player's window brought forward: its program's, by the process on the bus or one above it. */
  function _openPlayer(id) {
    const pid = _nowPlaying().pidOf(id);
    if (!pid) return false;
    if (pid === process.pid) return _ownPlayingWindow && _panelWindows() ? !!_panelWindows().open(_ownPlayingWindow.id) : _shell()?.raiseDesktop() ?? false;
    const list = (_windows()?.list() || []).filter(item => item.kind === 'native');
    for (let at = pid, depth = 0; at > 1 && depth < 6; depth += 1) {
      const window = list.find(item => item.pid === at);
      if (window) return window.address === _windows().active() ? true : !!_shell()?.taskbarClick(window.address);
      try { at = Number(/^PPid:\s*(\d+)/m.exec(fs.readFileSync(`/proc/${at}/status`, 'utf8'))?.[1]) || 0; } catch { return false; }
    }
    return false;
  }
  _page.handle('extensions:now-playing', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, op, player, value) => {
    const entry = _askingExtension(event, kind, id);
    if (!entry || !_mayNowPlaying(entry)) return null;
    const store = _nowPlaying();
    store.setOn(true);
    if (op === 'players') return store.players();
    if (typeof player !== 'string') return false;
    if (op !== 'open') return store.control(player, op, value);
    closePopupOf(event.sender);
    return _openPlayer(player);
  });

  return { may: _mayNowPlaying, stop: () => { _nowPlayingStore?.setOn(false); } };
}

module.exports = { createNowPlayingMain };
