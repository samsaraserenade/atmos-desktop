/**
 * js/core/settings-graph.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — Settings' parts for what bindings.js holds (its board went 27 Oct;
 * the inspector that took its place went 17 Dec):
 *
 *   decoratePorts         each input's row (data-input, data-port) while a
 *                         wire is in it (an extension's output, one made
 *                         before 27 Oct): what it's from (× takes it out)
 *                         and its control resting
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { escapeHtml } from './escape-html.js';
import { getSource, isDriven, levelOf, parsePort, sourceOf, unbindInput } from './bindings.js';

/**
 * Each setting that's an input (data-input 'target#input', data-port: a row, or a block such as the theme cards)
 * in `root`, while a wire is in it: what it's from (× takes it out), its control resting while the wire's value is
 * what it is. Returns { sync (run as what's wired changes), stop }.
 */
export function decoratePorts(root) {
  const drawn = new WeakMap(); // a chip -> what it says now
  const sync = () => {
    for (const host of root.querySelectorAll('[data-port][data-input]')) {
      const port = host.dataset.input;
      const [target, input] = parsePort(port);
      if (input === null) continue;
      const row = host.classList.contains('sa-row');
      const from = sourceOf(target, input);
      const driven = !!from && isDriven(target, input);
      const label = from ? getSource(from)?.label || from.replace(/^(plugin|service):/, '') : null;
      host.classList.toggle('is-wired', driven);
      let chip = host.querySelector(':scope [data-wired-chip]');
      // Its control rests while the wire's value is what it is (inert: no pointer, no keys); one from a source
      // that isn't there doesn't.
      const resting = row ? [host.querySelector(':scope > .sa-control')] : [...host.children].filter(child => child !== chip);
      // Set only when it changes (18 Nov): setting inert again re-sets its attribute, a change to the page for every
      // value along any wire.
      for (const element of resting) if (element && element.inert !== driven) element.inert = driven;
      if (!from) { chip?.remove(); continue; }
      if (!chip) {
        chip = host.ownerDocument.createElement('span');
        chip.className = 'sa-wired';
        chip.dataset.wiredChip = '';
        (row ? host.querySelector(':scope > .sa-label') || host : host).append(chip);
      }
      // How much of it, where a wire has a level (bindings.js).
      const level = levelOf(target, input);
      const much = level !== null && level !== 100 ? ` \u00b7 ${level}%` : '';
      // Drawn again only when what it says changes (28 Oct: every value along a wire redrew it, its × gone mid-click).
      const html = `${driven ? 'From' : 'Wired from'} ${escapeHtml(label)}${much}${driven ? '' : ' (not here now)'}<button type="button" data-unwire-input="${escapeHtml(port)}" title="Unwire" aria-label="Unwire">\u00d7</button>`;
      if (drawn.get(chip) !== html) { chip.innerHTML = html; drawn.set(chip, html); }
    }
  };
  const click = event => {
    const out = event.target.closest?.('[data-unwire-input]')?.dataset.unwireInput;
    if (out) { const [target, input] = parsePort(out); unbindInput(target, input); }
  };
  root.addEventListener('click', click);
  sync();
  return { sync, stop: () => root.removeEventListener('click', click) };
}
