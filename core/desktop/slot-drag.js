/**
 * The shell taskbar's slots dragged (taskbar-tray.js): along the bar, and
 * between its three places, left (after the apps), centre and right. Past a
 * few pixels a press is a drag: the slot held follows the pointer, and is
 * really in the place it would have, so the gap you see is where it lands
 * and the others make way as they would without it. Let go, it glides there.
 * The apps' icons go together: a drag along them moves one among the others
 * (pages/taskbar.js), and pulled clear of them it takes them all (takesAll).
 * (tab-drag.js is for one strip, whose order alone changes.)
 *
 *   const drag = slotDrag(bar, {
 *     onDrop() { … },    // read the places from the bar, keep them
 *     onCancel() { … },  // draw them again as they were; let go on another screen's too
 *     onOver(item, x) { … }, // at the bar's end or past it, until it's back: whether it's on another screen's taskbar now (a promise)
 *   });
 */
import { sideAt, passes } from './taskbar-model.js';

const FROM_PX = 6;
const GLIDE = { duration: 170, easing: 'cubic-bezier(.2, .7, .2, 1)' };
export const MOVABLE = ':is(.taskbar-slot, .taskbar-record, .taskbar-panels):not([hidden], :empty)';

export function slotDrag(bar, { onDrop, onCancel, onOver } = {}) {
  let press = null; // { item, x, pointer, moved, grab, shift, away, asked }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const glide = (element, from) => {
    for (const animation of element.getAnimations()) if (animation.id === 'slot-glide') animation.cancel();
    if (Math.abs(from) >= 1 && !still.matches) element.animate([{ transform: `translateX(${from}px)` }, { transform: 'none' }], { ...GLIDE, id: 'slot-glide', composite: 'add' });
  };
  // Where one is laid out, whatever is moving it at the moment.
  const span = element => ({ left: element.offsetLeft, width: element.offsetWidth });

  /** `change` made to the bar, everything it moved gliding from where it was drawn. */
  function moving(change) {
    const others = [...bar.querySelectorAll(MOVABLE)].filter(element => element !== press.item && element.offsetWidth);
    const before = others.map(element => element.getBoundingClientRect().left);
    change();
    others.forEach((element, index) => {
      for (const animation of element.getAnimations()) if (animation.id === 'slot-glide') animation.cancel();
      glide(element, before[index] - element.getBoundingClientRect().left);
    });
  }

  // The apps' icons are all taken once the pointer is past the box beside them, or this far from them: never by going a
  // little too far as one is put in another order.
  function takesAll(apps, x) {
    const near = [...apps.parentElement.querySelectorAll(MOVABLE)], at = near.indexOf(apps), rect = apps.getBoundingClientRect();
    const before = near[at - 1]?.getBoundingClientRect(), after = near[at + 1]?.getBoundingClientRect();
    return rect.left - x > (before ? Math.max(100, rect.left - before.left) : 240) || x - rect.right > (after ? Math.max(100, after.right - rect.right) : 240);
  }

  function follow(x) {
    const { item } = press, width = item.offsetWidth;
    const brand = bar.querySelector('.sidebar-footer-brand').getBoundingClientRect();
    const left = Math.max(brand.right - 8 /* its padding over the square's edge: far enough to come before a narrower one */, Math.min(bar.clientWidth - 8 - width, x - press.grab)), held = { left, width };
    const apps = bar.querySelector('.taskbar-tray[data-side="left"] > .taskbar-panels');
    const tray = bar.querySelector(`.taskbar-tray[data-side="${sideAt(left + width / 2, bar.clientWidth, apps && apps !== item ? apps.offsetLeft + apps.offsetWidth : 0)}"]`);
    const others = () => [...tray.querySelectorAll(MOVABLE)].filter(element => element !== item);
    if (item.parentElement !== tray) {
      const next = others().find(element => { const at = span(element); return at.left + at.width / 2 > left + width / 2; });
      moving(() => tray.insertBefore(item, next || null));
    }
    for (let turns = others().length; turns > 0; turns--) {
      const all = [...tray.querySelectorAll(MOVABLE)], at = all.indexOf(item);
      if (at > 0 && passes(held, span(all[at - 1]), -1)) moving(() => all[at - 1].before(item));
      else if (at < all.length - 1 && passes(held, span(all[at + 1]), 1)) moving(() => all[at + 1].after(item));
      else break;
    }
    press.shift = left - item.offsetLeft;
    item.style.transform = `translateX(${press.shift}px)`;
  }

  /** Past the bar's end: on another screen's taskbar, if there's one beside it, and not drawn here meanwhile. */
  function over(held, x) {
    const asked = held.asked = Promise.resolve(onOver(held.item, x)).catch(() => false).then(away => {
      if (held.asked !== asked) return;
      held.asked = null;
      held.away = away === true;
      held.item.style.visibility = held.away ? 'hidden' : '';
    });
  }

  bar.addEventListener('pointerdown', event => {
    const item = event.button === 0 && !press ? event.target.closest(MOVABLE) : null;
    if (item) press = { item, x: event.clientX, pointer: event.pointerId, moved: false, grab: event.clientX - item.getBoundingClientRect().left, shift: 0 };
  });
  bar.addEventListener('pointermove', event => {
    if (press?.pointer !== event.pointerId) return;
    if (!press.moved) {
      const { item } = press, apps = item.matches('.taskbar-panels');
      if (apps ? !takesAll(item, event.clientX) : Math.abs(event.clientX - press.x) < FROM_PX) return;
      press.moved = true;
      // The one icon let go, where it was (tab-drag.js); then all of them catch up with the pointer.
      if (apps) { item.dispatchEvent(new PointerEvent('pointercancel', { pointerId: event.pointerId })); glide(item, press.x - event.clientX); }
      // The bar has the pointer: the slot itself changes parents on the way, which would let go of it.
      try { bar.setPointerCapture(event.pointerId); } catch { /* let go already */ }
      press.item.classList.add('is-dragging');
    }
    if (onOver && (press.away || press.asked || event.clientX <= 0 || event.clientX >= bar.clientWidth - 1)) over(press, event.clientX);
    if (!press.away) follow(event.clientX);
  });
  const up = async event => {
    if (press?.pointer !== event.pointerId) return;
    const held = press, { item, moved } = held;
    if (!moved) { press = null; return; }
    held.pointer = null; // let go: what it was last over is still to be said
    while (held.asked) await held.asked;
    // Taken away by the system: back here.
    if (held.away && event.type !== 'pointerup') await Promise.resolve(onOver(item, bar.clientWidth / 2)).catch(() => {});
    press = null;
    item.style.visibility = '';
    item.classList.remove('is-dragging');
    item.style.transform = '';
    if (event.type === 'pointerup' && !held.away) { glide(item, held.shift); onDrop?.(); } else onCancel?.();
  };
  bar.addEventListener('pointerup', up);
  bar.addEventListener('pointercancel', up);
  return {
    /** A slot being dragged: draw them again once it's dropped. */
    get dragging() { return Boolean(press?.moved); },
  };
}
