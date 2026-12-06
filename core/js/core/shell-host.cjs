'use strict';
/**
 * The shell's windows in the Atmos session on Hyprland: the taskbar, the
 * command bar (and, next, Alt+Tab) as windows of their own, pinned over every
 * other, and Atmos's desktop window an ordinary one over the whole screen
 * beneath them, so native apps stack with it and its wallpaper shows through
 * the taskbar.
 *
 * The main process makes them (role `shell`: they speak for no extension and
 * call only the channels the shell needs), and keeps them where they belong
 * by following the window model (windows.cjs): each shell window floating,
 * pinned and at its place; the desktop window floating over the whole
 * screen, beneath the taskbar (back after a page leaves fullscreen); the taskbar off the screen
 * while a fullscreen window has the keyboard, at its edge while auto-hidden,
 * grown upwards while a tray popover is open. Hyprland's rules
 * (linux/hyprland.lua) float them as each window maps; what they missed
 * (an older hyprland.lua) is put right here. The pin is only here: a rule
 * goes by title, which any app can take. Every change goes through
 * hypr.cjs's Lua, by address.
 */
const { lua } = require('./hypr.cjs');
const { SHELL_TITLES, PINNED_SURFACES, DESKTOP_TITLE, TASKBAR_HEIGHT, MINIMISED, BAR_SIZE, SNAP_ZONES, taskbarPlace, barPlace, switcherPlace, flyoutPlace, snapPreviewPlace, snapLayoutsPlace, snipPlace, effectsPlace, inspectorPlace, taskbarClick } = require('./shell-windows.cjs');

const SAME_COMMAND_MS = 600; // what was just asked of a window isn't asked again before Hyprland can show it
/** The layouts flyout stays this long once the pointer has left both it and the maximise button (on its way from one to the other). */
const SNAP_LAYOUTS_LINGER_MS = 400;
/** A monitor back: this long for Hyprland to set its mode and hand its workspaces back before the shell's windows are looked at. */
const MONITOR_SETTLE_MS = 1500;

