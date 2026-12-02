// The wallpaper's adjustments (Settings → Appearance → Wallpaper → Adjustments), each said once here: its saved
// key (persist.js), its name, its range, what its number is in. engine.js takes a value only within its range;
// controls.js draws a slider for each; boot.js makes each an input of the wallpaper (bindings.js
// 'wallpaper#<input>', 22 Oct): its own value is the one you set, and a wire into it decides while it's there.
export const ADJUSTMENTS = Object.freeze([
  { key: 'parallaxStrength', input: 'parallax', label: 'Parallax', min: 0, max: 100, unit: '%', shown: '%' },
  { key: 'glassBlur', input: 'blur', label: 'Blur', min: 0, max: 50, unit: 'px', shown: 'px' },
  { key: 'glassSaturation', input: 'saturation', label: 'Saturation', min: 0, max: 200, unit: '%', shown: '%' },
  { key: 'vignette', input: 'vignette', label: 'Vignette', min: 0, max: 100, unit: '%', shown: '%' },
  { key: 'brightness', input: 'brightness', label: 'Brightness', min: 10, max: 100, unit: '%', shown: '%' },
  { key: 'contrast', input: 'contrast', label: 'Contrast', min: 50, max: 150, unit: '%', shown: '%' },
  { key: 'hue', input: 'hue', label: 'Hue', min: -180, max: 180, unit: 'deg', shown: '°' },
].map(Object.freeze));

/** The wallpaper's target, as bindings.js takes it: an input for each adjustment, its own value the saved one. */
export function wallpaperInputs({ get, set }) {
  return Object.fromEntries(ADJUSTMENTS.map(adjustment => [adjustment.input, {
    type: 'number', label: adjustment.label, min: adjustment.min, max: adjustment.max, step: 1, unit: adjustment.unit,
    get: () => get(adjustment.key), set: value => set(adjustment.key, value),
  }]));
}
