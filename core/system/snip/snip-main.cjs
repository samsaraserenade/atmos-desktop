'use strict';
/**
 * The snipping tool in the main process (moved out of main.js 29 Dec 2026,
 * as it was): a screenshot taken, the overlay it's chosen on, and the picture
 * just taken above your windows. The steps of one are core/system/snip/snip.cjs;
 * the overlay's page is core/pages/snip.js, the picture's shot.js.
 *
 *   createSnipMain({ electron, page, ROLE, shell, runProgram, hyprEval, capture })
 *     page, ROLE             the gate every channel is registered through
 *     shell()                the shell's windows, as they are now, or null
 *     runProgram, hyprEval   main.js's own
 *     capture                { begin(), end() }: what a taskbar box keeps out of pictures, off it before the screen is taken (taskbar-main.cjs)
 *   → { takeScreenshot }     for the compositor's keys (atmos-control snip…)
 */
const fs = require('fs');
const { createSnip, parsePpm } = require('./snip.cjs');
const { cropRgb, encodePngOnWorkers } = require('./png-encode.cjs');
const { HYPRCTL, lua: hyprLua } = require('../windows/hypr.cjs');

function createSnipMain({ electron, page: _page, ROLE, shell: _shell, runProgram: _runProgram, hyprEval: _hyprEval, capture: _capture }) {
  const { app, BrowserWindow, nativeImage } = electron;

  // The snipping tool (snip.cjs), in the Atmos session on Linux: the
  // compositor's keys (atmos-control snip…) and rev/screenshot. Atmos's own:
  // the page gets a thumbnail to show and, for its viewer, the picture of a
  // screenshot it was just told about, by id; never a path, and nothing for
  // plugins, frames or web pages.
  let _snip = null;
  const _screenshots = new Map(); // id -> file, the last 20
  let _screenshotId = 0;

  // The snipping tool's overlay (the shell's "Atmos Snip" window, pages/snip.js): the frozen frame sent to it,
  // shown once it says it's drawn, and the choice it sends back (in the screen's points), or none.
  let _snipPick = null; // { token, resolve, timer }
  let _snipToken = 0;
  const _snipOverlay = {
    available: () => !!_shell()?.openSnip,
    // Its window made with the first snip of a login, while the screen is being taken, and kept.
    open: () => void _shell()?.openSnip(),
    pick: async ({ frame, rects, mode, scale, screen }) => {
      const contents = await _snipPageReady();
      if (!contents) return null;
      return new Promise(resolve => {
        if (_snipPick) { clearTimeout(_snipPick.timer); _snipPick.resolve(null); }
        const token = ++_snipToken;
        // Not drawn within 4 s (its page gone): given up, nothing chosen.
        const timer = setTimeout(() => { if (_snipPick?.token === token) _snipDone(token, null); }, 4000);
        _snipPick = { token, resolve, timer, drawn: false, screen };
        contents.send('snip:frame', { token, mode, scale, width: frame.width, height: frame.height, rgb: frame.rgb, rects });
      });
    },
  };
  let _snipPage = null; // the snip's page, once it listens
  _page.handle('snip:ready', [ROLE.shell], event => { _snipPage = event.sender; return true; });
  // The picture just taken, above your windows (pages/shot.js), or null: { id }. Its page says once it's drawn, looked at, or gone.
  let _shot = null;
  async function _showShot(shot) {
    if (!_shell()?.openSnip) return false;
    _shot = { id: shot.id };
    _shell().openSnip();
    const contents = await _snipPageReady();
    if (_shot?.id !== shot.id) return true; // another snip meanwhile
    if (!contents) { _shot = null; return false; }
    contents.send('snip:shot', shot);
    return true;
  }
  _page.handle('snip:shot', [ROLE.shell], (_event, id, what, width, height) => {
    if (!_shot || _shot.id !== id) return false;
    if (what === 'card') return _shell()?.showShot({ width, height }) ?? false;
    if (what === 'view') return _shell()?.showSnip() ?? false;
    const hidden = _shell()?.hideShot() ?? false;
    if (what === 'gone') _shot = null;
    return hidden; // 'away': its viewer is coming
  });
  /** The last picture's card away before the screen's taken again, and off it: a frame or two. */
  async function _endShot() {
    if (!_shot) return;
    _shot = null;
    _shell()?.snipContents()?.send('snip:shot', null);
    if (_shell()?.hideShot()) await new Promise(resolve => setTimeout(resolve, 50));
  }
  // The snip's page once it listens and Hyprland lists its window; null if that takes over 4 s.
  async function _snipPageReady() {
    for (const until = Date.now() + 4000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 10))) {
      const contents = _shell()?.snipContents();
      if (contents && _snipPage === contents && _shell().snipReady()) return contents;
    }
    console.warn(`[shell] the snip\u2019s window wasn\u2019t ready in 4 s`);
    return null;
  }
  function _snipDone(token, rect) {
    if (!_snipPick || _snipPick.token !== token) return false;
    const { resolve, timer } = _snipPick;
    _snipPick = null;
    clearTimeout(timer);
    const n = value => Number(value);
    const ok = rect && typeof rect === 'object' && [rect.x, rect.y, rect.width, rect.height].every(value => Number.isFinite(n(value)) && Math.abs(n(value)) < 100000) && n(rect.width) >= 1 && n(rect.height) >= 1;
    _shell()?.hideSnip();
    resolve(ok ? { x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) } : null);
    return true;
  }
  _page.handle('snip:drawn', [ROLE.shell], (_event, token) => {
    if (!_snipPick || _snipPick.token !== token || _snipPick.drawn) return false;
    _snipPick.drawn = true;
    clearTimeout(_snipPick.timer);
    _shell()?.showSnip(_snipPick.screen);
    return true;
  });
  _page.handle('snip:pick', [ROLE.shell], (_event, token, rect) => _snipDone(token, rect));
  /** With several screens, the one you're on (hyprctl's), else null: grim would take them all as one picture. */
  async function _screenHere() {
    if (!_shell()?.state().screen?.others?.length) return null;
    try { return JSON.parse((await _runProgram(HYPRCTL, ['monitors', '-j'])).stdout).find(monitor => monitor.focused) || null; } catch { return null; }
  }
  /** grim's capture of a screen (`name`; none: the only one) as raw pixels (PPM): { width, height, rgb }, or null. */
  function _grabScreen(name = null) {
    return new Promise(resolve => {
      const { spawn } = require('child_process');
      let child;
      try { child = spawn('/usr/bin/grim', [...(name ? ['-o', name] : []), '-t', 'ppm', '-'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
      catch { resolve(null); return; }
      const parts = [];
      let size = 0;
      child.stdout.on('data', chunk => { size += chunk.length; if (size <= 256 * 1024 * 1024) parts.push(chunk); });
      child.on('error', () => resolve(null));
      child.on('close', code => resolve(code === 0 ? parsePpm(Buffer.concat(parts)) : null));
    });
  }
  // The crop's PNG, made on worker threads (png-encode.cjs): on the clipboard only once it's made, and never held here.
  async function _encodeCrop(frame, rect) {
    try { return await encodePngOnWorkers(cropRgb(frame, rect), rect.width, rect.height); }
    catch (error) { throw new Error(`the screenshot couldn\u2019t be encoded: ${error?.message || error}`); }
  }

  function _screenshotter() {
    if (_snip) return _snip;
    const { spawn } = require('child_process');
    _snip = createSnip({
      // The session's own overlay: one capture, raw, chosen from on Atmos's window.
      here: _screenHere,
      // A notification on screen is in the picture, and stays: the overlay shows the same.
      grab: async name => { await _capture.begin(); try { return await _grabScreen(name); } finally { _capture.end(); } },
      overlay: _snipOverlay,
      encodeCrop: _encodeCrop,
      write: (file, bytes) => fs.promises.writeFile(file, bytes),
      home: app.getPath('home'),
      run: _runProgram,
      // Hyprland paints software cursors into the screen: hidden for a capture. On the request socket (18 Nov), not a
      // hyprctl process: showing it again comes between the frame taken and the overlay shown.
      cursor: visible => _hyprEval(hyprLua.cursorVisible(visible === true)).catch(() => null),
      exists: file => fs.existsSync(file),
      mkdir: dir => fs.mkdirSync(dir, { recursive: true }),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
      // wl-copy stays behind to hand the picture over; its first process ends once it has it.
      copy: file => new Promise((resolve, reject) => {
        const input = fs.openSync(file, 'r');
        // The picture's descriptor is closed however it ends (wl-copy missing too).
        let open = true;
        const close = () => { if (open) { open = false; try { fs.closeSync(input); } catch { /* gone */ } } };
        try {
          const child = spawn('/usr/bin/wl-copy', ['-t', 'image/png'], { stdio: [input, 'ignore', 'ignore'] });
          child.on('error', error => { close(); reject(error); });
          child.on('exit', code => { close(); code === 0 ? resolve() : reject(new Error(`wl-copy ${code}`)); });
        } catch (error) {
          close();
          reject(error);
        }
      }),
    });
    return _snip;
  }

  /** Take one (region, window or screen), then its picture above your windows; without the shell's windows, a toast in the page. */
  async function _takeScreenshot(win, mode, { cursorHidden = false } = {}) {
    const send = (...args) => { if (!win.isDestroyed()) win.webContents.send(...args); };
    const began = performance.now();
    try {
      await _endShot();
      const result = await _screenshotter().capture(mode, { cursorHidden });
      if (result.cancelled) return result;
      const id = ++_screenshotId;
      _screenshots.set(id, result.file);
      if (_screenshots.size > 20) _screenshots.delete(_screenshots.keys().next().value);
      const image = nativeImage.createFromPath(result.file);
      const { width, height } = image.getSize();
      const thumbScale = Math.min(1, 720 / width, 440 / height);
      const thumb = image.resize({ width: Math.max(1, Math.round(width * thumbScale)), height: Math.max(1, Math.round(height * thumbScale)), quality: 'best' }).toDataURL();
      const shot = { id, name: result.name, width, height, thumb };
      if (!(await _showShot(shot))) send('snip:done', shot);
      return { ok: true, name: result.name };
    } catch (error) {
      send('snip:error', String(error?.message || error));
      return { ok: false, error: String(error?.message || error) };
    } finally {
      console.log(`[snip] ${mode} over in ${Math.round(performance.now() - began)} ms`);
    }
  }

  _page.handle('snip:run', [ROLE.desktop], (event, mode) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win ? _takeScreenshot(win, ['region', 'window', 'screen'].includes(mode) ? mode : 'region') : { ok: false };
  });
  // The picture itself, for Atmos's viewer (Open): only one of the last few taken.
  _page.handle('snip:image', [ROLE.desktop, ROLE.shell], (_event, id) => {
    const file = _screenshots.get(Number(id));
    try { return file ? fs.readFileSync(file) : null; } catch { return null; }
  });

  return { takeScreenshot: _takeScreenshot };
}

module.exports = { createSnipMain };
