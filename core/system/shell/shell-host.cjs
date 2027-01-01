'use strict';
/**
 * The shell's windows in the Atmos session on Hyprland: the taskbar, the
 * command bar and Alt+Tab as windows of their own, pinned over every
 * other, and Atmos's desktop window an ordinary one over the whole screen
 * beneath them, so native apps stack with it and its wallpaper shows through
 * the taskbar.
 *
 * The main process makes them (role `shell`: they speak for no plugin and
 * call only the channels the shell needs), and keeps them where they belong
 * by following the window model (windows.cjs): each shell window floating,
 * pinned and at its place; the desktop window floating over the whole
 * screen, beneath the taskbar (back after a page leaves fullscreen); the taskbar off the screen
 * while a fullscreen window has the keyboard, at its edge while auto-hidden,
 * the whole screen for the shutdown animation. Hyprland's rules
 * (linux/hyprland.lua) float them as each window maps; what they missed
 * (an older hyprland.lua) is put right here. The pin is only here: a rule
 * goes by title, which any app can take. Every change goes through
 * hypr.cjs's Lua, by address.
 *
 * Each screen but the main one has a taskbar and a wallpaper of its own
 * ('taskbar@DP-2'), made as it's plugged in and gone with it: its taskbar has
 * the apps open there and nothing else (one Atmos button, one clock). The
 * launcher opens on the screen you're on, a flyout above its own button.
 */
const { createKeyboardOwner } = require('./keyboard-owner.cjs');
const { lua, GAMES_WORKSPACE } = require('../windows/hypr.cjs');
const { SHELL_TITLES, PER_SCREEN, SCREEN_NAME, kindOf, screenOf, titleOf, surfaceOfTitle, DESKTOP_TITLE, TASKBAR_HEIGHT, MINIMISED, BAR_SIZE, SNAP_ZONES, taskbarPlace, barPlace, switcherPlace, flyoutPlace, snapLayoutsPlace, snipPlace, shotPlace, taskbarClick } = require('./shell-windows.cjs');

const SAME_COMMAND_MS = 600; // what was just asked of a window isn't asked again before Hyprland can show it
/** The layouts flyout stays this long once the pointer has left both it and the maximise button (on its way from one to the other). */
const SNAP_LAYOUTS_LINGER_MS = 200;
/** A monitor back: this long for Hyprland to set its mode and hand its workspaces back before the shell's windows are looked at. */
const MONITOR_SETTLE_MS = 1500;

