'use strict';
/**
 * Blink's own features Atmos turns on for every page it shows: its own
 * (the desktop page, panels, plugin frames) and Atmos Browser's alike.
 * Given to Chromium as --enable-blink-features before the app is ready
 * (main.js), added to whatever the command line already asks for, never in
 * place of it.
 *
 *   MiddleClickAutoscroll  a middle click starts autoscroll, the page moving
 *                          toward the pointer while it's away from where
 *                          you clicked, as on Windows. Chromium has it off
 *                          on Linux (checked in Electron 44: no scroll
 *                          without it). Links still open in a new tab with
 *                          the middle button.
 */
const BLINK_FEATURES = Object.freeze(['MiddleClickAutoscroll']);

/** Adds `features` to one of `commandLine`'s lists (Electron's app.commandLine), keeping what's there. */
function addToSwitch(commandLine, name, features) {
  const had = commandLine.hasSwitch(name) ? String(commandLine.getSwitchValue(name)) : '';
  const names = had.split(',').map(feature => feature.trim()).filter(Boolean);
  for (const feature of features) if (!names.includes(feature)) names.push(feature);
  commandLine.appendSwitch(name, names.join(','));
  return names;
}

const enableBlinkFeatures = commandLine => addToSwitch(commandLine, 'enable-blink-features', BLINK_FEATURES);

module.exports = { BLINK_FEATURES, enableBlinkFeatures };
