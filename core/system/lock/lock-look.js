/**
 * The lock screen's look (linux/programs/atmos-lock, linux/system/hyprlock.conf): the theme's colours, font and corners, and a still
 * of the wallpaper as it shows here, for the main process to keep (lock-look.cjs) where the lock screen reads it when
 * Atmos can't be asked: at Super+L, and when the computer starts, before Atmos does. Sent once things have settled
 * (2 s after the last change, at most a minute after the first: a slider dragged, or a wire that never rests); the
 * still drawn again only when the wallpaper or its adjustments changed. Outside the Atmos session the main process
 * answers false at once, and nothing more is sent.
 */
import { onAppearanceChange, getThemeColours, getWindowCorners } from 'atmos-core/theme/appearance.js';
import { subscribe, stillKey, renderStill, imageKind } from '../wallpaper/engine.js';

const QUIET_MS = 2000;
const AT_MOST_MS = 60_000;
// The still at the screen's own pixels, up to 4K's.
const MAX_WIDTH = 3840;
const FONT = /^[A-Za-z0-9][A-Za-z0-9 ._&+-]{0,63}$/;

const tripletOf = hex => [1, 3, 5].map(at => parseInt(String(hex).slice(at, at + 2), 16)).join(',');

// fontconfig's names for the generic families, which it knows as they are.
const GENERIC = new Set(['sans-serif', 'serif', 'monospace']);
// The families installed (fontconfig, through Core: system-fonts.cjs), asked once.
let installed = null;

/**
 * The family the page's font stack draws with, as the lock screen can name it: the first in the stack that's
 * installed, as Chromium picks (Default's "'JetBrains Mono', 'JetBrainsMono Nerd Font', sans-serif" is the Nerd
 * Font where only that is: on 27 Oct "JetBrains Mono" went to the lock screen, which drew Noto Sans Mono), else the
 * stack's generic family, else Noto Sans. An imported font, Atmos's own, isn't fontconfig's: its stack's next.
 */
async function fontFamily() {
  const stack = getComputedStyle(document.documentElement).getPropertyValue('--app-font-family');
  const families = stack.split(',').map(name => name.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
  installed ??= await Promise.resolve(window.atmosCore?.systemFonts?.())
    .then(list => new Set((list?.fonts || []).map(font => font.family)), () => new Set());
  const family = families.find(name => installed.has(name)) || families.find(name => GENERIC.has(name)) || 'Noto Sans';
  return FONT.test(family) ? family : 'Noto Sans';
}

/** The look now, as lock-look.cjs takes it (its still apart). */
async function lookNow() {
  const colours = getThemeColours();
  const css = getComputedStyle(document.documentElement);
  return {
    ink: tripletOf(colours.text), surface: tripletOf(colours.background),
    workspace: css.getPropertyValue('--workspace-rgb').replace(/\s+/g, ''),
    tint: colours.tint, negative: colours.negative,
    font: await fontFamily(), corners: Math.max(0, Math.min(24, Math.round(Number(getWindowCorners()) || 0))),
  };
}

/** Kept in step from the wallpaper's boot (boot.js), for as long as `context` lasts. */
export function watchLockLook(context) {
  const send = window.atmosCore?.lockLook;
  if (typeof send !== 'function') return;
  let timer = null, firstAt = 0, running = false, again = false, stopped = false;
  let sentLook = null, sentStill = null, retries = 0;
  const run = async () => {
    timer = null;
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try {
      const look = await lookNow();
      const lookKey = JSON.stringify(look);
      // The first time, the look alone: false outside the session, before any still is drawn.
      if (sentLook === null) {
        if (!await send(look)) { stopped = true; return; }
        sentLook = lookKey;
      }
      const key = stillKey();
      if (key !== sentStill) {
        const width = Math.min(MAX_WIDTH, Math.round(screen.width * devicePixelRatio));
        const height = Math.round(width * screen.height / screen.width);
        const blob = await renderStill(width, height);
        const still = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
        // Not drawn though there is a wallpaper (a video with no frame yet): tried again in a while, a few times,
        // rather than telling the lock screen there's none.
        if (still || imageKind() === 'none') {
          retries = 0;
          if (await send({ ...look, still })) { sentLook = lookKey; sentStill = key; }
        } else if (retries++ < 12) {
          setTimeout(soon, 5000);
        }
      } else if (lookKey !== sentLook && await send(look)) {
        sentLook = lookKey;
      }
    } catch (error) {
      console.warn('[wallpaper] the lock screen\'s look not sent:', error.message);
    } finally {
      running = false;
      if (again) { again = false; soon(); }
    }
  };
  const soon = () => {
    if (stopped) return;
    const now = Date.now();
    if (!timer) firstAt = now;
    clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(QUIET_MS, firstAt + AT_MOST_MS - now)));
  };
  context.onCleanup(onAppearanceChange(soon));
  context.onCleanup(subscribe(soon));
  context.onCleanup(() => { stopped = true; clearTimeout(timer); });
}
