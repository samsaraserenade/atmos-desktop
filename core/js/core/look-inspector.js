/**
 * js/core/look-inspector.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — the look changed where you see it (27 Oct: "you see something you
 * want to change, you change it.. ezpz"). Hold Super and right-click a
 * window, the taskbar, a menu or the desktop (hyprland.lua
 * atmosInspect, main.js _inspect): its inspector opens beside the click, a
 * small window of its own (surface-window.js 'inspector'), the thing clicked
 * marked with a border meanwhile.
 *
 * It says what that thing takes of the look: its opacity (how see-through the
 * Glass makes it), how much of the accent tints it, a Backdrop Shadow; for a
 * window, the corners every window has; for the desktop, its wallpaper
 * (another, the next) and the wallpaper's adjustments. ⟲ puts the thing back
 * as the rest of its kind are (Settings → Appearance: Bars, Windows). Each is the same value Settings shows (the links bindings.js
 * keeps and their levels, appearance.js's look), changed at once. Esc, or a
 * click elsewhere, puts it away. What one thing has otherwise stays here, on
 * the thing (29 Oct: not listed in Settings).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { openSurfaceWindow, surfaceWindowsHere } from './surface-window.js';
import { escapeHtml } from './escape-html.js';
import { bind, getTarget, levelOf, onBindingsChange, onValuesChange, setLevel, sourceOf, unbindInput, GLASS_ID } from './bindings.js';
import {
  getAppTheme, getShadowTargets, getThemeColours, getWindowCorners, onAppearanceChange, setShadowTargets, setWindowCorners,
  GLASS_SURFACES, WINDOWS_OPACITY, surfaceOpacity, setSurfaceOpacity, groupOf, groupOpacity, groupTint, setSurfaceTint,
} from './appearance.js';
import { mountTargetControls } from './settings-graph.js';
// Your open apps as targets (a Backdrop Shadow on their windows).
import './app-targets.js';

const api = window.atmosCore?.inspector;

// What ⟲ puts back (appearance.js): what the rest of its kind have (Bars, Windows), else what it has as Atmos
// starts (GLASS_SURFACES); no shadow.
const opacityAsAtmos = target => (groupOf(target) ? groupOpacity(groupOf(target), target) : GLASS_SURFACES.find(surface => surface.id === target)?.opacity ?? WINDOWS_OPACITY);
const tintAsAtmos = target => (groupOf(target) ? groupTint(groupOf(target), target) : 0);
const shadowAsAtmos = () => false;
// The theme's Tint (appearance.js THEME_SOURCES), wired at a level.
const TINT = 'tint';
// A window has the corners every window has.
const isWindow = target => target === 'settings' || target.startsWith('panel:') || target.startsWith('app:');

const NAMES = { menus: 'Menus', background: 'Background', settings: 'Settings' };
function nameOf(target) {
  const label = NAMES[target] || getTarget(target)?.label || target.replace(/^(app|panel):/, '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

let surface = null;       // { win, doc, onGone } once its window is made
let opening = null;
let shown = null;         // what's inspected, while it's shown
let shownAt = 0;          // when it was last shown (a blur just after isn't a click elsewhere)
let cleanups = [];

function stop() {
  for (const cleanup of cleanups) { try { cleanup(); } catch (_error) { /* best effort */ } }
  cleanups = [];
}

/** Its window: made once, kept below the screen by the shell while it isn't shown. */
function windowNow() {
  if (surface) return Promise.resolve(surface);
  opening ||= openSurfaceWindow('inspector').then(made => {
    opening = null;
    if (!made) return null;
    surface = made;
    made.onGone(() => { surface = null; shown = null; stop(); });
    // A click elsewhere: away, the keyboard left where the click took it. Not one that came as it was shown, nor one
    // that opens another inspector (Super and a right-click: open() comes just after).
    made.win.addEventListener('blur', () => {
      if (!shown || Date.now() - shownAt < 400) return;
      const was = shownAt;
      setTimeout(() => { if (shown && shownAt === was) hide('none'); }, 200);
    });
    // Esc here puts the inspector away, nothing else (before Atmos's Esc, surface-window.js, which closes the top
    // layer anywhere: Settings, say).
    made.win.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !shown || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      hide('back');
    }, true);
    return made;
  });
  return opening;
}

