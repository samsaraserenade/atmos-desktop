/**
 * The launcher's rail moving (launcher/bar.js; css/shell.css .bar-window[data-rail]):
 * the taskbar's corner bending up the screen's edge as it opens, uncovering
 * the icons already standing on it; the name sliding out of the chosen one as
 * you move, and as you type, what no longer matches collapsing and the rail
 * shrinking.
 *
 * All of it inside the launcher's window, which stays one size while it's open:
 * Hyprland is never asked for anything frame by frame. The rows are drawn again
 * from what the bar's logic says, so what moves is worked out from where
 * everything just was (mid-flight included): the same rows drawn again move nothing.
 */
const RING_DOWN = Math.log(1000); // how far a spring has died away by its end: a thousandth

/**
 * A spring as a CSS easing: `linear()` through its step response, settled at the
 * end. `damping`, its ratio: 1 never overshoots, .6 by about 9%. Pure.
 */
export function springEasing(damping = 0.65, samples = 40) {
  const rate = RING_DOWN; // the envelope e^(-rate t) over t from 0 to 1
  const frequency = (rate / damping) * Math.sqrt(1 - damping * damping);
  const at = t => 1 - Math.exp(-rate * t) * (Math.cos(frequency * t) + (rate / frequency) * Math.sin(frequency * t));
  const stops = Array.from({ length: samples + 1 }, (_, index) => (index === 0 ? 0 : index === samples ? 1 : Number(at(index / samples).toFixed(4))));
  return `linear(${stops.join(', ')})`;
}

const SPRING = springEasing(0.62);
const OVER = 0.084; // how far past its place SPRING goes, of the way it came
const SETTLE = springEasing(0.98); // as quick, and never past it
const RISE = springEasing(0.74);
// Opening: nearly all the way in the first third (some 80 ms), then settling, a few points over at most.
const OPEN = springEasing(0.82);
const OPEN_MS = 240;
// The rail's own box, what's to its right (the chosen one's name) and the pixel it covers of the taskbar under it (shell.css:
// cut off at its foot, which is half a pixel at 125 %, that was a dark line until it had risen), nothing above its rising edge.
const UNDER_EDGE = 'inset(0 -600px -2px 0)';
const OUT = 'cubic-bezier(.2,.8,.2,1)';
const POP = [{ opacity: 0, transform: 'translateY(14px) scale(.6)' }, { opacity: 1, transform: 'none' }];
const REVEAL = [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }];

const center = element => { const box = element.getBoundingClientRect(); return box.top + box.height / 2; };
const keyOf = item => item.querySelector('.command-bar-item-title')?.textContent ?? '';

/**
 * The chosen row's band, `way` px from its place with `room` px of rail beyond it: a spring, unless that would take it
 * out of the rail (31 Dec: from the last icon round to the first it went 20 px over the top, and back). Pure.
 */
export const bandEasing = (way, room) => (Math.abs(way) * OVER > Math.max(0, room) + 0.5 ? SETTLE : SPRING);

