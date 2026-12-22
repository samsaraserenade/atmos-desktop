// The wallpaper's adjustments (Settings → Appearance → Wallpaper → Adjustments), each said once here: its saved
// key (persist.js), its name, its range, what its number is in. engine.js takes a value only within its range;
// controls.js draws a slider for each.
export const ADJUSTMENTS = Object.freeze([
  { key: 'glassBlur', input: 'blur', label: 'Blur', min: 0, max: 50, unit: 'px', shown: 'px' },
  { key: 'glassSaturation', input: 'saturation', label: 'Saturation', min: 0, max: 200, unit: '%', shown: '%' },
  { key: 'brightness', input: 'brightness', label: 'Brightness', min: 10, max: 100, unit: '%', shown: '%' },
  { key: 'hue', input: 'hue', label: 'Hue', min: -180, max: 180, unit: 'deg', shown: '°' },
].map(Object.freeze));
