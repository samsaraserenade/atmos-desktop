'use strict';
/**
 * Blink's own features Atmos turns on for every page it shows: its own
 * (the desktop page, panels, extension frames) and Atmos Browser's alike.
 * Given to Chromium as --enable-blink-features before the app is ready
 * (main.js), added to whatever the command line already asks for, never in
 * place of it.
 *
 *   MiddleClickAutoscroll  a middle click starts autoscroll, the page moving
 *                          toward the pointer while it's away from where
 *                          you clicked, as on Windows. Chromium has it off
 *                          on Linux (checked in Electron 44: no scroll
 *                          without it). Links still open in a new tab with
 *                          the middle button, and text fields still paste.
 */
const BLINK_FEATURES = Object.freeze(['MiddleClickAutoscroll']);

/** Adds `features` to `commandLine`'s --enable-blink-features (Electron's app.commandLine), keeping what's there. */
function enableBlinkFeatures(commandLine, features = BLINK_FEATURES) {
  const had = commandLine.hasSwitch('enable-blink-features') ? String(commandLine.getSwitchValue('enable-blink-features')) : '';
  const names = had.split(',').map(name => name.trim()).filter(Boolean);
  for (const name of features) if (!names.includes(name)) names.push(name);
  commandLine.appendSwitch('enable-blink-features', names.join(','));
  return names;
}

module.exports = { BLINK_FEATURES, enableBlinkFeatures };
