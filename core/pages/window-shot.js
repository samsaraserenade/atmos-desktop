/**
 * A window's picture in its tile, Alt+Tab's (switcher.js). The tile's box is
 * the window's shape before the picture comes, so nothing moves when it does;
 * the picture (a full-size JPEG: window-previews.cjs) is shrunk to it off the
 * page's thread, and the next one drawn in the same canvas.
 */
const TALL = 0.22;       // × the screen's height: a tile's, when they fit in one row
const ROW_AT_LEAST = 240; // no smaller than this to keep one row; then rows
const SMALLEST = 120;
const NARROWEST = 104;   // room for a name
const DEFAULT_ASPECT = 16 / 10;
const AROUND = 24;       // a tile's own padding and the gap to the next (shell.css .switcher-entry)
const HEAD = 51;         // the same down it, with its name
const EDGE = 26;         // the window's padding and border

/** Each tile's picture box (points), all as tall, as big as fit in `max` (the most the window can be): one row, then rows. */
export function tileSizes(entries, max) {
  const at = height => entries.map(entry => {
    const aspect = Number.isFinite(entry.aspect) && entry.aspect > 0 ? entry.aspect : DEFAULT_ASPECT;
    return { width: Math.round(Math.min(max.width - EDGE - AROUND, Math.max(NARROWEST, height * aspect))), height, aspect };
  });
  const rows = sizes => {
    let count = 1, across = 0;
    for (const { width } of sizes) {
      if (across && across + width + AROUND > max.width - EDGE) { count += 1; across = 0; }
      across += width + AROUND;
    }
    return count;
  };
  const tallest = Math.max(SMALLEST, Math.round(max.height * TALL));
  for (let height = tallest; height > SMALLEST; height -= 4) {
    const sizes = at(height), down = rows(sizes);
    if (down === 1 || (height <= ROW_AT_LEAST && down * (height + HEAD) <= max.height - EDGE)) return sizes;
  }
  return at(SMALLEST);
}

/** Draw `jpeg` in `frame` (a .switcher-entry-frame of `box`, one of tileSizes'), unless `wanted()` says no by the time it's ready. */
export async function drawShot(frame, jpeg, box, wanted) {
  if (!frame || !(jpeg instanceof Uint8Array) || !jpeg.length) return;
  // Contained in its box: the window's shape, which a very narrow one's tile doesn't quite have.
  const fit = box.aspect > box.width / box.height
    ? { width: box.width, height: box.width / box.aspect }
    : { width: box.height * box.aspect, height: box.height };
  const scale = window.devicePixelRatio || 1;
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), {
      resizeWidth: Math.max(1, Math.round(fit.width * scale)), resizeHeight: Math.max(1, Math.round(fit.height * scale)), resizeQuality: 'high',
    });
  } catch { return; }
  if (!frame.isConnected || !wanted()) { bitmap.close(); return; }
  let canvas = frame.querySelector('canvas');
  const first = !canvas;
  if (first) { canvas = document.createElement('canvas'); canvas.className = 'switcher-entry-shot'; }
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.style.width = `${fit.width}px`;
  canvas.style.height = `${fit.height}px`;
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
  if (first) frame.append(canvas);
  frame.classList.add('has-shot');
}
