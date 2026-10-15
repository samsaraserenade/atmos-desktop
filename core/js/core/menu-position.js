/**
 * Where a menu goes in the window it's drawn in (context-menu.js
 * positionAt): at the pointer, flipped to the other side of it when it
 * would cross the window's edge, and then kept inside the window, 8 points
 * from each edge, whatever the window's size. The sidebar's own window is
 * 290 wide, a panel's may be small: a menu flipped left from near the left
 * edge went past it, cut off by the window (October 2026). Taller than the
 * window, it's as tall as fits (and scrolls). Pure, for
 * menu-position.test.cjs.
 */
export const MENU_MARGIN = 8;

/** { left, top, maxHeight }: maxHeight null when it fits as drawn. */
export function menuPosition({ x, y, width, height, viewWidth, viewHeight, margin = MENU_MARGIN }) {
  const room = Math.max(0, viewHeight - 2 * margin);
  const maxHeight = height > room ? room : null;
  const tall = maxHeight ?? height;
  // Flipped only if it then fits; otherwise moved along just enough, as near the pointer as it can be.
  const along = (at, size, view) => {
    const flipped = at + size > view - margin && at - size >= margin ? at - size : at;
    return Math.max(margin, Math.min(flipped, view - margin - size));
  };
  return { left: Math.round(along(x, width, viewWidth)), top: Math.round(along(y, tall, viewHeight)), maxHeight };
}
