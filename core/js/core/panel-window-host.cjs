'use strict';
/**
 * Panels as windows of their own, in the
 * Atmos session with the shell's windows: Core's Terminal, and the official
 * panels Core lists that don't use background() (Finance). Each is a window with Core's
 * title bar (panel.html) and one panel, an app as the taskbar and Alt+Tab
 * see it (the window model knows it by the title it's given: `panelOf`).
 *
 *   open(id)            its window, made or brought forward (put back if
 *                       minimised); `newTab` for the Terminal's rev/terminal new
 *   control(event, a)   its own title bar's buttons: minimise, maximise; held, maximise
 *                       is borderless (maximised, no title bar), with Ctrl
 *                       fullscreen (nothing else on screen), either only just
 *                       after a real click or key there; each said to its
 *                       page (panel-window:chrome); maximise, Esc or F11 back
 *                       (Atmos's: hyprland.lua atmosMax, the work area above
 *                       the taskbar), close
 *   panelOf(title)      which panel an Atmos window of that title is
 *   adopt(id, win, spec) a window the desktop page made (Settings', step 7b:
 *                       a child window of its page), kept as a panel's is:
 *                       placed, on the taskbar and in Alt+Tab; it quits on close
 *   controlOf(id, a)    its buttons, said by the desktop page (it has no role)
 *
 * App windows (step 6; `spec.resident`): Atmos Browser's, which holds its
 * engine (its boot frame, in the same page, so the panel reaches it as
 * before: background()) and its web pages. Made hidden as Atmos starts, so
 * the engine runs as it always has; closing hides it (it keeps running,
 * marked so on the taskbar) or quits it, as you chose per app
 * (`app-windows.json`; hide by default for these, quit for the rest);
 * quit() ends it either way.
 *
 * Where each goes is Hyprland's to do (a client can't place itself on
 * Wayland): placed once it has mapped, where it was last (panel-geometry.cjs),
 * and followed as it's moved, resized or maximised, so the next opening is
 * there. Role `panel`: it speaks for its own extension alone, and the
 * Terminal's window alone has the shells.
 *
 * An extension's settings page with no window of its own to open it in (a
 * service's: Location's) has a window for it (`spec.settingsOnly`; its id
 * "settings:<kind>-<its id>"), its page showing that alone (28 Oct).
 *
 * A sandboxed extension's window has an id of its own (ownWindowId:
 * "community:<its panel's id>"), never one of Core's windows' ("terminal",
 * "files", Settings'), which the gate and main.js know them by; `spec.panel`
 * is its panel's id, which its page shows, and by which its place and what
 * closing it does are kept, as before.
 */
const { lua } = require('./hypr.cjs');
const { PANEL_ID } = require('./window-roles.cjs');
const { withoutInvisibles } = require('./extension-frames.cjs');

const fs = require('fs');
const path = require('path');

const PANEL_ACTIONS = Object.freeze(['minimise', 'maximise', 'close', 'borderless', 'fullscreen', 'window']);
// The modes that take Core's title bar away (full screen, the taskbar too):
// only just after a real click or key in that window (`actedJustNow`).
const TAKES_OVER = Object.freeze(['borderless', 'fullscreen']);
const CLOSES = Object.freeze(['hide', 'quit']);

// Letters that look like those of "atmos" in another script, lower-cased
// (Unicode's confusables): Cyrillic а т м о ѕ, Greek α τ μ ο, small
// capitals, Armenian օ, and a zero for an o.
const LOOKALIKE = Object.freeze({
  а: 'a', ɑ: 'a', α: 'a', ᴀ: 'a', т: 't', τ: 't', ᴛ: 't', м: 'm', μ: 'm', ᴍ: 'm',
  о: 'o', ο: 'o', ᴏ: 'o', օ: 'o', 0: 'o', ѕ: 's', ꜱ: 's',
});
const caseOf = letter => (/\p{Lu}/u.test(letter) ? 'upper' : /\p{Ll}/u.test(letter) ? 'lower' : null);

