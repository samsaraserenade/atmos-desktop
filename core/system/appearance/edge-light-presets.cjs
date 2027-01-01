'use strict';
/**
 * Edge light's styles (Settings → Desktop → Glass → Edge light → Style): presets, not a customiser.
 * Each is how Atmos's compositor draws the light (compositor/hyprland/src/atmos/rim.cpp, its `mode`): along the edge or past
 * it, never inside the window, and nothing moving on its own.
 *
 *   mode      0 a line, 1 prism, 2 halo, 3 brackets, 4 stitch, 5 ambient
 *   colour    'text' (the theme's text colour) or 'accent' (the theme's accent); prism draws its own spectrum;
 *             ambient takes the wallpaper's colours where each part of the edge is (`tones`), the text's with none
 *   strength  × how bright; reach: points, its fall-off from the pointer; width: points, the line;
 *   outer     points, how far past the edge it shines (halo)
 */
// Few on purpose (17 Dec: Ambient and White; 31 Dec: Inverted). White keeps Line's id, so a saved "line" stays. Any other saved style is Ambient now.
const EDGE_LIGHT_PRESETS = Object.freeze([
  Object.freeze({ id: 'ambient', label: 'Ambient', about: 'The line in the wallpaper\'s colour behind each part of the edge', mode: 5, colour: 'text', strength: 1.4, reach: 300, width: 1.8, outer: 0 }),
  Object.freeze({ id: 'inverted', label: 'Inverted', about: 'Ambient in the opposite colours: blue over an orange wallpaper', mode: 5, opposite: true, colour: 'text', strength: 1.4, reach: 300, width: 1.8, outer: 0 }),
  Object.freeze({ id: 'line', label: 'White', about: 'A fine white line of light along the edges nearest the pointer', mode: 0, colour: 'text', strength: 1, reach: 260, width: 1.6, outer: 0 }),
]);
const DEFAULT_EDGE_LIGHT_PRESET = 'ambient';

/** The preset called `id`, or the default for anything else. */
function edgeLightPreset(id) {
  return EDGE_LIGHT_PRESETS.find(preset => preset.id === id) || EDGE_LIGHT_PRESETS.find(preset => preset.id === DEFAULT_EDGE_LIGHT_PRESET);
}

const isPresetId = id => typeof id === 'string' && EDGE_LIGHT_PRESETS.some(preset => preset.id === id);

// Ambient's grid of the wallpaper's colours across the screen (the compositor's LIGHT_TONE_COLS × LIGHT_TONE_ROWS).
const TONE_COLS = 6, TONE_ROWS = 4;
const isTone = rgb => Array.isArray(rgb) && rgb.length === 3 && rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255);
/** Whether `grid` is a grid of tones as the wallpaper sends it: TONE_COLS × TONE_ROWS cells, each [r, g, b] or null (a grey part: no hue). */
const isToneGrid = grid => Array.isArray(grid) && grid.length === TONE_COLS * TONE_ROWS && grid.every(cell => cell === null || isTone(cell));

/** The opposite hue, as bright and as strong. */
const oppositeTone = rgb => { const ends = Math.max(...rgb) + Math.min(...rgb); return rgb.map(value => ends - value); };

/**
 * What the compositor is told for preset `id` (hypr.cjs barStyle's `lightLook`): its mode and numbers, its colour as
 * "r,g,b" from the theme's text colour (`ink`, "r,g,b") or accent (`accent`, "#rrggbb"; the text's when there's none).
 * `tones`: the wallpaper's colours (isToneGrid), told for ambient and inverted alone, each "r,g,b" (a grey part: the light's own
 * colour); [] for every other style, and for ambient with no wallpaper to go by.
 */
function edgeLightLook(id, { ink = '255,255,255', accent = null, tones = null } = {}) {
  const preset = edgeLightPreset(id);
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(typeof accent === 'string' ? accent : '');
  const colour = preset.colour === 'accent' && hex ? hex.slice(1).map(part => parseInt(part, 16)).join(',') : ink;
  const told = preset.mode === 5 && isToneGrid(tones) ? tones.map(cell => (cell ? (preset.opposite ? oppositeTone(cell) : cell).join(',') : colour)) : [];
  return { mode: preset.mode, colour, strength: preset.strength, reach: preset.reach, width: preset.width, outer: preset.outer, tones: told };
}

module.exports = { EDGE_LIGHT_PRESETS, DEFAULT_EDGE_LIGHT_PRESET, edgeLightPreset, edgeLightLook, isPresetId, isToneGrid, TONE_COLS, TONE_ROWS };