// ⟲, drawn (the interface's font may not have it).
const RESET_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4M3.2 2.4v2.8H6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * `target`'s `input` at a level: the wire into it, from `source` (the Glass, the Tint) if none was there. None of the
 * Tint is no wire (its own colour); none of the Glass is the wire at nothing, solid (unwired, a surface has what it
 * had of its own).
 */
function strength(target, input, source, level) {
  if (level <= 0 && input === 'tint') { if (sourceOf(target, input)) unbindInput(target, input); return; }
  if (sourceOf(target, input) === source) setLevel(`${target}#${input}`, level);
  else bind(source, `${target}#${input}`, { level });
}

/** `target` as the rest of its kind: their opacity and tint (an app's window: Atmos's, no tint), its shadow as it was. */
function asAtmos(target) {
  const inputs = new Set((getTarget(target)?.inputs || []).map(input => input.name));
  if (inputs.has('glass') || sourceOf(target, 'glass') === GLASS_ID) setSurfaceOpacity(target, opacityAsAtmos(target)); // here now or not
  if (inputs.has('tint') || sourceOf(target, 'tint')) setSurfaceTint(target, tintAsAtmos(target));
  const on = getShadowTargets().filter(id => id !== target);
  if (inputs.has('shadow') || on.length !== getShadowTargets().length) setShadowTargets(shadowAsAtmos(target) ? [...on, target] : on);
}

/** A row: its name (a line under it), and its control. */
const row = (key, label, control, hint = '') => `<div class="sa-row" data-li="${key}"><span class="sa-label">${escapeHtml(label)}${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</span><span class="sa-control">${control}</span></div>`;
const slider = (key, min, max, label) => `<span class="sa-slider"><input type="range" class="crange" data-li-slider="${key}" min="${min}" max="${max}" step="1" aria-label="${escapeHtml(label)}"><output></output></span>`;
const toggle = (key, label) => `<label class="sm-toggle"><input type="checkbox" data-li-toggle="${key}" aria-label="${escapeHtml(label)}"><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label>`;

