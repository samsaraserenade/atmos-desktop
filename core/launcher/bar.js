/**
 * The command bar's window (shell-host.cjs showBar/hideBar): at the screen's
 * bottom left, its field in the taskbar's row (on the taskbar's own glass) and
 * above that its rail up the screen's edge, or its list, over any app, with the
 * keyboard while it's open.
 * The bar's logic stays in the desktop window (command-bar.js, mode
 * 'window'); this window has the field and draws the list from what it's sent
 * (command-bar-view.js), and sends back what's typed (with `rev`, its count
 * of its own edits), the keys the bar acts on, and clicks. Text the desktop
 * sets is taken only if nothing has been typed here since; keys typed in a
 * plugin's field before this window had the keyboard are put together with
 * what's typed here (mergeFollow), here, where both are known. The window stays
 * one size while it's open, clear above what it draws, so what's in it can move
 * without Hyprland (rail-motion.js); a flash takes the taskbar's row alone. It
 * says how wide what stands on the taskbar is as that changes (bar:size).
 */
import { listMarkup } from './command-bar-view.js';
import { railMotion } from './rail-motion.js';
import { PLACEHOLDER, mergeFollow } from './command-list.js';
import { keyboardGrace } from '../keys/keyboard-grace.js';

const core = window.atmosCore;
const link = core?.shellLink;
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape']);

const root = document.createElement('div');
root.className = 'bar-window';
root.innerHTML = `
  <div class="command-bar-list bar-window-list" id="command-bar-list" role="listbox"></div>
  <div class="command-bar-flash bar-window-flash" role="status" hidden></div>
  <div class="command-bar-field bar-window-field"><input class="command-bar-input" id="command-bar-input"></div>`;
// Nothing drawn until it's first opened: the window maps on the screen (hyprland.lua moves it away at once).
root.hidden = true;
document.body.append(root);
const list = root.querySelector('.bar-window-list');
const flashEl = root.querySelector('.bar-window-flash');
const input = root.querySelector('input');
input.type = 'text';
input.autocomplete = 'off';
input.spellcheck = false;
input.placeholder = PLACEHOLDER;
input.setAttribute('aria-label', 'Search apps and commands');
input.setAttribute('role', 'combobox');
input.setAttribute('aria-controls', 'command-bar-list');

let open = false;
let rev = 0;           // edits typed here since it opened
let flashTimer = null;

const send = payload => link?.send('bar-input', payload);

// The window: all of it while it's open (shell-windows.cjs BAR_SIZE), the taskbar's row for a flash (nothing else of it in
// the way of a click). The taskbar's top line opens under what stands on it: said as that changes.
const WHOLE = 480, ROW = 54;
let height = WHOLE;
let standing = 0;
let tall = 0; // what it shows above the taskbar, its height too: the edge light runs along it (the compositor's src/atmos/rim.cpp)
const tellSize = () => { void core?.commandBarWindow?.size(height, standing, tall); };
new ResizeObserver(() => {
  const box = list.getBoundingClientRect();
  const width = Math.ceil(box.width), high = Math.ceil(box.height);
  if (root.hidden || (width === standing && high === tall)) return;
  standing = width;
  tall = high;
  tellSize();
}).observe(list);
const motion = railMotion({ root, list });
let drawn = '';        // the list's markup: drawn again only when it changes, so what's moving keeps moving
let opening = false;   // the next list is the first since it opened
let atRest = '';       // the rail as it last opened with nothing typed: drawn at once the next time, before the bar's logic answers
const caret = () => Math.max(0, Math.min(input.selectionEnd ?? input.value.length, input.value.length));

function show(value, at) {
  root.hidden = false;
  clearTimeout(flashTimer);
  flashEl.hidden = true;
  root.classList.remove('is-flashing');
  open = true;
  opening = true;
  if (height !== WHOLE) { height = WHOLE; tellSize(); }
  grace.opened();
  rev = 0;
  input.value = value;
  input.focus();
  input.setSelectionRange(at, at);
  input.setAttribute('aria-expanded', 'true');
  // Nothing typed: the rail it showed last time, now (the same list arriving draws nothing again; another moves to it).
  if (!value && atRest) {
    root.setAttribute('data-rail', '');
    list.innerHTML = drawn = atRest;
    motion.play(null, { opening: true });
    opening = false;
  }
}

function hide() {
  open = false;
  input.value = '';
  input.blur();
  input.setAttribute('aria-expanded', 'false');
  list.innerHTML = '';
  list.style.minWidth = '';
  drawn = '';
  root.removeAttribute('data-rail');
  motion.clear();
}