function createShellHost({ BrowserWindow, roles, ROLE, preload, fontDefaults = () => ({}), hyprEval, readScreen, model, workArea = null, selfPid = process.pid, warn = console.warn, log = console.log, setTimer = setTimeout, clearTimer = clearTimeout, onFailure = () => {}, onFlyoutGone = () => {}, onBarJoin = () => {} }) {
  const windows = new Map();   // surface -> BrowserWindow
  const asked = new Map();     // `${address} ${kind}` -> { what, at }: the last of each kind asked of a window (place, float, pin…)
  const minimisedFrom = new Map(); // address -> workspace id it was minimised from
  const state = { autohide: false, revealed: false, fullscreen: false, grow: 0, fill: false };
  let taskbarUnblurred = false; // told Hyprland not to blur its window (the shutdown animation: all of it's clear)
  const bar = { shown: false, keyboard: false, previous: null, height: BAR_SIZE.height, standing: 0, tall: 0 }; // the command bar's window; whether it's open for typing; the window that had the keyboard before it; how tall its page draws
  let switcherShown = false;                   // Alt+Tab's (and Task View's) window
  let switcherPrevious = null;                 // the window that had the keyboard before Task View
  let switcherSize = { width: 160, height: 160 }; // what its page draws
  // A flyout's window: a taskbar flyout ('taskbar', above its button, `anchor` and `align`), or an Atmos window's snap
  // layouts ('snap', below its maximise button, `at`; `snapFor` the window, the pointer over the button or the flyout).
  const flyout = { shown: false, kind: 'taskbar', previous: null, anchor: 0, align: 'right', at: { x: 0, y: 0 }, width: 240, height: 120, snapFor: null, overButton: false, overFlyout: false };
  // A shell popup with the keyboard (the command bar opened for typing, a
  // taskbar flyout): while one is open the keyboard doesn't follow the mouse
  // (hyprland.lua atmosShell.barOpen), or the pointer still over the taskbar
  // took it back from a flyout as it opened and the flyout closed (October
  // 2026, the volume); put back only once none is open, whichever closes first. The inspector too: the pointer
  // leaving it for the thing it's changing mustn't put it away.
  const holdsKeyboard = () => (bar.shown && bar.keyboard === true) || (flyout.shown && flyout.kind === 'taskbar') || inspector.shown;
  const keyboardHeldLua = () => lua.barOpen(holdsKeyboard());
  let lingering = null;
  const snap = { zone: null, last: null }; // the snap preview: the zone shown (or null), where it last was
  const snip = { shown: false, previous: null }; // the snipping tool's overlay; the window that had the keyboard before it
  // The inspector's window (the desktop page's own): shown beside the point clicked; the window that had the keyboard.
  const inspector = { shown: false, at: { x: 0, y: 0 }, width: 320, height: 240, previous: null };
  let screen = null;
  let quitting = false;

  /** A shell window failed (its page crashed or didn't load, or it couldn't be made): said once. */
  let failedOnce = false;
  function failed(surface, why) {
    if (quitting || failedOnce) return;
    failedOnce = true;
    warn(`[shell] ${surface}: ${why}`);
    onFailure(surface, why);
  }

  function create(surface) {
    try {
      return make(surface);
    } catch (error) {
      failed(surface, `its window couldn't be made (${error.message})`);
      return null;
    }
  }

  function make(surface) {
    // At its size from the start: a window Hyprland resizes after it maps
    // shows the frame drawn at the old size until the page next changes.
    const target = targetFor(surface);
    const geometry = target ? { width: target.width, height: target.height } : surface === 'taskbar' ? { width: 1200, height: TASKBAR_HEIGHT } : surface === 'bar' ? { width: BAR_SIZE.width, height: BAR_SIZE.height } : { width: 240, height: 160 };
    const win = new BrowserWindow({
      ...geometry,
      title: SHELL_TITLES[surface],
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: true, skipTaskbar: true,
      webPreferences: {
        preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, defaultFontFamily: fontDefaults(),
        // The snap preview is drawn the moment it comes on the screen (a drag waits for nothing).
        // The snipping tool's overlay too: it draws its frozen frame while still below the screen.
        ...(surface === 'snap' || surface === 'snip' ? { backgroundThrottling: false } : {}),
      },
    });
    win.on('page-title-updated', event => event.preventDefault());
    // Its page gone or not loaded: the shell's windows give way to the taskbar in Atmos's window (main.js, shell-guard.cjs).
    win.webContents.on('render-process-gone', (_event, details) => {
      if (details?.reason !== 'clean-exit') failed(surface, `its page stopped (${details?.reason || 'unknown'}, exit ${details?.exitCode ?? '?'})`);
    });
    win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) failed(surface, `its page didn't load (${description || code})`);
    });
    roles.assign(win.webContents, { role: ROLE.shell, extensions: [] });
    void win.loadURL(`atmos-app://local/shell.html?surface=${surface}`);
    windows.set(surface, win);
    fixSize(surface, geometry);
    win.on('closed', () => {
      if (windows.get(surface) === win) windows.delete(surface);
      // A shell window gone (a crash): another in a moment.
      if (!quitting) setTimer(() => { if (!quitting && !windows.has(surface)) create(surface); }, 1000);
    });
    return win;
  }

  /**
   * A shell window's least and greatest size, both its size now: Hyprland
   * treats a window whose minimum and maximum are the same as fixed, so no
   * drag at its edge (nor Super and a right drag) resizes it, and none can
   * squeeze it to nothing (a drag up from the taskbar's corner did, 8
   * October, and Chromium ends Atmos on an empty window). Set before Atmos
   * asks Hyprland for a new size: Hyprland's own placing isn't held to them,
   * Chromium's drawing is.
   */
  function fixSize(surface, size) {
    const win = windows.get(surface);
    if (!win || win.isDestroyed() || !size) return;
    const width = Math.max(1, Math.round(size.width)), height = Math.max(1, Math.round(size.height));
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const [minWidth, minHeight] = win.getMinimumSize();
    const [maxWidth, maxHeight] = win.getMaximumSize();
    if (minWidth === width && minHeight === height && maxWidth === width && maxHeight === height) return;
    // Unbounded for a moment, so the minimum is never above the maximum (or the other way round).
    win.setMaximumSize(0, 0);
    win.setMinimumSize(width, height);
    win.setMaximumSize(width, height);
  }

  /** Ask Hyprland once, not again for a moment (the window model catches up after). */
  function ask(address, what, text) {
    // Only the same thing again: a different place asked meanwhile (taller,
    // then back) is asked at once (a popover opened and closed quickly left
    // the taskbar tall, 8 October).
    const key = `${address} ${what.split(' ')[0]}`;
    const now = Date.now();
    const last = asked.get(key);
    if (last && last.what === what && now - last.at < SAME_COMMAND_MS) {
      // Held back, not dropped: looked at again once it may be asked again,
      // with the windows read afresh (something else, hyprland.lua's
      // fullscreen hide, may have moved it since; 9 October: a shell window
      // stayed away when its putting back was held here and nothing came after).
      if (!recheck.has(key)) {
        recheck.add(key);
        setTimer(() => { recheck.delete(key); void Promise.resolve(model.resync?.()).catch(() => {}).then(() => arrange()); }, SAME_COMMAND_MS - (now - last.at) + 50);
      }
      return false;
    }
    asked.set(key, { what, at: now });
    void hyprEval(text).catch(error => warn(`[shell] ${what} failed: ${error.message}`));
    return true;
  }
  const recheck = new Set(); // asks held back, to look at again
  /** Lua for Hyprland, its refusal said in the log as what it was for (18 Nov: some went unwaited, an unhandled rejection). */
  const tell = (text, what) => void hyprEval(text).catch(error => warn(`[shell] ${what} failed: ${error.message}`));

  const ours = window => window.kind === 'atmos' && window.pid === selfPid;
  const surfaceOf = window => Object.keys(SHELL_TITLES).find(surface => SHELL_TITLES[surface] === window.title) || null;

  function targetFor(surface) {
    if (!screen) return null;
    if (surface === 'taskbar') return taskbarPlace(screen, state);
    const taskbarShown = !state.autohide && !state.fullscreen;
    if (surface === 'bar') return barPlace(screen, { shown: bar.shown, height: bar.height });
    if (surface === 'switcher') return switcherPlace(screen, { shown: switcherShown, ...switcherSize });
    if (surface === 'flyout') return flyout.kind === 'snap' ? snapLayoutsPlace(screen, { ...flyout, anchor: flyout.at }) : flyoutPlace(screen, { ...flyout, taskbarShown });
    if (surface === 'snip') return snipPlace(screen, snip);
    if (surface === 'snap') return snapPreviewPlace(screen, { zone: snap.zone, area: currentArea(), last: snap.last });
    // Extensions' effects (the desktop page's own window, open while one runs): away under a fullscreen window.
    if (surface === 'effects') return effectsPlace(screen, { shown: true, fullscreen: state.fullscreen, area: currentArea() });
    if (surface === 'inspector') return inspectorPlace(screen, inspector);
    return null;
  }

  /** The work area (main's), else the screen above the taskbar. */
  function currentArea() {
    const given = typeof workArea === 'function' ? workArea() : null;
    if (given && given.width > 0 && given.height > 0) return given;
    return screen ? { x: 0, y: 0, width: screen.width, height: Math.max(1, screen.height - (state.autohide ? 0 : TASKBAR_HEIGHT)) } : null;
  }

  // The launcher standing on the taskbar (auto-hide off): how wide, or null. The taskbar draws no edge under it, so
  // the two read as one piece of the shell (js/shell/taskbar.js, css/shell.css).
  let joinSaid;
  function tellJoin() {
    const joined = bar.shown && !state.autohide && !state.fullscreen && windows.has('bar') && !!screen;
    // Its height too (what it shows above the taskbar), for the edge light along both (main.js onBarJoin).
    const join = joined ? { width: bar.standing, height: bar.tall || 0 } : null;
    const said = JSON.stringify(join);
    if (said === joinSaid) return;
    joinSaid = said;
    onBarJoin(join);
  }

  function arrange(list = model.list()) {
    const active = list.find(window => window.active) || null;
    const fullscreen = !!active && active.fullscreen === 2 && !(ours(active) && surfaceOf(active));
    if (fullscreen !== state.fullscreen) state.fullscreen = fullscreen;
    tellJoin();
    for (const window of list) {
      if (!ours(window)) continue;
      if (window.title === DESKTOP_TITLE) {
        // The whole screen, beneath the taskbar, as Windows' desktop: its
        // wallpaper shows through the taskbar's glass (maximised, it would
        // stop at the taskbar's kept space). Not while a page has made it
        // fullscreen (a video): back once that ends. Maximised by an older
        // Atmos: not any more.
        if (window.fullscreen === 1) ask(window.address, 'unmaximise', lua.fullscreen(window.address, 'maximized', 'unset'));
        else if (window.fullscreen === 0 && screen) {
          const whole = { x: 0, y: 0, width: screen.width, height: screen.height };
          const [x, y] = window.at || [NaN, NaN];
          const [width, height] = window.size || [NaN, NaN];
          if (Math.abs(x) > 1 || Math.abs(y) > 1 || Math.abs(width - whole.width) > 1 || Math.abs(height - whole.height) > 1) {
            ask(window.address, `place 0,0,${whole.width},${whole.height}`, lua.placeWindow(window.address, whole));
          }
        }
        continue;
      }
      const surface = surfaceOf(window);
      if (!surface) continue;
      // Pinned, all but the snap preview (drawn under the window dragged; hyprland.lua puts it on that workspace):
      // by address here, as no rule pins them.
      if (!window.pinned && PINNED_SURFACES.includes(surface)) ask(window.address, 'pin', lua.pinWindow(window.address));
      // Covering the screen for the shutdown animation: Hyprland would blur all that's behind it.
      if (surface === 'taskbar' && taskbarUnblurred !== state.fill) {
        taskbarUnblurred = state.fill;
        void hyprEval(state.fill ? lua.noBlurWindow(window.address) : lua.blurWindow(window.address)).catch(() => {});
      }
      const target = targetFor(surface);
      if (!target) continue;
      const [x, y] = window.at || [NaN, NaN];
      const [width, height] = window.size || [NaN, NaN];
      fixSize(surface, target);
      const what = `place ${target.x},${target.y},${target.width},${target.height}`;
      const elsewhere = Math.abs(x - target.x) > 1 || Math.abs(y - target.y) > 1 || Math.abs(width - target.width) > 1 || Math.abs(height - target.height) > 1;
      // Atmos last put it somewhere else: Hyprland's list may be from before
      // that (a window's place changing raises no event), so where it says the
      // window is proves nothing (9 October: a window shown again where the
      // list still had it, while it was below the screen, stayed unseen).
      const lastPlace = asked.get(`${window.address} place`);
      const askedOther = !!lastPlace && lastPlace.what !== what;
      if (elsewhere || askedOther) {
        ask(window.address, what, `${lua.placeWindow(window.address, target)}; ${lua.keepWindow(window.address, target)}`);
      }
    }
  }

  // An app's window, as the taskbar and Alt+Tab treat it: another program's, or a panel's (step 5).
  const isApp = window => window.kind === 'native' || window.kind === 'panel';
  const surfaceWindow = surface => model.list().find(window => ours(window) && surfaceOf(window) === surface) || null;
  const desktopWindow = () => model.list().find(window => ours(window) && window.title === DESKTOP_TITLE) || null;

  /**
   * A shell popup's window lost the keyboard as it opened (bar.js and
   * flyout.js, in their first 600 ms): given it back, once, and said in the
   * session's log with where it had gone.
   */
  function takeKeyboardBack(surface, what) {
    const window = surfaceWindow(surface);
    if (!window) return false;
    const active = model.list().find(item => item.address === model.active());
    warn(`[shell] ${what} lost the keyboard as it opened (to ${active ? `${active.kind} "${String(active.title).slice(0, 60)}"` : 'nothing'}): taken back`);
    void hyprEval(`${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}`).catch(() => {});
    return true;
  }

  /** Hyprland's Lua bringing the desktop window to the front with the keyboard (from minimised too), or ''. */
  function desktopFocusLua() {
    const desktop = desktopWindow();
    if (!desktop) return '';
    return `${desktop.workspace?.name === MINIMISED ? `${lua.toWorkspace(desktop.address, 1, { follow: true })}; ` : ''}${lua.focusWindow(desktop.address)}; ${lua.raiseWindow(desktop.address)}`;
  }

  /**
   * Place a shell window now (not waiting for the window model), note it as
   * asked, and have hyprland.lua keep it there (atmosShell: put back if
   * anything else moves or resizes it).
   */
  function placeNow(window, target, extra = '') {
    fixSize(surfaceOf(window), target);
    asked.set(`${window.address} place`, { what: `place ${target.x},${target.y},${target.width},${target.height}`, at: Date.now() });
    void hyprEval(`${lua.placeWindow(window.address, target)}${extra ? `; ${extra}` : ''}; ${lua.keepWindow(window.address, target)}`).catch(error => warn(`[shell] place failed: ${error.message}`));
  }

  /**
   * Hyprland's list read afresh, then the shell's windows placed. A window's
   * place changing raises no event, so the list still has the shell's windows
   * where they were when it was last read, not where Atmos has put them since
   * (5 Dec, 2.0.7: the UI scale up then back down left the desktop window and
   * the taskbar at the bigger scale's place, as the stale list said they were
   * already where they belonged; auto-hide turned off left the taskbar below
   * the screen). Read, not guessed: a failed read is the list as it was.
   */
  async function arrangeFresh() {
    try { await model.resync?.(); } catch { /* the list as last read */ }
    arrange();
  }

  async function relayout() {
    try { screen = await readScreen(); } catch (error) { warn(`[shell] no screen: ${error.message}`); }
    asked.clear();
    await arrangeFresh();
  }

  model.onChange(list => arrange(list));

  return {
    /** Make the shell's windows (`surfaces`) and place them. */
    async start(surfaces = ['taskbar']) {
      // Alt+Tab's keys off, the mouse's focus back (an Atmos that ended with them open left them on).
      void hyprEval(`${lua.switcherKeys(false)}; ${lua.barOpen(false)}`).catch(() => {});
      await relayout();
      for (const surface of surfaces) if (!windows.has(surface)) create(surface);
    },
    relayout,
    stop() { quitting = true; },
    /**
     * A monitor back (main.js, Hyprland's monitoradded; 25 Oct 2026, you:
     * "everytime I wake up my PC becomes weirdly unresponsive, like the super
     * button doesn't open the rev bar... might be because i turn my monitor
     * off?"): turned off at its button the monitor is unplugged, Hyprland
     * hands every window to a fallback screen, and as it's back the pinned
     * ones -- all the shell's -- stay on that screen, gone: on no monitor
     * (hyprctl's -1), drawn but taking no clicks, the command bar never
     * shown. Each such window closed and made again on the monitor that's
     * back (make's own: a window gone, another in a second; the desktop
     * page's effects likewise, surface-window.js), the others
     * left be; then everything placed again on the screen as it is now.
     * Resolves to how many were made again.
     */
    async monitorBack() {
      await new Promise(resolve => setTimer(resolve, MONITOR_SETTLE_MS));
      if (quitting) return 0;
      try { await model.resync?.(); } catch { /* the list as last read */ }
      let lost = 0;
      for (const window of model.list()) {
        const surface = ours(window) ? surfaceOf(window) : null;
        if (!surface || (Number.isInteger(window.monitor) && window.monitor >= 0)) continue;
        const win = windows.get(surface);
        if (!win || win.isDestroyed()) continue;
        log(`[shell] ${surface}: on no monitor after one came back, made again`);
        win.destroy();
        lost += 1;
      }
      await relayout();
      return lost;
    },
    /**
     * rev/restack: the shell's windows put right. The command bar, Alt+Tab
     * and a flyout let go (the keyboard left where it is), every shell
     * window and the desktop window placed again, Alt+Tab's keys off.
     */
    async rescue() {
      try { this.hideBar('none'); } catch { /* not there */ }
      try { this.hideSwitcher(); } catch { /* not there */ }
      try { this.hideFlyout('none'); } catch { /* not there */ }
      void hyprEval(`${lua.switcherKeys(false)}; ${lua.barOpen(false)}`).catch(() => {});
      await relayout();
      return true;
    },
    /**
     * A shell window the desktop page made itself (the effects', SDK 1.12):
     * placed and kept as the others, fixed at its size; the page makes
     * another if it goes.
     */
    adopt(surface, win) {
      if (!Object.hasOwn(SHELL_TITLES, surface) || !win || win.isDestroyed()) return false;
      windows.set(surface, win);
      win.on('closed', () => { if (windows.get(surface) === win) windows.delete(surface); });
      const target = targetFor(surface);
      fixSize(surface, target || { width: 290, height: 800 });
      arrange();
      return true;
    },
    /**
     * Auto-hide on or off (Settings → Desktop): placed at once by what Atmos
     * last asked (kept: the list may not show the taskbar's last move), then
     * again with the list read afresh.
     */
    setAutohide(on) { state.autohide = on === true; state.revealed = false; arrange(); return arrangeFresh(); },
    /** The taskbar page: { revealed } (the pointer at the bottom edge, or gone), { grow } (a popover's height); main.js: { fill } (the shutdown animation). */
    taskbar(patch = {}) {
      if (typeof patch.fill === 'boolean') state.fill = patch.fill;
      if (typeof patch.revealed === 'boolean') state.revealed = patch.revealed;
      if (Number.isFinite(patch.grow)) state.grow = Math.max(0, Math.round(patch.grow));
      arrange();
      return { ...state };
    },
    /**
     * A click on an app window's taskbar entry (a native window, or a
     * panel's: step 5), as on Windows: focus it, minimise it when focused,
     * put it back when minimised. Returns what was done.
     */
    taskbarClick(address) {
      const list = model.list();
      const window = list.find(item => item.address === address);
      if (!window || !isApp(window)) return null;
      const action = taskbarClick(window, { active: model.active() });
      if (action === 'minimise') {
        if (Number.isInteger(window.workspace?.id) && window.workspace.id > 0) minimisedFrom.set(address, window.workspace.id);
        tell(lua.toWorkspace(address, 'minimised'), `minimising ${address}`);
      } else if (action === 'restore') {
        const back = minimisedFrom.get(address) || list.find(item => ours(item) && item.title === DESKTOP_TITLE)?.workspace?.id || 1;
        minimisedFrom.delete(address);
        tell(`${lua.toWorkspace(address, Math.max(1, Math.min(99, back)), { follow: true })}; ${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `putting ${address} back`);
      } else if (action === 'focus') {
        tell(`${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `focusing ${address}`);
      }
      return action;
    },
    /**
     * An app's window asked to close (a middle click on its taskbar entry),
     * as its own close button would: never Atmos's desktop window or the
     * shell's. Returns whether it was asked.
     */
    closeApp(address) {
      const window = model.list().find(item => item.address === address);
      if (!window || !isApp(window)) return false;
      void hyprEval(lua.closeWindow(address)).catch(error => warn(`[shell] closing ${address} failed: ${error.message}`));
      return true;
    },
    /** Bring Atmos's desktop window to the front, with the keyboard (a panel chosen on the taskbar, the command bar). */
    raiseDesktop() {
      const text = desktopFocusLua();
      if (!text) return false;
      tell(text, 'raising the desktop');
      return true;
    },
    /**
     * The command bar's window shown, with the keyboard (`focus`), over
     * whatever had it; that window is remembered to give the keyboard back to.
     * Without `focus`: shown only (a flash of what a command did).
     */
    showBar({ focus = true } = {}) {
      const window = surfaceWindow('bar');
      if (!window || !screen) return false;
      const active = model.active();
      if (focus && !bar.shown && active && active !== window.address) bar.previous = active;
      if (focus) bar.keyboard = true;
      else if (!bar.shown) bar.keyboard = false;
      bar.shown = true;
      tellJoin();
      const raise = lua.raiseWindow(window.address);
      // With the keyboard: it stays with the bar as the mouse moves (a click elsewhere still takes it).
      placeNow(window, targetFor('bar'), `${lua.squareWindow(window.address)}; ${lua.blurWindow(window.address)}; ${focus ? `${keyboardHeldLua()}; ${lua.focusWindow(window.address)}; ${raise}` : raise}`);
      return true;
    },
    /**
     * The command bar's window took the keyboard back as it opened (it lost it
     * at once: bar.js's grace). Told in the session's log, with where it went.
     */
    refocusBar() {
      return bar.shown && bar.keyboard === true && takeKeyboardBack('bar', 'the command bar');
    },
    /** A taskbar flyout's window took the keyboard back as it opened (flyout.js; the same grace as the bar's). */
    refocusFlyout() {
      return flyout.shown && flyout.kind === 'taskbar' && takeKeyboardBack('flyout', 'a taskbar flyout');
    },
    /**
     * The command bar's window away, and the keyboard: 'back' to the window
     * that had it (if it's still there, else the desktop), 'desktop' (a
     * command that acts in Atmos's window), or 'none' (it went elsewhere).
     */
    hideBar(focus = 'back') {
      const window = surfaceWindow('bar');
      bar.shown = false;
      bar.keyboard = false;
      bar.standing = 0;
      bar.tall = 0;
      bar.height = BAR_SIZE.height;
      tellJoin();
      const previous = bar.previous && model.list().find(item => item.address === bar.previous && item.address !== window?.address);
      bar.previous = null;
      const keyboard = [keyboardHeldLua(), focus === 'none' ? ''
        : focus === 'back' && previous ? `${lua.focusWindow(previous.address)}`
          : desktopFocusLua()].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('bar'), keyboard);
      else if (keyboard) void hyprEval(keyboard).catch(() => {});
      return true;
    },
    /**
     * Alt+Tab's window shown over everything: the keyboard left where it is
     * (Alt+Tab), or given to it (`focus`: Task View), the window that had it
     * remembered.
     */
    showSwitcher({ focus = false } = {}) {
      const window = surfaceWindow('switcher');
      if (!window || !screen) return false;
      const active = model.active();
      if (focus && active && active !== window.address) switcherPrevious = active;
      switcherShown = true;
      // Its keys on (Esc, Enter, the arrows) wherever the keyboard is; held (Alt+Tab), Alt coming up chooses.
      const keys = lua.switcherKeys(true, { holding: !focus });
      placeNow(window, targetFor('switcher'), focus ? `${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}; ${keys}` : `${lua.raiseWindow(window.address)}; ${keys}`);
      return true;
    },
    /** Away; with `giveBack` (Task View let go), the keyboard back to the window that had it. */
    hideSwitcher({ giveBack = false } = {}) {
      const window = surfaceWindow('switcher');
      switcherShown = false;
      const previous = giveBack && switcherPrevious && model.list().find(item => item.address === switcherPrevious && item.address !== window?.address);
      switcherPrevious = null;
      // Its keys off again, whichever it was.
      const keyboard = [giveBack ? (previous ? lua.focusWindow(previous.address) : desktopFocusLua()) : '', lua.switcherKeys(false)].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('switcher'), keyboard);
      else void hyprEval(keyboard).catch(() => {});
      return true;
    },
    /** A panel window's minimise button (step 5): away to the minimised workspace, put back where it was. */
    minimise(address) {
      const window = model.list().find(item => item.address === address);
      if (!window || window.kind !== 'panel' || window.workspace?.name === MINIMISED) return false;
      if (Number.isInteger(window.workspace?.id) && window.workspace.id > 0) minimisedFrom.set(address, window.workspace.id);
      tell(lua.toWorkspace(address, 'minimised'), `minimising ${address}`);
      return true;
    },
    /** A window chosen (Alt+Tab): to the front with the keyboard, put back first if minimised. */
    bringForward(address) {
      const list = model.list();
      const window = list.find(item => item.address === address);
      if (!window || !isApp(window)) return false;
      if (window.workspace?.name === MINIMISED) {
        const back = minimisedFrom.get(address) || desktopWindow()?.workspace?.id || 1;
        minimisedFrom.delete(address);
        tell(`${lua.toWorkspace(address, Math.max(1, Math.min(99, back)), { follow: true })}; ${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `putting ${address} back`);
      } else {
        tell(`${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `focusing ${address}`);
      }
      return true;
    },
    /**
     * How tall the command bar's window is to be: all of it while it's open, the taskbar's row for a flash. Only when
     * that changes is Hyprland told: never as you type (js/shell/rail-motion.js moves what's in it).
     * `standing`: how wide what stands on the taskbar is (its rail, its list): the taskbar's top line opens under it.
     */
    barSize(height, standing = 0, tall = 0) {
      const next = Math.max(1, Math.round(height));
      const changed = next !== bar.height;
      bar.height = next;
      bar.standing = Math.max(0, Math.min(BAR_SIZE.width, Math.round(Number(standing) || 0)));
      bar.tall = Math.max(0, Math.min(BAR_SIZE.height, Math.round(Number(tall) || 0)));
      if (bar.shown) tellJoin();
      const window = surfaceWindow('bar');
      if (changed && bar.shown && window && screen) placeNow(window, targetFor('bar'));
      return true;
    },
    /** What Alt+Tab's page draws: the window follows, centred. */
    switcherResize({ width, height }) {
      switcherSize = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
      const window = surfaceWindow('switcher');
      if (switcherShown && window && screen) placeNow(window, targetFor('switcher'));
      return true;
    },
    /**
     * A taskbar flyout shown above its button (`anchor`: the button's right
     * edge, or with `align: 'left'` an app's entry's left edge), with the
     * keyboard; the window that had it remembered.
     */
    showFlyout({ anchor, align = 'right' }) {
      const window = surfaceWindow('flyout');
      if (!window || !screen) return false;
      const active = model.active();
      if (!flyout.shown && active && active !== window.address) flyout.previous = active;
      clearTimer(lingering);
      Object.assign(flyout, { shown: true, kind: 'taskbar', snapFor: null, anchor: Math.round(anchor), align: align === 'left' ? 'left' : 'right' });
      placeNow(window, targetFor('flyout'), `${keyboardHeldLua()}; ${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}`);
      return true;
    },
    /** What the flyout's page draws: the window follows. */
    flyoutSize({ width, height }) {
      Object.assign(flyout, { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
      const window = surfaceWindow('flyout');
      if (flyout.shown && window && screen) placeNow(window, targetFor('flyout'));
      return true;
    },
    /**
     * The inspector shown beside `at` (where Super and a right-click was), its size what it draws, with the keyboard;
     * the window that had it remembered, to give it back. Again while shown: moved there, resized.
     */
    showInspector({ at, width, height } = {}) {
      const window = surfaceWindow('inspector');
      if (!window || !screen) return false;
      if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) inspector.at = { x: Math.round(at.x), y: Math.round(at.y) };
      if (Number.isFinite(width) && width > 0) inspector.width = Math.round(width);
      if (Number.isFinite(height) && height > 0) inspector.height = Math.round(height);
      const active = model.active();
      if (!inspector.shown && active && active !== window.address) inspector.previous = active;
      inspector.shown = true;
      placeNow(window, targetFor('inspector'), `${keyboardHeldLua()}; ${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}`);
      return true;
    },
    /** The inspector away: the keyboard back to the window that had it ('back'), or left where it went ('none'). */
    hideInspector(focus = 'back') {
      const window = surfaceWindow('inspector');
      const was = inspector.shown;
      inspector.shown = false;
      const previous = inspector.previous && model.list().find(item => item.address === inspector.previous && item.address !== window?.address);
      inspector.previous = null;
      const keyboard = [was ? keyboardHeldLua() : '', !was || focus === 'none' ? '' : previous ? lua.focusWindow(previous.address) : ''].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('inspector'), keyboard);
      return was;
    },
    /** The flyout away: the keyboard back to the window that had it ('back'), or left where it went ('none'). */
    hideFlyout(focus = 'back') {
      const window = surfaceWindow('flyout');
      const was = flyout.shown;
      const held = holdsKeyboard();
      flyout.shown = false;
      flyout.snapFor = null;
      clearTimer(lingering);
      const previous = flyout.previous && model.list().find(item => item.address === flyout.previous && item.address !== window?.address);
      flyout.previous = null;
      const keyboard = [held ? keyboardHeldLua() : '', !was || focus === 'none' ? '' : previous ? lua.focusWindow(previous.address) : desktopFocusLua()].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('flyout'), keyboard);
      return true;
    },
    /**
     * The snap preview (step 8): over `zone`'s part of the work area while a
     * window dragged is at the screen's edge (hyprland.lua says which:
     * atmos-control snap-preview-<zone>), or away (null). Never the keyboard;
     * hyprland.lua has put it on the dragged window's workspace, under it.
     */
    snapPreview(zone) {
      const next = SNAP_ZONES.includes(zone) ? zone : null;
      const window = surfaceWindow('snap');
      snap.zone = next;
      if (!window || !screen) { log(`[snap] preview ${next || 'away'} not shown: ${window ? 'no screen yet' : 'its window isn\'t in Hyprland\'s list'}`); return false; }
      const target = targetFor('snap');
      if (next) snap.last = target;
      // In the session's log, beside hyprland.lua's own "[snap]" lines for the same drag.
      log(next ? `[snap] preview over ${next} at ${target.x},${target.y} ${target.width}×${target.height} (${window.address})` : `[snap] preview away (${window.address})`);
      placeNow(window, target);
      // On the screen: drawn afresh, now and once it has settled (Chromium may have stopped painting it while away).
      if (next) for (const delay of [0, 120]) setTimer(() => { const win = windows.get('snap'); if (win && !win.isDestroyed()) win.webContents.invalidate(); }, delay);
      return true;
    },
    /**
     * An Atmos window's snap layouts (the pointer resting on its maximise
     * button): the flyout's window just below the button (`anchor`, the
     * middle of its bottom edge on the screen), not taking the keyboard,
     * for that window (`address`). It goes once the pointer has left both.
     */
    showSnapLayouts({ address, anchor }) {
      const window = surfaceWindow('flyout');
      if (!window || !screen || !/^0x[0-9a-f]{1,16}$/.test(address ?? '') || !Number.isFinite(anchor?.x) || !Number.isFinite(anchor?.y)) return false;
      clearTimer(lingering);
      const held = holdsKeyboard();
      Object.assign(flyout, { shown: true, kind: 'snap', previous: null, at: { x: Math.round(anchor.x), y: Math.round(anchor.y) }, snapFor: address, overButton: true, overFlyout: false });
      placeNow(window, targetFor('flyout'), held ? `${keyboardHeldLua()}; ${lua.raiseWindow(window.address)}` : lua.raiseWindow(window.address));
      return true;
    },
    /** The pointer over (or off) the maximise button (`part` 'button') or the layouts flyout ('flyout'). */
    snapLayoutsPointer(part, inside) {
      if (!flyout.shown || flyout.kind !== 'snap') return false;
      if (part === 'button') flyout.overButton = inside === true;
      else if (part === 'flyout') flyout.overFlyout = inside === true;
      else return false;
      clearTimer(lingering);
      if (!flyout.overButton && !flyout.overFlyout) {
        lingering = setTimer(() => {
          if (!flyout.shown || flyout.kind !== 'snap' || flyout.overButton || flyout.overFlyout) return;
          this.hideFlyout('none');
          onFlyoutGone();
        }, SNAP_LAYOUTS_LINGER_MS);
      }
      return true;
    },
    /** A zone chosen in the layouts flyout: { address, zone } for the window it's for (the flyout gone), or null. */
    chooseSnap(zone) {
      if (!flyout.shown || flyout.kind !== 'snap' || !flyout.snapFor || !SNAP_ZONES.includes(zone)) return null;
      const address = flyout.snapFor;
      this.hideFlyout('none');
      log(`[snap] layouts: ${zone} for ${address}`);
      return { address, zone };
    },
    /** The snipping tool's overlay on the screen (its frame drawn already), with the keyboard (Esc). */
    showSnip() {
      const window = surfaceWindow('snip');
      if (!window || !screen) return false;
      const active = model.active();
      if (!snip.shown && active && active !== window.address) snip.previous = active;
      snip.shown = true;
      placeNow(window, targetFor('snip'), `${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}`);
      return true;
    },
    /** Away again, the keyboard back to the window that had it. */
    hideSnip() {
      const window = surfaceWindow('snip');
      const was = snip.shown;
      snip.shown = false;
      const previous = snip.previous && model.list().find(item => item.address === snip.previous && item.address !== window?.address);
      snip.previous = null;
      if (window && screen) placeNow(window, targetFor('snip'), was && previous ? lua.focusWindow(previous.address) : '');
      return true;
    },
    /** The snipping tool's overlay is a window Hyprland lists now (made, mapped). */
    snipReady: () => !!surfaceWindow('snip') && !!screen && windows.has('snip'),
    /** The overlay's page, for the frame and the choice (main.js). */
    snipContents: () => { const win = windows.get('snip'); return win && !win.isDestroyed() ? win.webContents : null; },
    /** Alt+Tab's and Task View's page (main.js toSwitcher): only it takes 'switcher' messages (js/shell/switcher.js). */
    switcherContents: () => { const win = windows.get('switcher'); return win && !win.isDestroyed() ? win.webContents : null; },
    state: () => ({ ...state, screen, bar: { ...bar }, switcherShown, switcherSize: { ...switcherSize }, flyout: { ...flyout }, snap: { ...snap }, inspector: { ...inspector } }),
  };
}

module.exports = { createShellHost };
