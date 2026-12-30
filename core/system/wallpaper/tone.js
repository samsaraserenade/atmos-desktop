/**
 * The wallpaper's average colour, as it shows, for the shell's windows
 * (core/js/core/wallpaper-tone.js; js/shell/intro.js), and its colours across
 * the screen for the ambient edge light (main.js tells Atmos's plugin): sent as
 * the wallpaper or its adjustments change, once they've settled.
 */
import { subscribe, stillKey, averageColour, colourGrid, imageKind, screenLook } from './engine.js';
import { glowFrom } from 'atmos-core/core/wallpaper-tone.js';

// The ambient edge light's grid (core/system/appearance/edge-light-presets.cjs TONE_COLS × TONE_ROWS).
const GRID_COLS = 6, GRID_ROWS = 4;

const QUIET_MS = 1500;
const RETRY_MS = 5000, RETRIES = 12;

/** The wallpaper as it's drawn, said to the other screens' as it changes. */
export function watchLook(context) {
  const link = window.atmosCore?.shellLink;
  if (!link) return;
  let sent = null;
  const say = () => {
    const look = screenLook(), said = JSON.stringify(look);
    if (said === sent) return;
    sent = said;
    link.send('wallpaper-look', look);
  };
  context.onCleanup(subscribe(say));
  // A video waits there while it waits here (a game, the lock screen).
  const off = window.atmosCore.wallpaper?.onVisibility?.(() => queueMicrotask(say));
  if (off) context.onCleanup(off);
}

export function watchTone(context) {
  const link = window.atmosCore?.shellLink;
  if (!link) return;
  let sent = null, timer = null, retries = 0;
  const run = async () => {
    timer = null;
    const key = stillKey();
    if (key === sent) return;
    const rgb = await averageColour().catch(() => null);
    // Not drawn though there is a wallpaper (a video with no frame yet): tried again in a while, a few times.
    if (!rgb && imageKind() !== 'none' && retries++ < RETRIES) { timer = setTimeout(run, RETRY_MS); return; }
    retries = 0;
    sent = key;
    // …and its colours across the screen as lights (each part's hue; null where it's grey), for the ambient edge light.
    const cells = rgb ? await colourGrid(GRID_COLS, GRID_ROWS).catch(() => null) : null;
    link.send('wallpaper-tone', { rgb, grid: cells ? cells.map(cell => glowFrom(cell)) : null });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(run, QUIET_MS); };
  context.onCleanup(subscribe(soon));
  context.onCleanup(() => clearTimeout(timer));
  soon();
}