// ── Typed and pressed here ──────────────────────────────────────────────────
input.addEventListener('input', () => {
  if (!open) return;
  rev += 1;
  send({ type: 'input', value: input.value.slice(0, 2000), caret: Math.min(caret(), 2000), rev });
});
input.addEventListener('keydown', event => {
  if (!open || event.isComposing || !KEYS.has(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  send({ type: 'key', key: event.key, shift: event.shiftKey, alt: event.altKey, rev });
});
// Choosing with the mouse keeps the field's focus and caret (not in an option's own field).
list.addEventListener('mousedown', event => { if (!event.target.closest('select, input')) event.preventDefault(); });
list.addEventListener('click', event => {
  const chip = event.target.closest('button[data-option]');
  if (chip) {
    send({ type: 'chip', id: chip.dataset.option, value: chip.hasAttribute('data-toggle') ? null : chip.dataset.value ?? null });
    input.focus();
    return;
  }
  const item = event.target.closest('[data-index]');
  if (item) send({ type: 'click', index: Number(item.dataset.index), shift: event.shiftKey, alt: event.altKey });
});
list.addEventListener('change', event => {
  if (event.target.tagName !== 'SELECT' || !event.target.dataset.option) return;
  send({ type: 'option', id: event.target.dataset.option, value: event.target.value.slice(0, 200) });
  input.focus();
});
list.addEventListener('input', event => {
  if (event.target.tagName !== 'INPUT' || !event.target.dataset.option) return;
  event.target.size = Math.max(6, event.target.value.length);
  send({ type: 'option', id: event.target.dataset.option, value: event.target.value.slice(0, 200) });
});
list.addEventListener('keydown', event => {
  if (event.target.tagName !== 'INPUT' || !event.target.dataset.option) return;
  if (event.key === 'Enter') { event.preventDefault(); send({ type: 'option-key', key: 'Enter', shift: event.shiftKey, alt: event.altKey }); }
  else if (event.key === 'Escape') { event.preventDefault(); input.focus(); }
});
// The keyboard gone to another window (a click there): the bar closes, and
// the keyboard stays there; in its first moments, taken back once instead
// (keyboard-grace.js: Hyprland settling as the bar opens from a bind).
const grace = keyboardGrace({ isOpen: () => open, refocus: () => core?.commandBarWindow?.refocus?.(), leave: () => send({ type: 'blur' }) });
window.addEventListener('blur', () => grace.blurred());
// Clicking the window's empty part (beside the rail, above the list): the bar closes.
root.addEventListener('mousedown', event => {
  if (open && event.target === root) { event.preventDefault(); send({ type: 'dismiss' }); }
});

// ── What the bar's logic says ──────────────────────────────────────────────
link?.onMessage((topic, payload) => {
  // Over the taskbar, whose glass is the field's; on its own (the taskbar away), it has its own.
  if (topic === 'bar-join') { if (payload?.onTaskbar) root.dataset.onTaskbar = ''; else delete root.dataset.onTaskbar; return; }
  if (topic !== 'bar') return;
  if (payload.type === 'open') show(payload.value, payload.caret);
  else if (payload.type === 'value') {
    // Only over what it was set for: anything typed here since stands.
    if (!open || payload.base !== rev) return;
    input.value = payload.value;
    input.setSelectionRange(payload.caret, payload.caret);
  } else if (payload.type === 'list') {
    if (!open) return;
    // An option's own field being typed in keeps its focus and caret through the redraw.
    const active = document.activeElement;
    const editing = list.contains(active) && active.dataset?.option ? { id: active.dataset.option, start: active.selectionStart, end: active.selectionEnd } : null;
    const markup = listMarkup(payload.state);
    if (payload.state.rail && !input.value) atRest = markup;
    if (markup === drawn && root.hasAttribute('data-rail') === !!payload.state.rail) { opening = false; return; }
    drawn = markup;
    const from = motion.measure();
    const wasRail = root.hasAttribute('data-rail');
    root.toggleAttribute('data-rail', !!payload.state.rail);
    // A list is as wide as what's in it (31 Dec: "this huge menu kinda hurts me spiritually"), and doesn't shrink
    // back and forth while you narrow it down.
    const wide = payload.state.rail || wasRail ? 0 : list.offsetWidth;
    list.style.minWidth = wide ? `${wide}px` : '';
    list.innerHTML = markup;
    motion.play(from, { opening });
    opening = false;
    if (!payload.state.rail) list.querySelector('.command-bar-item.active')?.scrollIntoView({ block: 'nearest' });
    if (editing) {
      const again = [...list.querySelectorAll('input[data-option]')].find(element => element.dataset.option === editing.id);
      if (again) { again.focus(); try { again.setSelectionRange(editing.start, editing.end); } catch { /* not a text field */ } }
    }
  } else if (payload.type === 'follow') {
    if (!open) return;
    const merged = mergeFollow({ handed: payload.handed, value: input.value, next: payload.next, caret: caret() });
    if (!merged) return;
    input.value = merged.value;
    input.setSelectionRange(merged.caret, merged.caret);
    rev += 1;
    send({ type: 'input', value: input.value.slice(0, 2000), caret: Math.min(caret(), 2000), rev, handed: merged.handed.slice(0, 2000) });
  } else if (payload.type === 'close') {
    hide();
  } else if (payload.type === 'flash') {
    // What a command did, where the field was, for a moment; then away.
    hide();
    root.hidden = false;
    root.classList.add('is-flashing');
    standing = 0;
    height = ROW;
    tellSize();
    flashEl.textContent = payload.text;
    flashEl.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashEl.hidden = true;
      root.classList.remove('is-flashing');
      if (!open) { height = WHOLE; void core?.commandBarWindow?.hide(); }
    }, payload.ms);
  }
});
// Shown again with the keyboard: the field has it.
window.addEventListener('focus', () => { if (open) input.focus(); });