function createShellHost({ BrowserWindow, roles, ROLE, preload, fontDefaults = () => ({}), hyprEval, readScreen, model, selfPid = process.pid, warn = console.warn, log = console.log, setTimer = setTimeout, clearTimer = clearTimeout, onFailure = () => {}, onFlyoutGone = () => {}, onBarJoin = () => {}, onScreens = () => {} }) {
  const windows = new Map();   // surface -> BrowserWindow
  const named = new Map();     // address -> surface, for another screen's: known by its first title
  const lastOn = new Map();    // address -> the screen's id a window was last on
  const under = new Set();     // the wallpapers put under every window
  const revealed = new Set();  // the other screens whose hidden taskbar is out
  let started = false;
  const asked = new Map();     // `${address} ${kind}` -> { what, at }: the last of each kind asked of a window (place, float, pin…)
  const shownOn = new Map(); // address -> the workspace a window was last on, where it comes back to from minimised
  const state = { autohide: false, revealed: false, fullscreen: false, fill: false };
  const unblurred = new Set(); // the taskbars Hyprland's told not to blur (the shutdown animation: all of it's clear)
  const bar = { shown: false, on: null, height: BAR_SIZE.height, standing: 0, tall: 0 }; // the command bar's window; how tall its page draws
  let switcherShown = false;                   // Alt+Tab's window
  let switcherSize = { width: 160, height: 160 }; // what its page draws
  // A flyout's window: a taskbar flyout ('taskbar', above its button, `anchor` and `align`), or an Atmos window's snap
  // layouts ('snap', below its maximise button, `at`; `snapFor` the window, the pointer over the button or the flyout).
  const flyout = { shown: false, on: null, owner: null, kind: 'taskbar', anchor: 0, align: 'right', at: { x: 0, y: 0 }, width: 240, height: 120, snapFor: null, overButton: false, overFlyout: false };
  // A shell popup with the keyboard (the command bar opened for typing, a
  // taskbar flyout): while one is open the keyboard doesn't follow the mouse
  // (hyprland.lua atmosShell.barOpen), or the pointer still over the taskbar
  // took it back from a flyout as it opened and the flyout closed (October
  // 2026, the volume); put back only once none is open, whichever closes first.
  const holdsKeyboard = () => keyboard.has('bar') || keyboard.has('flyout');
  const keyboardHeldLua = () => lua.barOpen(holdsKeyboard());
  let lingering = null;
  // The windows that cover the whole screen: the snipping tool's overlay and the Ctrl+Alt+Delete screen.
  const covers = { snip: { shown: false }, leave: { shown: false } };
  let shot = null;     // the picture just taken, in the snip's window: { width, height }
  let lastApp = null;  // the last window with the keyboard that isn't the shell's
  let screen = null;
  let quitting = false;

  /** A shell window failed (its page crashed or didn't load, or it couldn't be made): said once. */
  let failedOnce = false;
  function failed(surface, why) {
    // Another screen's: made again if it's gone, the rest left be.
    if (screenOf(surface)) { warn(`[shell] ${surface}: ${why}`); return; }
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
    const geometry = target ? { width: target.width, height: target.height } : kindOf(surface) === 'taskbar' ? { width: 1200, height: TASKBAR_HEIGHT } : surface === 'bar' ? { width: BAR_SIZE.width, height: BAR_SIZE.height } : { width: 240, height: 160 };
    const win = new BrowserWindow({
      ...geometry,
      title: titleOf(surface),
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: true, skipTaskbar: true,
      webPreferences: {
        preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, defaultFontFamily: fontDefaults(),
        // One that covers the screen draws while still below it.
        ...(covers[surface] ? { backgroundThrottling: false } : {}),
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
    void win.loadURL(`atmos-app://local/shell.html?surface=${kindOf(surface)}${screenOf(surface) ? `&screen=${screenOf(surface)}` : ''}`);
    windows.set(surface, win);
    fixSize(surface, geometry);
    win.on('closed', () => {
      if (windows.get(surface) === win) windows.delete(surface);
      // A shell window gone (a crash): another in a moment.
      if (!quitting) setTimer(() => { if (!quitting && !windows.has(surface) && (!screenOf(surface) || areaOf(screenOf(surface)).name)) create(surface); }, 1000);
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
  const placeSaid = ({ x, y, width, height, screen: on }) => `place ${x},${y},${width},${height}${on ? `,${on}` : ''}`;
  /** Lua for Hyprland, its refusal said in the log as what it was for (18 Nov: some went unwaited, an unhandled rejection). */
  const tell = (text, what) => void hyprEval(text).catch(error => warn(`[shell] ${what} failed: ${error.message}`));

  const ours = window => window.kind === 'atmos' && window.pid === selfPid;
  const surfaceOf = window => named.get(window.address) || surfaceOfTitle(window.title);

  /** Another screen by name, all of it: { name, id, x, y, width, height }; the main one with none by that name. */
  function areaOf(name) {
    const other = name && screen?.others?.find(item => item.name === name);
    return other?.whole ? { name, id: other.id, ...other.whole } : { name: null, id: screen?.id, x: 0, y: 0, width: screen?.width, height: screen?.height };
  }
  const place = (area, { x, y, width, height }) => ({ x: x + area.x, y: y + area.y, width, height, ...(area.name ? { screen: area.name } : {}) });
  /** The screen a page of the shell's is on (a taskbar's), or null for the main one. */
  function screenOfPage(contents) {
    for (const [surface, win] of windows) if (contents && !win.isDestroyed() && win.webContents === contents) return areaOf(screenOf(surface)).name;
    return null;
  }
  // A fullscreen window on that screen, with the keyboard or not.
  const fullscreenOn = area => (area.name ? model.list().some(window => window.monitor === area.id && window.fullscreen === 2 && window.workspace?.id > 0) : state.fullscreen);
  /** The other screens' windows made and gone with them. */
  function followScreens() {
    if (!started || !screen) return;
    const wanted = new Set((screen.others || []).filter(other => other.whole && SCREEN_NAME.test(other.name)).flatMap(other => PER_SCREEN.map(kind => `${kind}@${other.name}`)));
    for (const [surface, win] of [...windows]) if (screenOf(surface) && !wanted.has(surface)) { windows.delete(surface); if (!win.isDestroyed()) win.destroy(); }
    for (const surface of wanted) if (!windows.has(surface)) create(surface);
    onScreens();
  }

  function targetFor(surface) {
    if (!screen) return null;
    if (screenOf(surface)) {
      const area = areaOf(screenOf(surface));
      if (!area.name) return null;
      if (kindOf(surface) === 'wallpaper') return place(area, { x: 0, y: 0, width: area.width, height: area.height });
      return place(area, taskbarPlace(area, { autohide: state.autohide, revealed: revealed.has(area.name), fullscreen: fullscreenOn(area), fill: state.fill }));
    }
    if (surface === 'taskbar') return taskbarPlace(screen, state);
    if (surface === 'bar') { const area = areaOf(bar.on); return place(area, barPlace(area, { shown: bar.shown, height: bar.height })); }
    const above = areaOf(flyout.on);
    const taskbarShown = !state.autohide && !fullscreenOn(surface === 'flyout' ? above : areaOf(null));
    if (surface === 'switcher') return switcherPlace(screen, { shown: switcherShown, ...switcherSize });
    if (surface === 'flyout') return flyout.kind === 'snap' ? snapLayoutsPlace(screen, { ...flyout, anchor: flyout.at }) : place(above, flyoutPlace(above, { ...flyout, taskbarShown }));
    if (surface === 'snip' && shot && !covers.snip.shown && !state.fullscreen) return shotPlace(screen, { ...shot, taskbarShown });
    if (covers[surface]) return snipPlace(screen, covers[surface]);
    return null;
  }

  // The launcher standing on the taskbar (auto-hide off): how wide, or null. The taskbar draws no edge under it, so
  // the two read as one piece of the shell (pages/taskbar.js, css/shell.css).
  let joinSaid;
  function tellJoin() {
    // The taskbar there at all, open launcher or not: closed, its field must keep drawing no glass, or its last frame
    // shows over the taskbar as it opens.
    const on = areaOf(bar.on);
    const onTaskbar = !state.autohide && !fullscreenOn(on);
    const joined = bar.shown && onTaskbar && windows.has('bar') && !!screen;
    // Its height too (what it shows above the taskbar), for the edge light along both (main.js onBarJoin).
    const join = joined ? { width: bar.standing, height: bar.tall || 0 } : null;
    const said = JSON.stringify([join, onTaskbar, on.name]);
    if (said === joinSaid) return;
    joinSaid = said;
    onBarJoin(join, onTaskbar, on.name);
  }

  // On another screen than the main one, where the shell is.
  const elsewhere = window => !!screen?.others?.some(other => other.id === window.monitor);

  function arrange(list = model.list()) {
    const active = list.find(window => window.active) || null;
    const fullscreen = !!active && active.fullscreen === 2 && !elsewhere(active) && !(ours(active) && surfaceOf(active));
    if (fullscreen !== state.fullscreen) state.fullscreen = fullscreen;
    if (active && !(ours(active) && surfaceOf(active))) lastApp = active.address;
    tellJoin();
    for (const known of [shownOn, lastOn, named, under]) for (const address of known.keys()) if (!list.some(window => window.address === address)) known.delete(address);
    for (const window of list) {
      if (window.workspace?.id > 0) { shownOn.set(window.address, window.workspace.id); lastOn.set(window.address, window.monitor); }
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
      // Another screen's, known by its first title: from then on titled as the main one's, by which the compositor draws it.
      if (screenOf(surface) && !named.has(window.address)) {
        named.set(window.address, surface);
        windows.get(surface)?.setTitle(SHELL_TITLES[kindOf(surface)]);
      }
      if (kindOf(surface) === 'wallpaper') {
        if (!under.has(window.address)) { under.add(window.address); tell(lua.underAll(window.address), 'the wallpaper under the windows'); }
      // Pinned by address here, as no rule pins them.
      } else if (!window.pinned) ask(window.address, 'pin', lua.pinWindow(window.address));
      // Covering the screen for the shutdown animation: Hyprland would blur all that's behind it.
      if (kindOf(surface) === 'taskbar' && unblurred.has(window.address) !== state.fill) {
        unblurred[state.fill ? 'add' : 'delete'](window.address);
        void hyprEval(state.fill ? lua.noBlurWindow(window.address) : lua.blurWindow(window.address)).catch(() => {});
      }
      const target = targetFor(surface);
      if (!target) continue;
      const [x, y] = window.at || [NaN, NaN];
      const [width, height] = window.size || [NaN, NaN];
      fixSize(surface, target);
      const what = placeSaid(target);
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

  // An app's window, as the taskbar and Alt+Tab treat it: another program's, or a panel's.
  const isApp = window => window.kind === 'native' || window.kind === 'panel';
  const surfaceWindow = surface => model.list().find(window => ours(window) && surfaceOf(window) === surface) || null;
  /** The workspace a minimised window comes back to, however it was minimised: the games', another screen's, else the canvas. */
  function comesBackTo(address) {
    const was = shownOn.get(address);
    if (was === GAMES_WORKSPACE || (was && was <= 99 && screen?.others?.length)) return was;
    return Math.max(1, Math.min(99, desktopWindow()?.workspace?.id || 1));
  }
  const desktopWindow = () => model.list().find(window => ours(window) && window.title === DESKTOP_TITLE) || null;

  /** Pressing the picture's window took the keyboard: the app it goes back to as the window goes. */
  const appBehind = surface => (lastApp && surfaceWindow(surface)?.address === model.active() ? model.list().find(item => item.address === lastApp) : null);
  // Who has the keyboard of the shell's own, and the window it goes back to (keyboard-owner.cjs).
  const keyboard = createKeyboardOwner({
    // The picture pressed has the keyboard: whose it was before.
    active: () => (!covers.snip.shown && appBehind('snip') ? lastApp : model.active()),
    find: address => model.list().find(window => window.address === address) || null,
    isShell: window => ours(window) && !!surfaceOf(window),
  });
  /** Hyprland's Lua for where the owner says it goes: a window, the desktop with none, or '' (left alone). */
  const giveLua = to => (to === false ? '' : to ? lua.focusWindow(to.window.address) : desktopFocusLua());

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
    asked.set(`${window.address} place`, { what: placeSaid(target), at: Date.now() });
    return hyprEval(`${lua.placeWindow(window.address, target)}${extra ? `; ${extra}` : ''}; ${lua.keepWindow(window.address, target)}`).catch(error => warn(`[shell] place failed: ${error.message}`));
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
    followScreens();
    await arrangeFresh();
  }

  model.onChange(list => arrange(list));

  /** A window that covers the whole screen (the snip's, or `leave`'s). `also(shown)`: more Lua, run with the move. */
  function cover(surface, also = () => '') {
    const state = covers[surface];
    const contents = () => { const win = windows.get(surface); return win && !win.isDestroyed() ? win.webContents : null; };
    const join = (...parts) => parts.filter(Boolean).join('; ');
    return {
      /** Made (below the screen) the first time it's wanted: most logins never need it. */
      open() { if (!windows.has(surface)) create(surface); },
      /** On the screen (drawn already), with the keyboard (Esc): the main one, or `on` (hyprctl's monitor). */
      show(on = null) {
        const window = surfaceWindow(surface);
        if (!window || !screen) return false;
        keyboard.take(surface);
        state.shown = true;
        state.on = on;
        placeNow(window, targetFor(surface), join(lua.focusWindow(window.address), lua.raiseWindow(window.address), also(true)))
          .then(() => hyprEval(lua.pointerAgain())).catch(() => {}); // once it's there: with the move itself it's still what was beneath
        return true;
      },
      /** Going, still on the screen: the keyboard's back with the window that had it already, not once it's gone. */
      letGo() {
        const code = join(giveLua(keyboard.after(surface)), also(false));
        if (code) void hyprEval(code).catch(() => {});
      },
      /** Away again, the keyboard back to the window that had it. */
      hide() {
        const window = surfaceWindow(surface);
        state.shown = false;
        const give = giveLua(keyboard.letGo(surface));
        if (window && screen) placeNow(window, targetFor(surface), join(give, also(false)));
        else if (give) void hyprEval(give).catch(() => {});
        return true;
      },
      shown: () => state.shown,
      /** It's a window Hyprland lists now (made, mapped). */
      ready: () => !!surfaceWindow(surface) && !!screen && windows.has(surface),
      /** Its page (main.js). */
      contents,
    };
  }

  return {
    /** Make the shell's windows (`surfaces`) and place them. */
    async start(surfaces = ['taskbar']) {
      // Alt+Tab's keys off, the mouse's focus back (an Atmos that ended with them open left them on).
      void hyprEval(`${lua.switcherKeys(false)}; ${lua.barOpen(false)}`).catch(() => {});
      await relayout();
      for (const surface of surfaces) if (!windows.has(surface)) create(surface);
      // The other screens' once the taskbar's here.
      started = surfaces.includes('taskbar');
      followScreens();
    },
    relayout,
    stop() { quitting = true; },
    /**
     * A monitor back (main.js, Hyprland's monitoradded): turned off at its button the monitor is unplugged, Hyprland
     * hands every window to a fallback screen, and as it's back the pinned
     * ones -- all the shell's -- stay on that screen, gone: on no monitor
     * (hyprctl's -1), drawn but taking no clicks, the command bar never
     * shown. Each such window closed and made again on the monitor that's
     * back (make's own: a window gone, another in a second), the others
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
        keyboard.letGo(surface);
        win.destroy();
        lost += 1;
      }
      await relayout();
      return lost;
    },
    /** A screen gone (main.js): the shell laid out for those left, once the compositor has moved everything; with none left, once one's back. */
    async monitorGone() {
      await new Promise(resolve => setTimer(resolve, MONITOR_SETTLE_MS));
      if (quitting) return;
      try { await readScreen(); } catch { return; }
      await relayout();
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
     * Auto-hide on or off (Settings → Desktop): placed at once by what Atmos
     * last asked (kept: the list may not show the taskbar's last move), then
     * again with the list read afresh.
     */
    setAutohide(on) { state.autohide = on === true; state.revealed = false; revealed.clear(); arrange(); return arrangeFresh(); },
    /** The taskbar page: { revealed } (the pointer at the bottom edge, or gone); main.js: { fill } (the shutdown animation). */
    taskbar(patch = {}, from = null) {
      const other = screenOfPage(from);
      if (other) {
        if (typeof patch.revealed === 'boolean') revealed[patch.revealed ? 'add' : 'delete'](other);
        arrange();
        return { ...state };
      }
      if (typeof patch.fill === 'boolean') state.fill = patch.fill;
      if (typeof patch.revealed === 'boolean') state.revealed = patch.revealed;
      arrange();
      return { ...state };
    },
    /**
     * A click on an app window's taskbar entry (a native window, or a
     * panel's), as on Windows: focus it, minimise it when focused,
     * put it back when minimised. Returns what was done.
     */
    taskbarClick(address) {
      const list = model.list();
      const window = list.find(item => item.address === address);
      if (!window || !isApp(window)) return null;
      const action = taskbarClick(window, { active: model.active() });
      if (action === 'minimise') {
        tell(lua.toWorkspace(address, 'minimised'), `minimising ${address}`);
      } else if (action === 'restore') {
        tell(`${lua.toWorkspace(address, comesBackTo(address), { follow: true })}; ${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `putting ${address} back`);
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
    /** The other screens with a taskbar, by name. */
    screens: () => [...windows.keys()].filter(surface => kindOf(surface) === 'taskbar' && screenOf(surface)).map(screenOf),
    /**
     * Whose taskbar the pointer is over as a taskbar's page drags to `x` of it: { screen, side, own }. Its last point is
     * the screen beside it (a pointer that can't leave the window stops there); none beside it: its own.
     */
    taskbarAt(page, x) {
      const own = areaOf(screenOfPage(page)), at = own.x + x + (x >= own.width - 1 ? 2 : x <= 0 ? -2 : 0);
      const beside = area => at >= area.x && at < area.x + area.width && area.y < own.y + own.height && own.y < area.y + area.height;
      const over = [own, areaOf(null), ...this.screens().map(areaOf)].find(beside) ?? own;
      const part = (at - over.x) / over.width;
      return { screen: over.name, side: part < 1 / 3 ? 'left' : part > 2 / 3 ? 'right' : 'centre', own: over.name === own.name };
    },
    /** Every screen, the main one first (name null), from its corner: { name, x, y, width, height }. */
    layout() { return [null, ...this.screens()].map(areaOf).map(({ name, x, y, width, height }) => ({ name, x, y, width, height })); },
    /** The screen the launcher opens on next, by name (the one you're on). */
    barOn(name) { if (!bar.shown) bar.on = areaOf(name).name; },
    /** The screen a window is on, by name, or null for the main one; minimised, the one it was on. */
    screenOf(window) {
      const id = window.workspace?.id > 0 ? window.monitor : lastOn.get(window.address);
      return screen?.others?.find(other => other.id === id)?.name ?? null;
    },
    /**
     * The command bar's window shown, with the keyboard (`focus`), over
     * whatever had it; that window is remembered to give the keyboard back to.
     * Without `focus`: shown only (a flash of what a command did).
     */
    showBar({ focus = true } = {}) {
      const window = surfaceWindow('bar');
      if (!window || !screen) return false;
      if (focus) keyboard.take('bar');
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
      return keyboard.has('bar') && takeKeyboardBack('bar', 'the command bar');
    },
    /** A taskbar flyout's window took the keyboard back as it opened (flyout.js; the same grace as the bar's). */
    refocusFlyout() {
      return keyboard.has('flyout') && takeKeyboardBack('flyout', 'a taskbar flyout');
    },
    /**
     * The command bar's window away, and the keyboard: 'back' to the window
     * that had it (if it's still there, else the desktop), 'desktop' (a
     * command that acts in Atmos's window), or 'none' (it went elsewhere).
     */
    hideBar(focus = 'back') {
      const window = surfaceWindow('bar');
      bar.shown = false;
      bar.on = null;
      bar.standing = 0;
      bar.tall = 0;
      bar.height = BAR_SIZE.height;
      tellJoin();
      const back = keyboard.letGo('bar');
      const give = [keyboardHeldLua(), focus === 'desktop' ? desktopFocusLua() : focus === 'none' ? '' : giveLua(back)].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('bar'), give);
      else void hyprEval(give).catch(() => {});
      return true;
    },
    /**
     * Alt+Tab's window shown over everything: the keyboard left where it is
     * (Alt+Tab), or given to it (`focus`: opened to stay), the window that had it
     * remembered.
     */
    showSwitcher({ focus = false } = {}) {
      const window = surfaceWindow('switcher');
      if (!window || !screen) return false;
      if (focus) keyboard.take('switcher');
      switcherShown = true;
      // Its keys on (Esc, Enter, the arrows) wherever the keyboard is; held (Alt+Tab), Alt coming up chooses.
      const keys = lua.switcherKeys(true, { holding: !focus });
      placeNow(window, targetFor('switcher'), focus ? `${lua.focusWindow(window.address)}; ${lua.raiseWindow(window.address)}; ${keys}` : `${lua.raiseWindow(window.address)}; ${keys}`);
      return true;
    },
    /** Away; with `giveBack` (opened to stay, let go), the keyboard back to the window that had it. */
    hideSwitcher({ giveBack = false } = {}) {
      const window = surfaceWindow('switcher');
      switcherShown = false;
      const back = keyboard.letGo('switcher');
      // Its keys off again, whichever it was.
      const give = [giveBack ? giveLua(back) : '', lua.switcherKeys(false)].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('switcher'), give);
      else void hyprEval(give).catch(() => {});
      return true;
    },
    /** A panel window's minimise button: away to the minimised workspace, put back where it was. */
    minimise(address) {
      const window = model.list().find(item => item.address === address);
      if (!window || window.kind !== 'panel' || window.workspace?.name === MINIMISED) return false;
      tell(lua.toWorkspace(address, 'minimised'), `minimising ${address}`);
      return true;
    },
    /** A window chosen (Alt+Tab): to the front with the keyboard, put back first if minimised. */
    bringForward(address) {
      const list = model.list();
      const window = list.find(item => item.address === address);
      if (!window || !isApp(window)) return false;
      if (window.workspace?.name === MINIMISED) {
        tell(`${lua.toWorkspace(address, comesBackTo(address), { follow: true })}; ${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `putting ${address} back`);
      } else {
        tell(`${lua.focusWindow(address)}; ${lua.raiseWindow(address)}`, `focusing ${address}`);
      }
      return true;
    },
    /**
     * How tall the command bar's window is to be: all of it while it's open, the taskbar's row for a flash. Only when
     * that changes is Hyprland told: never as you type (launcher/rail-motion.js moves what's in it).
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
    showFlyout({ anchor, align = 'right', from = null }) {
      const window = surfaceWindow('flyout');
      if (!window || !screen) return false;
      keyboard.take('flyout');
      clearTimer(lingering);
      // One open above another screen's taskbar gives way: that one is told.
      if (from && flyout.owner && flyout.owner !== from && !flyout.owner.isDestroyed()) flyout.owner.send('shell:message', 'flyout', { type: 'hide' });
      Object.assign(flyout, { shown: true, on: screenOfPage(from), owner: from, kind: 'taskbar', snapFor: null, anchor: Math.round(anchor), align: align === 'left' ? 'left' : 'right' });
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
    /** The flyout away: the keyboard back to the window that had it ('back'), or left where it went ('none'). */
    hideFlyout(focus = 'back') {
      const window = surfaceWindow('flyout');
      const held = holdsKeyboard();
      flyout.shown = false;
      flyout.snapFor = null;
      clearTimer(lingering);
      const back = keyboard.letGo('flyout');
      const give = [held ? keyboardHeldLua() : '', focus === 'none' ? '' : giveLua(back)].filter(Boolean).join('; ');
      if (window && screen) placeNow(window, targetFor('flyout'), give);
      else if (give) void hyprEval(give).catch(() => {});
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
      keyboard.letGo('flyout'); // a taskbar flyout it takes the window of
      Object.assign(flyout, { shown: true, on: null, kind: 'snap', at: { x: Math.round(anchor.x), y: Math.round(anchor.y) }, snapFor: address, overButton: true, overFlyout: false });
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
    /** The layouts flyout gone at once, if it's shown. */
    snapLayoutsGone() {
      if (!flyout.shown || flyout.kind !== 'snap') return false;
      clearTimer(lingering);
      this.hideFlyout('none');
      onFlyoutGone();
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
    openSnip: () => cover('snip').open(),
    showSnip: screen => cover('snip').show(screen),
    hideSnip: () => cover('snip').hide(),
    snipReady: () => cover('snip').ready(),
    /**
     * The picture just taken (pages/shot.js), `width`×`height`, above every window but a fullscreen one; not given the
     * keyboard.
     */
    showShot({ width, height }) {
      const window = surfaceWindow('snip');
      if (!window || !screen || covers.snip.shown) return false;
      shot = { width, height };
      placeNow(window, targetFor('snip'), lua.raiseWindow(window.address));
      return true;
    },
    /** It, or its viewer, away; the keyboard back if pressing it took it. Whether there was one. */
    hideShot() {
      const was = !!shot;
      shot = null;
      if (covers.snip.shown) return cover('snip').hide();
      const window = was && surfaceWindow('snip');
      if (!window || !screen) return was;
      const app = appBehind('snip');
      placeNow(window, targetFor('snip'), app ? giveLua({ window: app }) : '');
      return true;
    },
    /** The pages of every screen's taskbar. */
    taskbars: () => [...windows].filter(([surface, win]) => kindOf(surface) === 'taskbar' && !win.isDestroyed()).map(([, win]) => win.webContents),
    snipContents: () => cover('snip').contents(),
    /** The Ctrl+Alt+Delete screen (pages/leave.js): Hyprland told while it's open, so the key again logs out. */
    leave: cover('leave', on => lua.leaveOpen(on)),
    /** Alt+Tab's page (main.js toSwitcher): only it takes 'switcher' messages (pages/switcher.js). */
    switcherContents: () => { const win = windows.get('switcher'); return win && !win.isDestroyed() ? win.webContents : null; },
    /** A surface's BrowserWindow (the flyout's, for a slot's page over it), or null. */
    windowOf(surface) { const win = windows.get(surface); return win && !win.isDestroyed() ? win : null; },
    /** The address of the window the keyboard goes back to as `surface` closes, or null (the clipboard history pastes there). */
    keyboardAfter: surface => (keyboard.after(surface) || null)?.window.address ?? null,
    state: () => ({ ...state, screen, bar: { ...bar }, switcherShown, switcherSize: { ...switcherSize }, flyout: { ...flyout, owner: undefined } }),
  };
}

module.exports = { createShellHost };
