'use strict';
/**
 * How an extension's panel and boot frame ask to be shown (SDK 1.23), from
 * its extension.json; extension-frames.cjs describeContributions gives what
 * this answers, main.js makes the windows from it.
 *
 *   "contributes": {
 *     "panel": { "titleBar": true },        its panel is its window's title bar: no title row of
 *                                           Atmos's, whose buttons are over the panel's top right
 *     "boot": { "runsIn": "window" }        its boot frame runs in its panel's window, made hidden as
 *                                           Atmos starts and kept when closed (background() is there)
 *     "boot": { "runsIn": "background" }    …or in the background window, away from any panel
 *   }
 *
 * "runsIn" is for full access only: a sandboxed boot frame is always the
 * background window's.
 */

const RUNS_IN = Object.freeze(['window', 'background']);

// Copies made before SDK 1.23 don't say, and Atmos knew these by name. One
// that says either is asked nothing here. Take an entry out once no copy
// from before is in use (Music's: 0.18.1 and older are public).
const BEFORE_1_23 = Object.freeze({
  'plugin:browser': { titleBar: true, runsIn: 'window' },
  'plugin:finance': { titleBar: true, runsIn: 'background' },
  'plugin:matrix-chat': { titleBar: false, runsIn: 'window' },
  'plugin:music': { titleBar: true, runsIn: null },
});

/** { titleBar, runsIn: 'window' | 'background' | null } of a catalog entry ({ kind, id, access, manifest }). */
function windowWishes(entry) {
  const contributes = entry.manifest && !entry.manifest.invalid ? entry.manifest.contributes : null;
  const titleBar = contributes?.panel?.titleBar;
  const runsIn = contributes?.boot?.runsIn;
  const ref = `${entry.kind}:${entry.id}`;
  const wishes = titleBar === undefined && runsIn === undefined && Object.hasOwn(BEFORE_1_23, ref)
    ? BEFORE_1_23[ref] : { titleBar: titleBar === true, runsIn: RUNS_IN.includes(runsIn) ? runsIn : null };
  return { titleBar: wishes.titleBar, runsIn: entry.access === 'sandboxed' ? null : wishes.runsIn };
}

module.exports = { windowWishes };
