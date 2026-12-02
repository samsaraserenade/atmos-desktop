/**
 * js/core/settings-graph.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — Settings' parts for what bindings.js holds (its board went 27 Oct:
 * the look is changed where you see it, look-inspector.js):
 *
 *   mountValueControl     a value's control as its type has it: a number's
 *                         slider (its range), a colour's swatch, a switch, a
 *                         choice's buttons or list
 *   mountTargetControls   a target's inputs (the wallpaper's adjustments on
 *                         the desktop's inspector), each its own value
 *   decoratePorts         each input's row (data-input, data-port) while a
 *                         wire is in it (an extension's output, one made
 *                         before 27 Oct): what it's from (× takes it out)
 *                         and its control resting
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { escapeHtml } from './escape-html.js';
import { getSource, getTarget, isDriven, levelOf, onValuesChange, optionsOf, parsePort, setOwnValue, sourceOf, unbindInput, valueOf } from './bindings.js';

// What each kind of value is said as, where it's shown and not set.
const UNIT_SHOWN = { '': '', px: 'px', '%': '%', deg: '°', s: ' s', ms: ' ms', x: '×' };
const _shown = (value, spec) => (typeof value === 'number' ? `${value}${UNIT_SHOWN[spec?.unit] ?? ''}` : value === true ? 'On' : value === false ? 'Off'
  : value && typeof value === 'object' && 'opacity' in value ? `${Math.round(value.opacity)}% \u00b7 ${Math.round(value.blur ?? 0)}px`
  : String(value ?? '—'));

function _row(label, controlHtml, { attrs = '' } = {}) {
  return `<div class="sa-row"${attrs}><span class="sa-label">${escapeHtml(label)}</span><span class="sa-control">${controlHtml}</span></div>`;
}

/**
 * A value's control in `host`, as its type has it; `onInput(value)` as it's changed. Returns { set(value),
 * disabled(on) }. A type with nothing to set (a shadow), or a glass (its card is appearance.js's), says so.
 */
function mountValueControl(host, { type, spec = {}, value = null, label = 'Value', onInput = () => {} }) {
  const doc = host.ownerDocument;
  if (type === 'number') {
    host.innerHTML = `<span class="sa-slider"><input type="range" class="crange" min="${spec.min}" max="${spec.max}" step="${spec.step}" aria-label="${escapeHtml(label)}"><output></output></span>`;
    const slider = host.querySelector('input');
    const output = host.querySelector('output');
    const set = next => {
      if (doc.activeElement !== slider) slider.value = String(next ?? spec.min);
      output.textContent = _shown(Number(next ?? slider.value), spec);
      slider.setAttribute('aria-valuetext', output.textContent);
    };
    slider.addEventListener('input', () => { output.textContent = _shown(Number(slider.value), spec); onInput(Number(slider.value)); });
    set(value);
    return { set, disabled: on => { slider.disabled = on; } };
  }
  if (type === 'colour') {
    host.innerHTML = `<span class="sa-swatches"><label class="sa-swatch"><span class="sa-swatch-dot"><input type="color" aria-label="${escapeHtml(label)}"></span><span data-colour-value></span></label></span>`;
    const input = host.querySelector('input');
    const set = next => {
      if (doc.activeElement !== input && typeof next === 'string') input.value = next;
      input.parentElement.style.background = input.value;
      host.querySelector('[data-colour-value]').textContent = input.value.toUpperCase();
    };
    input.addEventListener('input', () => { input.parentElement.style.background = input.value; host.querySelector('[data-colour-value]').textContent = input.value.toUpperCase(); onInput(input.value); });
    set(value);
    return { set, disabled: on => { input.disabled = on; } };
  }
  if (type === 'toggle') {
    host.innerHTML = `<label class="sm-toggle"><input type="checkbox" aria-label="${escapeHtml(label)}"><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label>`;
    const input = host.querySelector('input');
    input.addEventListener('change', () => onInput(input.checked));
    const set = next => { input.checked = next === true; };
    set(value);
    return { set, disabled: on => { input.disabled = on; } };
  }
  if (type === 'choice') {
    const options = optionsOf(spec);
    // A few: buttons side by side; more, a list.
    if (options.length <= 4) {
      host.innerHTML = `<span class="sa-segmented" role="radiogroup" aria-label="${escapeHtml(label)}">${options.map(option => `<button type="button" role="radio" data-value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</button>`).join('')}</span>`;
      const buttons = [...host.querySelectorAll('button')];
      for (const button of buttons) button.addEventListener('click', () => onInput(button.dataset.value));
      const set = next => { for (const button of buttons) { const on = button.dataset.value === next; button.classList.toggle('active', on); button.setAttribute('aria-checked', String(on)); } };
      set(value);
      return { set, disabled: on => { for (const button of buttons) button.disabled = on; } };
    }
    host.innerHTML = `<select class="sa-select" aria-label="${escapeHtml(label)}">${options.map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('')}</select>`;
    const select = host.querySelector('select');
    select.addEventListener('change', () => onInput(select.value));
    const set = next => { if (doc.activeElement !== select && typeof next === 'string') select.value = next; };
    set(value);
    return { set, disabled: on => { select.disabled = on; } };
  }
  host.innerHTML = `<span class="sa-value">${escapeHtml(_shown(value, spec))}</span>`;
  return { set: next => { host.firstElementChild.textContent = _shown(next, spec); }, disabled: () => {} };
}

/** `targetId`'s inputs in `body` (those `only` keeps), each its own value, as it changes. */
export function mountTargetControls(body, context, targetId, { only = null } = {}) {
  const target = getTarget(targetId);
  const inputs = (target?.inputs || []).filter(input => !only || only(input));
  body.innerHTML = `<div class="sa-card sm-target-card">${
    inputs.map(input => _row(input.label, '', { attrs: ` data-input="${escapeHtml(input.port)}" data-port data-input-own="${escapeHtml(input.name)}"` })).join('')
  }</div>`;
  const controls = new Map();
  for (const row of body.querySelectorAll('[data-input-own]')) {
    const input = inputs.find(item => item.name === row.dataset.inputOwn);
    controls.set(input.name, mountValueControl(row.querySelector('.sa-control'), {
      type: input.type, spec: input.spec, value: valueOf(targetId, input.name), label: input.label,
      onInput: value => setOwnValue(targetId, input.name, value),
    }));
  }
  const sync = () => { for (const [name, control] of controls) control.set(valueOf(targetId, name)); };
  sync();
  context.onCleanup(onValuesChange(sync));
}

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
