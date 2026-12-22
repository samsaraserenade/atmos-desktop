/**
 * The shell taskbar's slots dragged (taskbar-tray.js): along the bar, and
 * between its three places, left (after the apps), centre and right. Past a
 * few pixels a press is a drag: the slot held follows the pointer, and is
 * really in the place it would have, so the gap you see is where it lands
 * and the others make way as they would without it. Let go, it glides there.
 * (tab-drag.js is for one strip, whose order alone changes.)
 *
 *   const drag = slotDrag(bar, {
 *     onDrop() { … },    // read the places from the bar, keep them
 *     onCancel() { … },  // draw them again as they were
 *   });
 */
import { sideAt, passes } from './taskbar-model.js';

const FROM_PX = 6;
const GLIDE = { duration: 170, easing: 'cubic-bezier(.2, .7, .2, 1)' };
const SLOTS = ':is(.taskbar-slot, .taskbar-record):not([hidden])';

export function slotDrag(bar, { onDrop, onCancel } = {}) {
  let press = null; // { item, x, pointer, moved, grab, shift }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const glide = (element, from) => {
    for (const animation of element.getAnimations()) if (animation.id === 'slot-glide') animation.cancel();
    if (Math.abs(from) >= 1 && !still.matches) element.animate([{ transform: `translateX(${from}px)` }, { transform: 'none' }], { ...GLIDE, id: 'slot-glide' });
  };
  // Where one is laid out, whatever is moving it at the moment.
  const span = element => ({ left: element.offsetLeft, width: element.offsetWidth });

  /** `change` made to the bar, everything it moved gliding from where it was drawn. */
  function moving(change) {
    const others = [...bar.querySelectorAll('.taskbar-panels, .taskbar-tray-item')].filter(element => element !== press.item && element.offsetWidth);
    const before = others.map(element => element.getBoundingClientRect().left);
    change();
    others.forEach((element, index) => {
      for (const animation of element.getAnimations()) if (animation.id === 'slot-glide') animation.cancel();
      glide(element, before[index] - element.getBoundingClientRect().left);
    });
  }

  function follow(x) {
    const { item } = press, width = item.offsetWidth;
    const brand = bar.querySelector('.sidebar-footer-brand').getBoundingClientRect();
    const left = Math.max(brand.right + 8, Math.min(bar.clientWidth - 8 - width, x - press.grab)), held = { left, width };
    const panels = bar.querySelector('.taskbar-panels');
    const apart = document.documentElement.dataset.taskbarCentre !== undefined; // the apps are centred: none at the left
    const tray = bar.querySelector(`.taskbar-tray[data-side="${sideAt(left + width / 2, bar.clientWidth, apart ? 0 : panels.offsetLeft + panels.offsetWidth)}"]`);
    const others = () => [...tray.querySelectorAll(SLOTS)].filter(element => element !== item);
    if (item.parentElement !== tray) {
      const next = others().find(element => { const at = span(element); return at.left + at.width / 2 > left + width / 2; });
      moving(() => tray.insertBefore(item, next || null));
    }
    for (let turns = others().length; turns > 0; turns--) {
      const all = [...tray.querySelectorAll(SLOTS)], at = all.indexOf(item);
      if (at > 0 && passes(held, span(all[at - 1]), -1)) moving(() => all[at - 1].before(item));
      else if (at < all.length - 1 && passes(held, span(all[at + 1]), 1)) moving(() => all[at + 1].after(item));
      else break;
    }
    press.shift = left - item.offsetLeft;
    item.style.transform = `translateX(${press.shift}px)`;
  }

  bar.addEventListener('pointerdown', event => {
    const item = event.button === 0 && !press ? event.target.closest(SLOTS) : null;
    if (item) press = { item, x: event.clientX, pointer: event.pointerId, moved: false, grab: event.clientX - item.getBoundingClientRect().left, shift: 0 };
  });
  bar.addEventListener('pointermove', event => {
    if (press?.pointer !== event.pointerId) return;
    if (!press.moved) {
      if (Math.abs(event.clientX - press.x) < FROM_PX) return;
      press.moved = true;
      // The bar has the pointer: the slot itself changes parents on the way, which would let go of it.
      try { bar.setPointerCapture(event.pointerId); } catch { /* let go already */ }
      press.item.classList.add('is-dragging');
    }
    follow(event.clientX);
  });
  const up = event => {
    if (press?.pointer !== event.pointerId) return;
    const { item, moved, shift } = press;
    press = null;
    if (!moved) return;
    item.classList.remove('is-dragging');
    item.style.transform = '';
    if (event.type === 'pointerup') { glide(item, shift); onDrop?.(); } else onCancel?.();
  };
  bar.addEventListener('pointerup', up);
  bar.addEventListener('pointercancel', up);
  return {
    /** A slot being dragged: draw them again once it's dropped. */
    get dragging() { return Boolean(press?.moved); },
  };
}