/** What `target` takes of the look, drawn in `doc`, following every change. */
function draw(doc, target) {
  stop();
  const context = { listen: (element, event, handler) => element.addEventListener(event, handler), onCleanup: fn => cleanups.push(fn) };
  const inputs = new Set((getTarget(target)?.inputs || []).map(input => input.name));
  const name = nameOf(target);
  const own = [
    inputs.has('glass') ? row('glass', 'Opacity', slider('glass', 0, 100, `${name}'s opacity`)) : '',
    inputs.has('tint') ? row('tint', 'Tint', slider('tint', 0, 100, `${name}'s tint`)) : '',
    inputs.has('shadow') ? row('shadow', 'Shadow', toggle('shadow', `${name}'s shadow`)) : '',
  ].join('');
  doc.body.innerHTML = `
    <div class="look-inspector" role="dialog" aria-label="${escapeHtml(name)}">
      <header class="li-head"><span class="li-title">${escapeHtml(name)}</span>
        <button type="button" class="li-close" data-li-close aria-label="Close" title="Close (Esc)">&times;</button></header>
      ${own ? `<div class="sa-card li-own">${own}</div>
        <button type="button" class="li-reset" data-li-reset>${RESET_ICON}As Atmos has it</button>` : ''}
      ${target === 'background' ? `<div class="li-actions"><button type="button" class="sa-btn" data-li-wallpaper="choose">Choose…</button><button type="button" class="sa-btn" data-li-wallpaper="next">Next</button></div><div class="li-wallpaper"></div>` : ''}
      ${isWindow(target) ? `<div class="li-part">Every window</div><div class="sa-card">${row('corners', 'Corners', slider('corners', 0, 24, 'Corners of every window'))}</div>` : ''}
      ${!own && target !== 'background' && !isWindow(target) ? '<p class="li-none">Nothing of the look to change here.</p>' : ''}
      <footer class="li-foot"><span class="li-look"></span><button type="button" class="sa-btn" data-li-appearance>Appearance…</button></footer>
    </div>`;
  const card = doc.querySelector('.look-inspector');
  // The desktop: the wallpaper's adjustments, as Settings → Appearance → Wallpaper has them.
  const wallpaper = card.querySelector('.li-wallpaper');
  if (wallpaper && getTarget('wallpaper')) mountTargetControls(wallpaper, context, 'wallpaper', { only: input => input.type === 'number' });

  const sliders = Object.fromEntries([...card.querySelectorAll('[data-li-slider]')].map(input => [input.dataset.liSlider, input]));
  const shadow = card.querySelector('[data-li-toggle="shadow"]');
  const shownAs = { glass: value => (value < 100 ? `${value}%` : 'Solid'), tint: value => (value ? `${value}%` : 'None'), corners: value => `${value}px` };
  const show = (key, value) => {
    const input = sliders[key];
    if (!input) return;
    if (doc.activeElement !== input) input.value = String(value);
    input.nextElementSibling.textContent = shownAs[key](value);
    input.setAttribute('aria-valuetext', shownAs[key](value));
  };
  const sync = () => {
    show('glass', surfaceOpacity(target) ?? 100);
    show('tint', sourceOf(target, 'tint') ? levelOf(target, 'tint') : 0);
    show('corners', getWindowCorners());
    // Every window's on (Settings → Appearance → Windows): an app's window has it whatever its own says.
    const everyWindow = isWindow(target) && getShadowTargets().includes('windows');
    if (shadow) { shadow.checked = everyWindow || getShadowTargets().includes(target); shadow.disabled = everyWindow; }
    card.querySelector('.li-look').textContent = getThemeColours(getAppTheme())?.label || '';
  };
  const setStrength = (input, source, level) => strength(target, input, source, level);
  context.listen(card, 'input', event => {
    const key = event.target.dataset?.liSlider;
    if (!key) return;
    const value = Number(event.target.value);
    event.target.nextElementSibling.textContent = shownAs[key](value);
    if (key === 'glass') setSurfaceOpacity(target, value);
    else if (key === 'tint') setStrength('tint', TINT, value);
    else if (key === 'corners') setWindowCorners(value);
  });
  context.listen(card, 'change', event => {
    if (event.target !== shadow) return;
    const on = getShadowTargets();
    setShadowTargets(shadow.checked ? [...new Set([...on, target])] : on.filter(id => id !== target));
  });
  context.listen(card, 'click', event => {
    if (event.target.closest('[data-li-close]')) { hide('back'); return; }
    // The wallpaper's own (system/wallpaper/boot.js), as the command bar asks for them.
    const wallpaperAction = event.target.closest('[data-li-wallpaper]')?.dataset.liWallpaper;
    if (wallpaperAction) { window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail: { action: wallpaperAction } })); return; }
    if (event.target.closest('[data-li-appearance]')) {
      hide('none');
      void import('./settings-menu.js').then(menu => menu.openSettingsPage('appearance'));
      return;
    }
    if (event.target.closest('[data-li-reset]')) asAtmos(target);
  });
  sync();
  context.onCleanup(onBindingsChange(sync));
  context.onCleanup(onValuesChange(sync));
  context.onCleanup(onAppearanceChange(sync));
  return card;
}

/** The inspector for `target` (main.js says what was clicked), shown beside the click at the size it draws. */
async function open(target) {
  if (typeof target !== 'string' || !target) return;
  const made = await windowNow();
  if (!made) return;
  const card = draw(made.doc, target);
  shown = target;
  shownAt = Date.now();
  const rect = card.getBoundingClientRect();
  const size = { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
  // Its window the first time: not the shell's to place until Hyprland has said it's there.
  for (let tries = 0; shown === target && !(await api?.show(size)) && tries < 30; tries += 1) await new Promise(resolve => setTimeout(resolve, 100));
  shownAt = Date.now();
  (card.querySelector('input') || card.querySelector('button'))?.focus({ preventScroll: true });
  // Its window as big as what it draws, as that changes (a font come in, a row's words).
  const sized = new made.win.ResizeObserver(() => {
    if (shown !== target || !card.isConnected) return;
    const now = card.getBoundingClientRect();
    const next = { width: Math.ceil(now.width), height: Math.ceil(now.height) };
    if (next.width === size.width && next.height === size.height) return;
    Object.assign(size, next);
    void api?.show(size);
  });
  sized.observe(card);
  cleanups.push(() => sized.disconnect());
}

/** Away: the keyboard back to what had it ('back'), or left where a click took it ('none'). */
function hide(focus = 'back') {
  if (!shown) return;
  shown = null;
  stop();
  if (surface) surface.doc.body.replaceChildren();
  void api?.hide(focus);
}

if (api && surfaceWindowsHere()) api.onOpen(target => { void open(target); });
