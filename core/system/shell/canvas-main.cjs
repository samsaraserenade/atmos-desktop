'use strict';
/**
 * The desktop as a canvas in the main process (moved out of main.js 29 Dec
 * 2026, as it was): moving it and zooming it from the desktop page
 * (core/js/core/canvas-pan.js), its right-click menu and Show desktop. The
 * compositor does each; this asks it.
 *
 *   createCanvasMain({ page, ROLE, shellMode, hyprEval, display })
 *     page, ROLE              the gate every channel is registered through
 *     shellMode(), display()  main.js's own, as they are now
 *     hyprEval(lua)           asked of Hyprland once, never again by hyprctl
 */
const { lua: hyprLua } = require('../../js/core/hypr.cjs');

function createCanvasMain({ page: _page, ROLE, shellMode: _shellMode, hyprEval: _hyprEval, display: _display }) {
  // The desktop as a canvas: the desktop page's press on
  // its bare background, still held. On Hyprland's request socket, not a hyprctl process: the sooner the compositor has it,
  // the less of the drag it misses. Fixed text; nothing of the page's goes in. _hyprEval, not _hyprEvalOften (18 Nov):
  // a zoom step or Show desktop (a toggle) Hyprland was sent and was slow to answer is never run a second time by hyprctl.
  // Its wheel there: zoomed out (down) or back in (up), around the pointer (the compositor's src/atmos/zoom.cpp takes the wheel from then on).
  _page.handle('canvas:zoom', [ROLE.desktop], async (_event, steps) => {
    if (!_shellMode() || !Number.isFinite(Number(steps)) || Number(steps) === 0) return false;
    try { await _hyprEval(hyprLua.canvasZoom(Number(steps))); return true; } catch { return false; }
  });
  _page.handle('canvas:grab', [ROLE.desktop], async () => {
    if (!_shellMode()) return false;
    try { await _hyprEval(hyprLua.canvasGrab()); return true; } catch { return false; }
  });
  // The desktop's right-click menu (js/core/desktop-menu.js): what its keys do, asked by a word of a few. "available": whether this is the session
  // (elsewhere the menu has none of them). Fixed text to Hyprland; nothing of the page's goes in.
  // The taskbar's Show desktop strip (taskbar.js) asks the same, as Super+D does.
  _page.handle('desktop:do', [ROLE.desktop, ROLE.shell], async (_event, word) => {
    if (!_shellMode()) return false;
    if (word === 'available') return true;
    if (word === 'grid') return _display().windowGrid() > 0;
    if (word === 'grid-on' || word === 'grid-off') { await _display().setWindowGrid(word === 'grid-on' ? true : 0); return true; }
    const lua = word === 'fit' ? hyprLua.canvasFit() : word === 'show-desktop' ? hyprLua.showDesktop() : null;
    if (!lua) return false;
    try { await _hyprEval(lua); return true; } catch { return false; }
  });
}

module.exports = { createCanvasMain };
