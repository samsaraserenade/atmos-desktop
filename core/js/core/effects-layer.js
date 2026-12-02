/**
 * Extensions' effects (SDK 1.12): each an extension's frame over the work
 * area (the screen above the taskbar), in the desktop
 * page's own child window "Atmos Effects" (surface-window.js), drawn over
 * the apps and under the taskbar and Atmos's popups (so their
 * glass is never blurred again for it). The window is open while at least
 * one effect runs, and never takes a click or a key (main.js,
 * linux/hyprland.lua). It's in screenshots, as anything on the screen is.
 *
 * Each frame hears where the apps' windows are (atmos.surface.onWindows):
 * rectangles in its own coordinates, bottom to top, each with an id of the
 * effects' own (the same window as it moves), and whether it's shown at all
 * (not under a fullscreen window nor while the screen is locked), from the
 * main process (effects-scene.cjs).
 *
 *   addEffect(key, mount) → remove()
 *     mount(container) → { post(message), dispose() }, a frame made in `container`
 *
 * Only in the Atmos session with the shell's windows; elsewhere an effect
 * isn't shown.
 */
import { openSurfaceWindow, surfaceWindowsHere } from './surface-window.js';

const effects = new Map(); // key -> { container, frame }
let surface = null;         // { win, doc, onGone } while open
let opening = null;
let scene = { shown: false, floor: null, windows: [] };
let watching = false;

/** What a frame is told: the scene, a copy. */
const told = () => ({ ...scene, windows: scene.windows.map(window => ({ ...window })) });

function tellAll() {
  for (const { frame } of effects.values()) frame?.post({ topic: 'windows', payload: told() });
}

function watch() {
  if (watching) return;
  watching = true;
  const effectsApi = window.atmosCore?.effects;
  void Promise.resolve(effectsApi?.scene?.()).then(value => { if (value) { scene = value; tellAll(); } }, () => {});
  effectsApi?.onScene?.(value => { if (value && typeof value === 'object') { scene = value; tellAll(); } });
}

async function openWindow() {
  if (surface) return surface;
  if (!opening) {
    opening = openSurfaceWindow('effects').then(opened => {
      opening = null;
      if (!opened) return null;
      // Every effect gone while it opened (18 Nov): their remove() found no window to close, so it isn't kept for none.
      if (!effects.size) { try { opened.win.close(); } catch { /* gone */ } return null; }
      surface = opened;
      opened.onGone(() => {
        surface = null;
        // Closed while effects still run (a crash, a key): another, with them in it.
        if (effects.size) setTimeout(() => { void remountAll(); }, 500);
      });
      return opened;
    });
  }
  return opening;
}

async function mountIn(key, entry) {
  const opened = await openWindow();
  if (!opened || effects.get(key) !== entry) return;
  entry.container = opened.doc.createElement('div');
  entry.container.className = 'atmos-effect';
  opened.doc.body.append(entry.container);
  entry.frame = entry.mount(entry.container);
  void Promise.resolve(entry.frame?.ready).then(() => entry.frame?.post({ topic: 'windows', payload: told() }));
}

async function remountAll() {
  for (const [key, entry] of effects) {
    entry.frame?.dispose();
    entry.frame = null;
    entry.container = null;
    await mountIn(key, entry);
  }
}

/** An effect shown (its extension's frame, made by `mount`); returns what takes it away again. */
export function addEffect(key, mount) {
  if (!surfaceWindowsHere()) return () => {};
  effects.get(key)?.remove();
  watch();
  const entry = { mount, container: null, frame: null, remove: null };
  entry.remove = () => {
    if (effects.get(key) !== entry) return;
    effects.delete(key);
    entry.frame?.dispose();
    entry.container?.remove();
    // The last one gone: its window too.
    if (!effects.size && surface) { const win = surface.win; surface = null; try { win.close(); } catch { /* gone */ } }
  };
  effects.set(key, entry);
  void mountIn(key, entry);
  return entry.remove;
}
