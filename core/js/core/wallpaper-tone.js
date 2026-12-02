/**
 * A colour from the wallpaper for what's drawn in light (js/shell/intro.js):
 * its average, as it shows, sampled by the wallpaper's own code (engine.js);
 * and that average made into light. A painting's average is a murky mid-grey of
 * its hue, which would glow like mud, so the hue is what's kept. Pure.
 */
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));

/** The average of RGBA pixels (a canvas's ImageData), as [r, g, b]; null with none to go on. */
export function averageOf(data) {
  let r = 0, g = 0, b = 0, weight = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const alpha = data[i + 3];
    r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha;
    weight += alpha;
  }
  return weight ? [Math.round(r / weight), Math.round(g / weight), Math.round(b / weight)] : null;
}

const validColour = rgb => Array.isArray(rgb) && rgb.length === 3 && rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255);

/** Below this saturation a colour's hue is noise: a grey wallpaper or tint has none to give. */
const GREY = 0.06;
const GLOW_SATURATION = 0.55, GLOW_LIGHTNESS = 0.72;

/** `rgb`'s hue as a light to draw with, [r, g, b]; null if it's grey, or not a colour. */
export function glowFrom(rgb) {
  if (!validColour(rgb)) return null;
  const [r, g, b] = rgb.map(value => value / 255);
  const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low;
  const lightness = (high + low) / 2;
  const saturation = span === 0 ? 0 : span / (1 - Math.abs(2 * lightness - 1));
  if (saturation < GREY) return null;
  const hue = high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  // At least this colourful, however faint its hue in the average; a vivid one keeps what it has.
  const s = clamp(Math.max(saturation, GLOW_SATURATION)), l = GLOW_LIGHTNESS;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(hue % 2 - 1));
  const m = l - chroma / 2;
  const [red, green, blue] = hue < 1 ? [chroma, x, 0] : hue < 2 ? [x, chroma, 0] : hue < 3 ? [0, chroma, x] : hue < 4 ? [0, x, chroma] : hue < 5 ? [x, 0, chroma] : [chroma, 0, x];
  return [red, green, blue].map(value => Math.round((value + m) * 255));
}

/** A colour as CSS custom properties hold it ("22, 22, 24"), [r, g, b]; null if it isn't one. */
export function colourOf(text) {
  const parts = String(text || '').split(',').map(part => Number(part.trim()));
  return validColour(parts) && String(text).trim() ? parts : null;
}
