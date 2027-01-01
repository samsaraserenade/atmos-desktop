'use strict';
/**
 * How windows look and where they may go, told to Atmos's compositor: the
 * work area and the taskbar's kept space, blur, shadow, corners, the title
 * bars' style, and Atmos's own windows squared while maximised or snapped.
 *
 * Each is said on a change only; shadow and corners again after a config
 * reload (reloaded(): the compositor's Lua starts afresh and forgets them).
 * main.js says when, and gives it what it reads: `screen()`, `windows()` (the
 * window model), `panels()` (the panel windows' host), `isShell()`,
 * `readAutohide()`, `edgeLight()` ({ on, style }), `tones()` (the wallpaper's
 * colours, or null) and `tellDesktopSquare(panel, square, maximised)`.
 */
const { lua: hyprLua, TASKBAR_HEIGHT } = require('../windows/hypr.cjs');
const { SNAP_ZONES, snapRect } = require('../shell/shell-windows.cjs');
const { edgeLightLook } = require('./edge-light-presets.cjs');

const near = (a, b) => Math.abs(a - b) <= 2;
const within = (value, most) => Math.max(0, Math.min(most, Math.round(Number(value) || 0)));

function createWindowLook({ hyprEval, screen, windows, panels, isShell, readAutohide, edgeLight, tones, still = () => false, tellDesktopSquare }) {
  // Whether the taskbar hides itself, as saved in display.conf: read once, then kept as Settings changes it
  // (autohideSaved). 18 Nov: workArea read the file each time it was asked, up to 20 times a second in an effect.
  let hides = null;
  let blurTold = null, cornersTold = null, barsTold = '', shadowTold = null, shadeTold = null;
  let shadowWanted = null;              // { roles, apps }, as last asked for
  const squareTold = new Map();         // address -> what its page was last told

  function autohide() {
    if (hides === null) { try { hides = readAutohide(); } catch { hides = false; } } // not the session: never hides
    return hides;
  }
  /** The main screen above the taskbar (all of it while it hides itself): panel windows open in it, maximised ones fill it. A `window` on another screen: that one. */
  function workArea(window = null) {
    const now = screen();
    const other = window && now?.others?.find(item => item.id === window.monitor);
    if (other) return { x: other.x, y: other.y, width: other.width, height: other.height };
    return now
      ? { x: 0, y: 0, width: now.width, height: Math.max(240, now.height - (autohide() ? 0 : TASKBAR_HEIGHT)) }
      : { x: 0, y: 0, width: 1600, height: 900 };
  }
  /** The compositor told the work area (maximised windows follow it). */
  function tellWorkArea() {
    if (screen()) void hyprEval(hyprLua.workArea(workArea())).catch(() => {});
  }
  /** …and its kept space, the taskbar's: as Atmos starts too, for an Atmos that ended with more kept. */
  function tellKeptSpace() {
    void hyprEval(hyprLua.reserved(autohide())).then(answer => {
      if (answer !== 'ok') console.warn('[shell] Hyprland refused the kept space:', answer);
    }, error => console.warn('[shell] Hyprland refused the kept space:', error.message)).then(tellWorkArea);
  }

  /** Appearance's interface blur: the glass of the taskbar and panel windows. */
  function tellBlur(px) {
    const value = within(px, 60);
    if (!isShell() || value === blurTold) return;
    blurTold = value;
    void hyprEval(hyprLua.blur(value)).catch(() => {});
  }
  /** Every window's corners (Settings → Appearance → Style: the theme's; hyprland.lua atmosCorners). */
  function tellCorners(px, { again = false } = {}) {
    const value = within(px, 24);
    if (!isShell() || (value === cornersTold && !again)) return;
    cornersTold = value;
    void hyprEval(hyprLua.corners(value)).catch(() => { cornersTold = null; });
  }
  /**
   * Backdrop Shadow where Settings put it (surfaces.js): the shell's windows by role, every other window
   * ('windows'), apps' by window class (hyprland.lua atmosShadow draws it).
   */
  function tellShadow(roles, apps = [], { again = false } = {}) {
    if (!isShell() || !Array.isArray(roles)) return;
    shadowWanted = { roles, apps: Array.isArray(apps) ? apps : [] };
    const lua = hyprLua.shadow(roles, shadowWanted.apps);
    if (lua === shadowTold && !again) return;
    shadowTold = lua;
    void hyprEval(lua).catch(() => { shadowTold = null; });
  }
  /** How dark that shadow is: Light mode's softer. */
  function tellShade(scheme, { again = false } = {}) {
    const light = scheme === 'light';
    if (!isShell() || (light === shadeTold && !again)) return;
    shadeTold = light;
    void hyprEval(hyprLua.shadowShade(light)).catch(() => { shadeTold = null; });
  }
  /**
   * The title bars the compositor puts on apps' windows (hl.atmos.style): the theme's ink and surface, the
   * interface's opacity, the glass solid or the theme black, the font, and the edge light in its style.
   */
  function tellBars(appearance) {
    if (!isShell() || !appearance) return;
    let lua;
    try {
      const { ink, surface } = appearance.tokens, light = edgeLight();
      lua = hyprLua.barStyle({
        ink, surface, opacity: appearance.shellOpacity, solid: appearance.shellOpacity >= 1, black: appearance.theme === 'amoled',
        light: light.on, lightLook: edgeLightLook(light.style, { ink, accent: appearance.accent, tones: tones() }), font: appearance.font, still: still(),
      });
    } catch { return; }
    if (lua === barsTold) return;
    barsTold = lua;
    void hyprEval(lua).catch(() => { barsTold = ''; });
  }

  /**
   * Atmos's own app windows square their corners while maximised, snapped or fullscreen, as hyprland.lua squares
   * the others (atmosMax.square). Read from the window model: its place is the work area's, or a snap zone's.
   */
  function tellSquare() {
    const model = windows(), host = panels();
    if (!model || !host) return;
    const present = new Set();
    for (const window of model.list()) {
      if (window.kind !== 'panel' || !window.panel || !Array.isArray(window.at) || !Array.isArray(window.size)) continue;
      present.add(window.address);
      const area = workArea(window);
      const parts = SNAP_ZONES.map(zone => snapRect(zone, area)).filter(Boolean);
      const fills = part => near(part.x, window.at[0]) && near(part.y, window.at[1]) && near(part.width, window.size[0]) && near(part.height, window.size[1]);
      const maximised = fills(area);
      // Fullscreen, left another way (a key): its title bar back.
      host.settle?.(window.panel, { fullscreen: window.fullscreen === 2 });
      const square = window.fullscreen !== 0 || parts.some(fills);
      // Its page draws its edge but for a maximised window (panel.css), and its corners as the compositor's.
      const said = `${square} ${maximised}`;
      if (squareTold.get(window.address) === said) continue;
      const page = host.pageOf(window.panel);
      if (!page) continue;
      squareTold.set(window.address, said);
      // Settings' window is the desktop page's child: that page draws its corners.
      if (page.adopted) tellDesktopSquare(window.panel, square, maximised);
      else if (!page.contents.isDestroyed()) page.contents.send('panel-window:square', square, maximised);
    }
    for (const address of squareTold.keys()) if (!present.has(address)) squareTold.delete(address);
  }

  return {
    workArea, tellWorkArea, tellKeptSpace, tellBlur, tellCorners, tellShadow, tellShade, tellBars, tellSquare,
    get blur() { return blurTold; },
    /** The taskbar's hiding changed in Settings, and saved. */
    autohideSaved(on) { hides = on; tellWorkArea(); },
    /** The compositor's config was read again: what it forgot. */
    reloaded() {
      tellShadow(shadowWanted?.roles, shadowWanted?.apps, { again: true });
      if (shadeTold) tellShade('light', { again: true });
      if (cornersTold !== null) tellCorners(cornersTold, { again: true });
    },
  };
}

module.exports = { createWindowLook };
