/**
 * Tabs dragged along their strip, one way everywhere (Files, Terminal, the
 * taskbar's apps, Atmos Browser; down a list too, Files' Places; extensions import it from
 * /__atmos/tab-drag.js). Past a few pixels a press is a drag: the item held
 * follows the pointer along the strip, the others slide aside for it; let
 * go, the new order is the caller's to take, and every item glides from
 * where it was drawn to its place. Escape puts it back. The click a drop makes is swallowed.
 *
 *   const drag = tabDrag(strip, {
 *     items: '.my-tab',              // the strip's movable elements
 *     ignore: '.my-tab-close',       // presses here never drag
 *     key: el => el.dataset.id,      // the same item across a redraw (for the glide)
 *     onDrop(item, from, to) { … },  // take the order (to may be from) and redraw
 *   });
 *   function render() { if (drag.dragging) return; … }  // drawn again on the drop
 *
 * Other options: `onPress(item, event)` (a press on an item, before any
 * drag), `onStart(item)` (the press became a drag), `onRelease(item)` (let
 * go without dragging: a click. With `capture` 'press' the item gets the
 * click, never a button inside it, so choose a tab here), `capture` ('press',
 * default, or 'move': when the pointer is captured to the item), `glide` (false: no glide on the drop),
 * `axis` ('y': a list, dragged up and down),
 * `strip`/`held` (the classes while dragging: 'is-dragging', 'dragging').
 * CSS gives the others' slide (a transform transition while the strip has
 * its class). Returns { pressed, dragging, dispose() }.
 */
const FROM_PX = 6;
const SLIDE = 'transform .16s cubic-bezier(.2, .7, .2, 1)';

export function tabDrag(strip, {
  items, ignore = null, key = el => el, capture = 'press', glide = true, axis = 'x',
  strip: stripClass = 'is-dragging', held: heldClass = 'dragging',
  onPress, onStart, onDrop, onRelease,
} = {}) {
  const list = axis === 'y';
  const pointAt = event => (list ? event.clientY : event.clientX);
  const slid = by => (list ? `translateY(${by}px)` : `translateX(${by}px)`);
  /** An item's place along the strip; down a list, its top is its `left`. */
  const placeOf = el => { const { left, right, width, top, bottom, height } = el.getBoundingClientRect(); return list ? { left: top, right: bottom, width: height } : { left, right, width }; };
  let press = null;     // { item, x, pointer, moved, els, from, to, rects, step }
  let swallow = false;  // the click a drop makes isn't one

  function down(event) {
    swallow = false;
    if (event.button !== 0 || press) return;
    const item = event.target.closest(items);
    if (!item || !strip.contains(item) || (ignore && event.target.closest(ignore))) return;
    press = { item, x: pointAt(event), pointer: event.pointerId, moved: false };
    if (capture === 'press') tryCapture(item, event.pointerId);
    onPress?.(item, event);
  }
  function move(event) {
    if (!press || press.pointer !== event.pointerId) return;
    const dx = pointAt(event) - press.x;
    if (!press.moved) {
      if (Math.abs(dx) < FROM_PX) return;
      const els = [...strip.querySelectorAll(items)];
      if (els.length < 2 || !els.includes(press.item)) return;
      press.moved = true;
      press.els = els;
      press.from = press.to = els.indexOf(press.item);
      press.rects = els.map(placeOf);
      const gap = parseFloat(getComputedStyle(press.item.parentElement)[list ? 'rowGap' : 'columnGap']);
      press.step = press.rects[press.from].width + (Number.isFinite(gap) ? gap : 0);
      if (capture === 'move') tryCapture(press.item, event.pointerId);
      window.addEventListener('keydown', escape, true);
      strip.classList.add(stripClass);
      press.item.classList.add(heldClass);
      onStart?.(press.item);
    }
    // Along the strip only, from the first one's place to the last one's.
    const { rects, from } = press, own = rects[from];
    const shift = Math.max(rects[0].left - own.left, Math.min(rects.at(-1).right - own.right, dx));
    press.item.style.transform = slid(shift);
    const to = press.to = dropIndex(rects, from, shift);
    press.els.forEach((el, index) => {
      if (index === from) return;
      const moves = from < to ? (index > from && index <= to ? -press.step : 0) : (index >= to && index < from ? press.step : 0);
      el.style.transform = moves ? slid(moves) : '';
    });
  }
  function escape(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    drop(false);
  }
  function up(event) {
    // The click straight after (none if let go off the strip).
    if (swallow) setTimeout(() => { swallow = false; }, 0);
    if (!press || press.pointer !== event.pointerId) return;
    if (!press.moved) { const { item } = press; press = null; onRelease?.(item); return; }
    drop(event.type === 'pointerup');
    setTimeout(() => { swallow = false; }, 0);
  }
  /** The drag's end: at its new place, or (`taken` false) where it was. */
  function drop(taken) {
    const done = press;
    press = null;
    swallow = true;
    window.removeEventListener('keydown', escape, true);
    // Where each is drawn now, before the order changes.
    const before = new Map(done.els.map(el => [key(el), placeOf(el).left]));
    for (const el of done.els) el.style.transform = '';
    strip.classList.remove(stripClass);
    done.item.classList.remove(heldClass);
    onDrop?.(done.item, done.from, taken ? done.to : done.from);
    if (!glide || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of strip.querySelectorAll(items)) {
      const was = before.get(key(el));
      const delta = was === undefined ? 0 : was - placeOf(el).left;
      if (Math.abs(delta) < 1) continue;
      el.style.transition = 'none';
      el.style.transform = slid(delta);
      void el.offsetWidth;
      el.style.transition = SLIDE;
      el.style.transform = '';
      el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
    }
  }
  function click(event) {
    if (!swallow) return;
    swallow = false;
    event.stopImmediatePropagation();
    event.preventDefault();
  }

  strip.addEventListener('pointerdown', down);
  strip.addEventListener('pointermove', move);
  strip.addEventListener('pointerup', up);
  strip.addEventListener('pointercancel', up);
  strip.addEventListener('click', click, true);
  return {
    /** A press on an item, dragging or not. */
    get pressed() { return press !== null; },
    /** An item being dragged: draw the strip again once it's dropped. */
    get dragging() { return Boolean(press?.moved); },
    dispose() {
      window.removeEventListener('keydown', escape, true);
      strip.removeEventListener('pointerdown', down);
      strip.removeEventListener('pointermove', move);
      strip.removeEventListener('pointerup', up);
      strip.removeEventListener('pointercancel', up);
      strip.removeEventListener('click', click, true);
    },
  };
}

/**
 * Where a dragged item goes: `rects` the items as drawn ({ left, width }),
 * `from` the dragged one's place, `shift` how far it's been moved. Two of a
 * width change places once their middles meet (as on Windows). With a wide
 * one and a narrow one (the taskbar's slots), once the edge that leads is
 * as far past the other's middle as half the narrower: so either can pass
 * the other, at the ends too. Returns its new place.
 */
export function dropIndex(rects, from, shift) {
  const own = rects[from], left = own.left + shift, right = left + own.width;
  let to = 0;
  rects.forEach((other, index) => {
    if (index === from) return;
    const middle = other.left + other.width / 2, half = Math.min(own.width, other.width) / 2 - 0.5;
    if (index < from ? left > middle - half : right >= middle + half) to += 1;
  });
  return to;
}

function tryCapture(el, pointer) {
  try { el.setPointerCapture(pointer); } catch { /* let go already */ }
}