/**
 * Whether a title reads as one of Atmos's own windows' ("Atmos", "ATMOS",
 * "Atmos Taskbar"…: hyprland.lua's rules and the window model know them by
 * these), however it's spelt: compared as it looks (compatibility forms as
 * their letters, ＡＴＭＯＳ or 𝐀𝐭𝐦𝐨𝐬; accents, and what can't be seen,
 * left out; lower-cased; a lookalike from another script as its Latin
 * letter), after any spaces or marks it starts with. "Atmos" by itself, or
 * run into what follows ("Atmos-Browser", "AtmosBrowser", "Atmos2"); not a
 * longer word ("Atmospheric", "ATMOSPHERE").
 */
function readsAsAtmos(title) {
  const letters = [...String(title).normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, '')];
  let at = 0;
  while (at < letters.length && /[\s\p{Z}\p{P}\p{S}]/u.test(letters[at])) at += 1;
  const word = letters.slice(at, at + 5);
  if (word.map(letter => LOOKALIKE[letter.toLowerCase()] || letter.toLowerCase()).join('') !== 'atmos') return false;
  const next = letters[at + 5];
  return !next || !caseOf(next) || caseOf(next) !== caseOf(word[4]);
}

/**
 * The title a sandboxed extension's panel window has (a window is known by
 * its title: the window model's `panelOf`): its label as Hyprland will
 * report it (control and bidi characters out, as hypr-events.cjs cleanText
 * does, and what else can't be seen; spaces folded; 60 characters at most).
 * Null when it can't be one: empty, one that reads as Atmos's own
 * (readsAsAtmos), or one `taken` already (another window's, in any case).
 * Its panel stays in the desktop window then.
 */
function ownWindowTitle(label, taken = []) {
  const title = withoutInvisibles(label)
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim().slice(0, 60).trim();
  if (!title || readsAsAtmos(title)) return null;
  const lower = title.toLowerCase();
  return [...taken].some(other => String(other).toLowerCase() === lower) ? null : title;
}

/** A sandboxed extension's panel window's id, for its panel's id; null when no window can have it (too long). */
function ownWindowId(panelId) {
  const id = `community:${panelId}`;
  return typeof panelId === 'string' && PANEL_ID.test(id) ? id : null;
}

/** What closing each app's window does, as you chose: { get(id, fallback), set(id, value) }, in `file`. */
function createCloseChoices(file) {
  let chosen = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.format === 1 && saved.close && typeof saved.close === 'object') {
      for (const [id, value] of Object.entries(saved.close)) if (PANEL_ID.test(id) && CLOSES.includes(value)) chosen[id] = value;
    }
  } catch { chosen = {}; }
  return {
    get: (id, fallback) => chosen[id] || fallback,
    set(id, value) {
      if (!CLOSES.includes(value)) return false;
      chosen[id] = value;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify({ format: 1, close: chosen }));
        fs.renameSync(`${file}.tmp`, file);
      } catch { /* kept for this run */ }
      return true;
    },
  };
}

