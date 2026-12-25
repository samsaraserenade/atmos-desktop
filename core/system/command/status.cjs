'use strict';
/**
 * `atmos status`: how Atmos is now, in lines a person, a script or an agent can read.
 *
 *   Theme: dark
 *   Volume: 40%
 *   Windows: 2, the last used first
 *   * Terminal: ~ (at 2464,32, 544x1614)
 *     Files: core (at 32,32, 2400x1614, minimised)
 *
 * `*` is the window you're in; a window's name is what `atmos switch` takes.
 */
const { MINIMISED } = require('../shell/shell-windows.cjs');

const MAX_WINDOWS = 60;
const short = (text, max) => { const chars = [...String(text ?? '')]; return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join(''); };

/** windows: the window model's list, each with its app's name (main.js _withIcons); theme and volume may be null. */
function statusLines({ theme = null, volume = null, windows = [] }) {
  const lines = [];
  if (theme) lines.push(`Theme: ${theme.replace(/^atmos-/, '')}`); // as `atmos theme` takes it
  if (volume) lines.push(`Volume: ${volume.percent}%${volume.muted ? ', muted' : ''}`);
  const shown = windows.filter(window => window.kind !== 'atmos');
  lines.push(shown.length ? `Windows: ${shown.length}, the last used first` : 'Windows: none');
  for (const window of shown.slice(0, MAX_WINDOWS)) {
    const name = window.app || window.class || 'An app';
    const title = window.title && window.title !== name ? `: ${short(window.title, 120)}` : '';
    const where = [window.at && `at ${window.at.join(',')}`, window.size && window.size.join('x'), window.workspace?.name === MINIMISED && 'minimised'].filter(Boolean).join(', ');
    lines.push(`${window.active ? '*' : ' '} ${short(name, 60)}${title}${where ? ` (${where})` : ''}`);
  }
  if (shown.length > MAX_WINDOWS) lines.push(`  and ${shown.length - MAX_WINDOWS} more`);
  return lines;
}

module.exports = { statusLines };