/** The rail in `list`, inside `root`; `field`, what's typed in. */
export function railMotion({ root, list }) {
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Where everything is now, to move from, before the rows are drawn again: null with no rail showing. */
  function measure() {
    if (!root.hasAttribute('data-rail')) return null;
    const rows = new Map();
    for (const item of list.querySelectorAll('.command-bar-item')) rows.set(keyOf(item), { item, center: center(item) });
    const active = list.querySelector('.command-bar-item.active');
    const { height, bottom } = list.getBoundingClientRect();
    return { height, bottom, rows, active: active ? center(active) : null };
  }

  /** What's gone from the rail, shrinking away where it was, in `box` (the rail's, as it closes over them). */
  function leave({ item, center: at }, box, bottom) {
    const icon = item.querySelector('.command-bar-item-icon');
    if (!icon) return;
    const ghost = document.createElement('div');
    ghost.className = 'bar-rail-ghost';
    ghost.style.bottom = `${Math.round(bottom - at)}px`;
    ghost.append(icon);
    box.append(ghost);
    ghost.animate([{ opacity: 1, transform: 'translateY(50%) scale(1)' }, { opacity: 0, transform: 'translateY(50%) scale(.55)' }], { duration: 130, easing: 'ease-in', fill: 'forwards' });
  }

  /**
   * The rail as it opens: one move, its edge rising from the taskbar over the icons and the chosen one's name, which
   * are where they'll be from the first frame (14 Nov; the icons came one by
   * one over 400 ms, the name last, and the field went away again to fade in). Nothing waits on anything else.
   */
  function open() {
    const rise = list.animate({ height: ['0px', `${list.getBoundingClientRect().height}px`], clipPath: [UNDER_EDGE, UNDER_EDGE] }, { duration: OPEN_MS, easing: OPEN, fill: 'backwards' });
    // Off the screen a window may get no frames: held at its start until it has one (Hyprland placing it isn't instant).
    rise.pause();
    requestAnimationFrame(() => requestAnimationFrame(() => rise.play()));
  }

  /** The rows drawn again: each from where it was; what's new pops in, what's gone leaves, the rail's top follows. */
  function change(from, items) {
    // Still moving from the key before: from here on it's this one's (`from` has where it had got to), or what's
    // measured below would be that move's halfway, and not where the rail ends.
    for (const running of list.getAnimations()) running.cancel();
    const height = list.getBoundingClientRect().height;
    const kept = new Set();
    // Measured before anything's set moving: a row's own move would count twice. All of them first (18 Nov): each
    // animate() below dirties the style, so measuring between them worked the page's style out again per row.
    const active = list.querySelector('.command-bar-item.active');
    const activeAt = active ? center(active) : 0;
    const centers = items.map(center);
    // The band's whole way, and the rail beyond where it stops, on the side it's going to.
    const way = active && from.active !== null ? from.active - activeAt : 0;
    const bounds = list.getBoundingClientRect(), half = active ? active.getBoundingClientRect().height / 2 : 0;
    const easing = bandEasing(way, way > 0 ? activeAt - half - bounds.top : bounds.bottom - activeAt - half);
    let activeMoved = 0;
    for (const [index, item] of items.entries()) {
      const key = keyOf(item);
      const was = from.rows.get(key);
      if (!was) { item.animate(POP, { duration: 260, easing: SPRING }); continue; }
      kept.add(key);
      const moved = was.center - centers[index];
      if (item === active) activeMoved = moved;
      if (Math.abs(moved) > 0.5) item.animate({ transform: [`translateY(${moved}px)`, 'none'] }, { duration: 320, easing: item === active ? easing : SPRING });
    }
    const edge = [{ height: [`${from.height}px`, `${height}px`] }, { duration: 320, easing: RISE }];
    if (Math.abs(from.height - height) > 0.5) list.animate(...edge);
    // Cut off by the rail's edge as it comes down (31 Dec: they hung over the wallpaper, the rail already below them).
    const close = box => { for (const running of box.getAnimations()) running.cancel(); box.animate(...edge).onfinish = () => box.remove(); };
    for (const box of root.querySelectorAll('.bar-rail-leaving')) close(box); // typed fast: those still going, by the edge as it is now
    const gone = [...from.rows].filter(([key]) => !kept.has(key));
    if (gone.length && height > 0.5) {
      const box = document.createElement('div');
      box.className = 'bar-rail-leaving';
      box.style.bottom = `${root.getBoundingClientRect().bottom - from.bottom}px`;
      root.append(box);
      for (const [, row] of gone) leave(row, box, from.bottom);
      close(box);
    }
    // The chosen one's band and name go from one to the next as one thing; a name that wasn't there slides out.
    const name = active?.querySelector('.command-bar-item-text');
    if (!active || !name) return;
    if (from.active === null) { name.animate(REVEAL, { duration: 200, easing: OUT }); return; }
    const glide = from.active - activeAt - activeMoved;
    if (Math.abs(glide) <= 0.5) return;
    // In step with its row's own move (the same time, the same spring), or the band would wander as the two cancel out.
    const timing = { duration: activeMoved ? 320 : 240, easing };
    const move = { transform: [`translateY(${glide}px)`, 'none'] };
    active.animate(move, { ...timing, pseudoElement: '::before' });
    name.animate(move, timing);
  }

  return {
    measure,
    /** After the rows are drawn. `opening`: the launcher just opened. */
    play(from, { opening = false } = {}) {
      if (still() || !root.hasAttribute('data-rail')) return;
      const items = [...list.querySelectorAll('.command-bar-item')];
      if (opening || !from) open();
      else change(from, items);
    },
    /** It closed: nothing left over. */
    clear() { for (const ghost of root.querySelectorAll('.bar-rail-leaving')) ghost.remove(); },
  };
}