function createPanelWindowHost({
  BrowserWindow, roles, ROLE, preload, fontDefaults = () => ({}), geometry, model, hyprEval, area, specs,
  bringForward, minimise, onClosed = () => {}, beforeInput = () => {}, log = () => {}, warn = message => console.warn(message),
  closesFile = null, onApps = () => {}, onWindow = () => {}, closePages = null, resumeQuit = () => {},
  adoptable = () => [], actedJustNow = () => false, selfPid = process.pid,
}) {
  const open = new Map(); // panel id -> { win, contents, placed, hidden, quitting }
  const closes = createCloseChoices(closesFile || path.join(require('os').tmpdir(), 'atmos-app-windows.json'));
  let stopping = false;
  // Where a window was and what closing it does are kept by its panel's id,
  // as before (a community window's id isn't it), but never by one of the
  // desktop page's windows' (a community panel called "atmos-settings"):
  // then by its window's own.
  const keptAs = (id, spec) => (spec?.panel && !adoptable().some(([other]) => other === spec.panel) ? spec.panel : id);
  // Hide by default for an app (or Music, whose engine plays on elsewhere); quit for the rest.
  const closeChoice = (id, spec = specs().get(id)) => closes.get(keptAs(id, spec), spec?.resident || spec?.keepsRunning ? 'hide' : 'quit');

  const entryOf = contents => [...open].find(([, entry]) => entry.contents === contents || entry.contents.id === contents?.id) || null;
  const windowOf = id => model.list().find(window => window.kind === 'panel' && window.panel === id) || null;

  /** Its window, made; null if it can't have one (its id no panel can have: then no window is made). */
  function create(id, spec, { show = true } = {}) {
    if (!PANEL_ID.test(spec.role || id)) {
      warn(`[panel-windows] ${String(id).slice(0, 80)}: no window (not an id a panel window can have)`);
      return null;
    }
    // Cascaded from the windows shown (not an app hidden since Atmos started).
    const place = geometry.placeFor(keptAs(id, spec), area(), [...open.values()].filter(entry => !entry.hidden).length);
    const win = new BrowserWindow({
      title: spec.label, width: place.width, height: place.height, minWidth: 360, minHeight: 240,
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, show,
      webPreferences: {
        preload, sandbox: true, contextIsolation: true, nodeIntegration: false,
        // Web pages only in the window of the extension that shows them (Atmos Browser's); web-host.cjs checks the role again.
        webviewTag: spec.web === true, spellcheck: false, defaultFontFamily: fontDefaults(),
        // A web page's fullscreen fills this window and leaves the window as it was (DECISIONS, 9 November).
        disableHtmlFullscreenWindowResize: spec.web === true,
        // An app's engine runs on while its window is hidden.
        backgroundThrottling: spec.resident !== true,
      },
    });
    // Its role before its page can send anything: this panel, and its extension alone.
    // `spec.role`: the panel it is to the gate, when that isn't its id (Files' picker: Files').
    // One it can't have: the window goes at once, never left shown and untracked.
    try {
      roles.assign(win.webContents, { role: ROLE.panel, extensions: spec.ref ? [spec.ref] : [], panel: spec.role || id });
    } catch (error) {
      win.destroy();
      warn(`[panel-windows] ${id}: no window (${error.message})`);
      return null;
    }
    // Its title is what the window model knows it by: the page can't change it.
    win.on('page-title-updated', event => event.preventDefault());
    const contents = win.webContents;
    // Keys the main process takes first (Ctrl+R, as in the desktop window), and what its page says, in the session's log.
    contents.on('before-input-event', (event, input) => beforeInput(win, event, input, id));
    contents.on('console-message', (...args) => log(id, args));
    open.set(id, { win, contents, spec, placed: false, place, maximised: false, mode: 'window', seen: false, hidden: !show, shown: show, quitting: false });
    void win.loadURL(`atmos-app://local/panel.html?panel=${encodeURIComponent(spec.panel || id)}`);
    onWindow(win, spec);
    // A page with something not saved asks before its window closes (Files' text: `beforeunload`), and closes it itself
    // once that's settled. Brought forward to ask. Only a close waits: Atmos quitting, or the page read again, doesn't.
    let closing = false;
    contents.on('will-prevent-unload', event => {
      if (stopping || !closing) { event.preventDefault(); return; }
      closing = false;
      const entry = open.get(id);
      if (entry) controlEntry(id, entry, 'focus');
    });
    let pagesClosed = false;
    win.on('close', event => {
      const entry = open.get(id);
      if (!entry) return;
      // Kept running when closed, as you chose: hidden instead (not as Atmos quits, nor when you quit it).
      if (!stopping && !entry.quitting && closeChoice(id, spec) === 'hide') {
        event.preventDefault();
        hide(id);
        return;
      }
      closing = true;
      // Its web pages close first, as Chrome closes a tab (their last events:
      // sites save what they keep then); then the window.
      if (spec.web && closePages && !pagesClosed) {
        event.preventDefault();
        pagesClosed = true;
        void Promise.resolve(closePages(contents)).catch(() => {}).finally(() => {
          if (!win.isDestroyed()) win.destroy();
          if (stopping) resumeQuit();
        });
      }
    });
    win.on('closed', () => {
      const entry = open.get(id);
      if (entry?.win === win) open.delete(id);
      onClosed(contents, id);
      onApps();
    });
    onApps();
    return win;
  }

  function hide(id) {
    const entry = open.get(id);
    if (!entry || entry.win.isDestroyed()) return false;
    entry.win.hide();
    entry.hidden = true;
    entry.placed = false; // placed again as it maps
    entry.place = { ...geometry.placeFor(keptAs(id, entry.spec), area(), 0) };
    onApps();
    return true;
  }

  /** Whether a window fills the work area (maximised, Atmos's way), from the window model; null if unknown. */
  function fillsArea(window) {
    const a = area?.();
    if (!a || !Array.isArray(window.at) || !Array.isArray(window.size)) return null;
    const near = (x, y) => Math.abs(x - y) <= 2;
    return near(a.x, window.at[0]) && near(a.y, window.at[1]) && near(a.width, window.size[0]) && near(a.height, window.size[1]);
  }

  /**
   * A window's buttons: minimise, maximise (Atmos's, through Hyprland), close; `focus` brings it forward.
   * And its modes (`entry.mode`): 'window' (as it is), 'borderless' (maximised, Atmos's way: the sidebar
   * and the taskbar stay; no title bar), 'fullscreen' (Hyprland's: nothing else on screen, no title bar);
   * 'window' (Esc, F11, maximise in a mode) puts it back as it was before.
   */
  function controlEntry(id, entry, action) {
    if (action === 'close') { entry.win.close(); return true; }
    const window = windowOf(id);
    if (!window) return false;
    if (action === 'focus') { bringForward(window.address); return true; }
    if (action === 'minimise') return minimise(window.address);
    const run = (line, what) => void hyprEval(line).catch(error => warn(`[panel-windows] ${what} ${id}: ${error.message}`));
    // Atmos's maximise (the button, a double-click): a toggle Hyprland decides, from its own state.
    const toggleMaximised = () => { entry.maximised = !entry.maximised; run(lua.maximiseWindow(window.address), 'maximising'); };
    // Back to a window: fullscreen let go; from borderless, put back only if it wasn't maximised before.
    // Hyprland's own state decides, not Atmos's note: Hyprland maximises and puts back by itself too
    // (dragged to the top or off, Super+arrows, snap layouts, an app's ask), and a stale note turned a
    // held maximise into a restore (12 Oct: Music back to a window).
    const leave = () => {
      if (entry.mode === 'fullscreen') run(lua.fullscreen(window.address, 'fullscreen', 'unset'), 'fullscreen');
      if (entry.mode === 'borderless') run(lua.restoreUnlessMaximised(window.address), 'maximising');
      setMode(entry, 'window');
    };
    if (action === 'window') { if (entry.mode !== 'window') leave(); return true; }
    if (action === 'maximise') {
      if (entry.mode !== 'window') { leave(); return true; }
      toggleMaximised();
      return true;
    }
    if (action === entry.mode) { leave(); return true; }
    // Leaving a window: whether it's maximised now, noted in Hyprland for coming back.
    const lines = entry.mode === 'window' ? [lua.noteMaximised(window.address)] : [];
    if (action === 'borderless') {
      if (entry.mode === 'fullscreen') lines.push(lua.fullscreen(window.address, 'fullscreen', 'unset'));
      lines.push(lua.setMaximised(window.address));
      entry.maximised = true;
      run(lines.join('; '), 'borderless');
      setMode(entry, 'borderless');
    } else {
      lines.push(lua.fullscreen(window.address, 'fullscreen', 'set'));
      run(lines.join('; '), 'fullscreen');
      setMode(entry, 'fullscreen');
    }
    return true;
  }
  /** A window's mode, said to its page (its title bar hidden or shown). `seen`: Hyprland has shown it so since. */
  function setMode(entry, mode) {
    entry.mode = mode;
    entry.seen = false;
    if (!entry.contents.isDestroyed()) entry.contents.send('panel-window:chrome', { mode });
  }

  // Where each window goes as it maps, told to Hyprland ahead (hypr.cjs placeOnOpen): it shows there from
  // its first frame, maximised if it was, not first where Hyprland put it (12 Oct: Settings centred, then
  // maximised). Every panel's and `adoptable`'s ([id, title]: Settings'), said again as any changes; only
  // for windows of Atmos's own process (`selfPid`), never another app's titled the same.
  let openPlacesSaid = '';
  function tellOpenPlaces() {
    const a = area?.();
    if (!a) return;
    const titles = [...[...specs()].map(([id, spec]) => [keptAs(id, spec), spec.label]), ...adoptable()];
    const places = [];
    for (const [id, title] of titles) {
      const place = geometry.placeFor(id, a, 0);
      if (typeof title === 'string' && place) places.push({ title, x: place.x, y: place.y, width: place.width, height: place.height, maximised: place.maximized === true });
    }
    let text;
    // With it once a login (Lua's guard): Hyprland saying when it squares or rounds a window's corners (hypr.cjs squareSignal).
    try { text = `${lua.squareSignal()}; ${lua.placeOnOpen(places.filter(place => /^[A-Za-z0-9 ._-]{1,60}$/.test(place.title)), selfPid)}`; } catch (error) { warn(`[panel-windows] places: ${error.message}`); return; }
    if (text === openPlacesSaid) return;
    openPlacesSaid = text;
    void hyprEval(text).catch(error => { openPlacesSaid = ''; warn(`[panel-windows] places: ${error.message}`); });
  }

  /** Placed where it goes once Hyprland has it (unless the open hook did); then followed (where it is is what the next opening uses). */
  function follow(list) {
    tellOpenPlaces();
    for (const [id, entry] of open) {
      const window = list.find(item => item.kind === 'panel' && item.panel === id);
      if (!window) continue;
      if (!entry.placed) {
        entry.placed = true;
        const { x, y, width, height, maximized } = entry.place;
        // Maximised when it was last closed: so again, from where it was before.
        if (maximized) entry.maximised = true;
        void hyprEval(lua.placeUnlessOpened(window.address, { x, y, width, height }, maximized === true)).catch(error => warn(`[panel-windows] placing ${id}: ${error.message}`));
        continue;
      }
      if (window.workspace?.name?.startsWith('special:') || !window.at || !window.size) continue;
      geometry.remember(keptAs(id, entry.spec), { x: window.at[0], y: window.at[1], width: window.size[0], height: window.size[1] }, { maximized: fillsArea(window) ?? entry.maximised });
    }
  }
  model.onChange(follow);

  return {
    /** Its window: made, or brought forward. Returns false for a panel that has none. */
    open(id, { newTab = false } = {}) {
      const spec = specs().get(id);
      if (!spec) return false;
      const entry = open.get(id);
      if (entry && !entry.win.isDestroyed()) {
        // Running in the background: shown again where it was.
        if (entry.hidden) { entry.hidden = false; entry.shown = true; entry.win.show(); onApps(); return true; }
        const window = windowOf(id);
        if (window) bringForward(window.address);
        else entry.win.focus();
        if (newTab) entry.contents.send('panel-window:new-tab');
        return true;
      }
      return !!create(id, spec);
    },
    /**
     * A panel's own window full screen, or not (Atmos Files' viewer):
     * Hyprland's fullscreen of that window, found by its contents. Returns
     * whether it's asked to be so now.
     */
    fullscreen(contents, on) {
      const found = entryOf(contents);
      if (!found || found[1].adopted) return false;
      const window = windowOf(found[0]);
      if (!window) return false;
      void hyprEval(lua.fullscreen(window.address, 'fullscreen', on ? 'set' : 'unset')).catch(error => warn(`[panel-windows] fullscreen ${found[0]}: ${error.message}`));
      return on;
    },
    /**
     * What the window model says of a panel's window now (main.js, as it
     * changes): `maximised` (the work area's place), `fullscreen`. A mode
     * it was seen in and has left another way (dragged off, a key of
     * Hyprland's) is let go, and its title bar shown again.
     */
    settle(id, { maximised, fullscreen }) {
      const entry = open.get(id);
      if (!entry || entry.adopted || entry.mode === 'window') return;
      const now = entry.mode === 'fullscreen' ? fullscreen : maximised;
      if (now) { entry.seen = true; return; }
      if (!entry.seen) return; // not there yet (Hyprland does it on its next tick)
      if (entry.mode === 'borderless') entry.maximised = false;
      setMode(entry, 'window');
    },
    /** A panel window's mode now: 'window', 'borderless' or 'fullscreen' (tests, main.js). */
    modeOf: id => open.get(id)?.mode ?? null,
    /**
     * A button on its own title bar (the sender's own window only). Into
     * borderless or full screen only just after a real click or key in that
     * window, as the main process saw it (`actedJustNow(contents)`): F11 can
     * come from the panel's frame through its page, and a frame's script can
     * make one up. Back to a window always.
     */
    control(event, action) {
      if (!PANEL_ACTIONS.includes(action)) return false;
      const found = entryOf(event?.sender);
      if (!found || found[1].adopted) return false;
      if (TAKES_OVER.includes(action) && found[1].mode !== action && !actedJustNow(found[1].contents)) return false;
      return controlEntry(found[0], found[1], action);
    },
    /**
     * A window the desktop page made (Settings', 7b), kept as a panel's
     * window is: placed where it was last, followed, on the taskbar and in
     * Alt+Tab (by `spec.label`), its buttons through `controlOf`. Closing it
     * quits it. Returns false if one with that id is open already.
     */
    adopt(id, win, spec) {
      if (open.has(id) || win.isDestroyed()) return false;
      const place = geometry.placeFor(id, area(), [...open.values()].filter(entry => !entry.hidden).length);
      // As made: placed by Hyprland once it has mapped, as a panel's window is.
      win.setMinimumSize(spec.minWidth || 360, spec.minHeight || 240);
      open.set(id, { win, contents: win.webContents, spec: { ...spec, resident: false }, adopted: true, placed: false, place, maximised: false, mode: 'window', hidden: false, shown: true, quitting: false });
      win.on('closed', () => {
        if (open.get(id)?.win === win) open.delete(id);
        onApps();
      });
      onApps();
      return true;
    },
    /** One of the desktop page's windows' buttons (`adopt`), said by that page: minimise, maximise, close, focus. */
    controlOf(id, action) {
      // (Its own title bar is the desktop page's: no borderless or fullscreen there.)
      if (!['minimise', 'maximise', 'close', 'focus'].includes(action)) return false;
      const entry = open.get(id);
      if (!entry?.adopted || entry.win.isDestroyed()) return false;
      return controlEntry(id, entry, action);
    },
    /** A panel's window closed (as its own close button does), if it's open. */
    close(id) {
      const entry = open.get(id);
      if (!entry || entry.win.isDestroyed()) return false;
      entry.win.close();
      return true;
    },
    /** The page of a panel's window ({ contents, adopted }: an adopted one's is the desktop page's child), or null. */
    pageOf: id => { const entry = open.get(id); return entry && !entry.win.isDestroyed() ? { contents: entry.contents, adopted: entry.adopted === true } : null; },
    /** The window model's window for the sender's own window (its title bar's snap layouts), or null. */
    windowFor(event) {
      const found = entryOf(event?.sender);
      return found && !found[1].adopted ? windowOf(found[0]) : null;
    },
    /** The window model's window for one the desktop page made (`adopt`: Settings'), or null. */
    windowOfId: id => (open.get(id)?.adopted ? windowOf(id) : null),
    /**
     * What its own page shows in its title bar: { id, label, ref, icon, app (its engine here too), titleBar (its panel is it), web (its web pages here), settings }.
     */
    infoFor(event) {
      const found = entryOf(event?.sender);
      if (!found || found[1].adopted) return null;
      const spec = specs().get(found[0]);
      return spec ? { id: spec.panel || found[0], window: found[0], label: spec.label, ref: spec.ref, icon: spec.icon, app: spec.resident === true, titleBar: spec.titleBar === true, web: spec.web === true, settings: spec.settingsOnly === true } : null;
    },
    /** Which panel's window an Atmos window of this title is (the window model's `panelOf`). */
    panelOf(title) {
      for (const [id, entry] of open) if (entry.spec?.label === title) return id;
      return null;
    },
    isOpen: id => open.has(id),
    /** What an open window is: its spec (a panel's, or the one it was adopted with), or null. */
    specOf: id => open.get(id)?.spec || null,
    /** As Atmos starts: the apps that run from the start (Atmos Browser), made hidden, their engines running. */
    startResident() {
      for (const [id, spec] of specs()) if (spec.resident && !open.has(id)) create(id, spec, { show: false });
    },
    /** Quit an app (a panel's window): its window ends, whatever closing it does. */
    quit(id) {
      const entry = open.get(id);
      if (!entry || entry.win.isDestroyed()) return false;
      entry.quitting = true;
      entry.win.close();
      return true;
    },
    /** What closing its window does: 'hide' (it keeps running) or 'quit'. */
    closeChoice: id => closeChoice(id),
    setCloseChoice(id, value) { const spec = specs().get(id); if (!spec) return false; const done = closes.set(keptAs(id, spec), value); onApps(); return done; },
    /**
     * The apps with windows now, for the taskbar: [{ id, label, icon, hidden,
     * closes ('hide' | 'quit', or null: it always quits), app }].
     * One made hidden as Atmos started and never shown isn't
     * one yet (Atmos Browser at login): its entry comes once you've had it.
     */
    apps() {
      return [...open].filter(([, entry]) => entry.shown).map(([id, entry]) => {
        const spec = entry.spec || {};
        return { id, label: spec.label || id, icon: spec.icon || null, hidden: entry.hidden === true, closes: entry.adopted ? null : closeChoice(id, spec), app: spec.resident === true };
      });
    },
    /** The window holding an extension's app (its boot frame there), for the relay. */
    contentsFor(ref) {
      for (const [, entry] of open) if (entry.spec?.ref === ref && !entry.spec.settingsOnly && !entry.contents.isDestroyed()) return entry.contents;
      return null;
    },
    /** Atmos quitting: nothing hides any more. */
    quitting() { stopping = true; },
    /**
     * rev/restack: each panel window back on the screen (in the work area),
     * where it went off it; one maximised is left to Hyprland's rescue.
     * Returns how many were put back.
     */
    rescue(fit) {
      let moved = 0;
      for (const [id, entry] of open) {
        const window = windowOf(id);
        if (!window?.at || !window?.size || entry.maximised || window.workspace?.name?.startsWith('special:')) continue;
        const now = { x: window.at[0], y: window.at[1], width: window.size[0], height: window.size[1] };
        const fitted = fit(now, area());
        if (fitted.x !== now.x || fitted.y !== now.y || fitted.width !== now.width || fitted.height !== now.height) {
          moved += 1;
          void hyprEval(lua.placeWindow(window.address, fitted)).catch(error => warn(`[panel-windows] putting ${id} back: ${error.message}`));
        }
      }
      return moved;
    },
    /** Atmos quitting: where each is, on disk. */
    stop() { geometry.flush(); },
  };
}

module.exports = { createPanelWindowHost, ownWindowTitle, ownWindowId, readsAsAtmos };
