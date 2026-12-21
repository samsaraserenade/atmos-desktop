/**
 * A song's waveform (21 Dec 2026), after Atmos Music's: mirrored rounded
 * bars, the part played bright, a line and a knob where it is. The bars are
 * always one size, on whole pixels: a wider one has more of them, never
 * wider ones. A song not playing is all one strength; until its shape is
 * read, a faint wave. In the theme's ink; drawn only when what it shows
 * changed.
 *
 *   const wave = createWaveform({ onSeek(share) { … } });
 *   wave.element                       to put in the page
 *   wave.setShape(bytes)               0–255 a slice (host: audioShape), or null
 *   wave.setAt(share | null)           played up to there; null: not playing
 *   wave.close()
 */
const BAR = 1.75, GAP = 3; // px

/** `shape` as `count` bars, each its slice's average, 0–1 of the loudest. */
export function barsOf(shape, count) {
  const most = shape.reduce((max, value) => Math.max(max, value), 0) || 1;
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * shape.length) / count), end = Math.max(start + 1, Math.floor(((i + 1) * shape.length) / count));
    let sum = 0;
    for (let j = start; j < end; j++) sum += shape[j];
    return sum / (end - start) / most;
  });
}

export function createWaveform({ onSeek }) {
  const element = document.createElement('div');
  element.className = 'files-wave';
  const canvas = document.createElement('canvas');
  element.append(canvas);
  const pen = canvas.getContext('2d');
  let shape = null, at = null, dragging = null, width = 0, height = 0, drawn = '';

  function draw(force = false) {
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1, share = dragging ?? at;
    const key = share === null ? 'whole' : String(Math.round(share * width * scale));
    if (!force && key === drawn) return;
    drawn = key;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    const rgb = getComputedStyle(element).getPropertyValue('--ink-rgb').trim() || '255,255,255';
    const ink = strength => `rgba(${rgb},${strength})`;
    const mid = height / 2, played = (share ?? 0) * width;
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, width, height);
    if (!shape) {
      pen.strokeStyle = ink(0.12);
      pen.lineWidth = 1;
      pen.beginPath();
      for (let x = 0; x <= width; x++) pen.lineTo(x, mid + Math.sin(x * 0.035) * height * 0.12);
      pen.stroke();
    } else {
      const whole = px => Math.max(1, Math.round(px * scale)) / scale;
      const bar = whole(BAR), every = bar + whole(GAP), count = Math.max(1, Math.floor((width + every - bar) / every));
      const left = Math.floor((width - (count * every - (every - bar))) / 2 * scale) / scale; // what's over, half each side
      barsOf(shape, count).forEach((loud, i) => {
        const x = left + i * every, tall = Math.max(1, loud * height * 0.44);
        pen.fillStyle = share === null ? ink(0.38) : x + bar / 2 < played ? ink(0.95) : ink(0.16);
        pen.beginPath();
        pen.roundRect(x, mid - tall, bar, tall * 2, bar / 2);
        pen.fill();
      });
    }
    if (share === null) return;
    pen.shadowColor = ink(0.35);
    pen.shadowBlur = 6 * scale;
    pen.strokeStyle = ink(0.55);
    pen.lineWidth = 1.5;
    pen.beginPath();
    pen.moveTo(played, mid - height * 0.38);
    pen.lineTo(played, mid + height * 0.38);
    pen.stroke();
    pen.fillStyle = ink(1);
    pen.beginPath();
    pen.arc(played, mid, 3.5, 0, Math.PI * 2);
    pen.fill();
    pen.shadowBlur = 0;
  }

  const sizes = new ResizeObserver(([entry]) => { width = entry.contentRect.width; height = entry.contentRect.height; draw(true); });
  sizes.observe(element);
  // Pressed or dragged: it follows the pointer; let go, it plays from there.
  const shareAt = event => { const box = element.getBoundingClientRect(); return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)); };
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    dragging = shareAt(event);
    draw();
  });
  element.addEventListener('pointermove', event => { if (dragging !== null) { dragging = shareAt(event); draw(); } });
  element.addEventListener('pointerup', () => {
    if (dragging === null) return;
    const share = dragging;
    dragging = null;
    if (at !== null) at = share;
    onSeek(share);
    draw();
  });
  element.addEventListener('pointercancel', () => { dragging = null; draw(); });

  return {
    element,
    setShape(bytes) { shape = bytes?.length ? bytes : null; draw(true); },
    setAt(share) { at = share; draw(); },
    close() { sizes.disconnect(); },
  };
}
