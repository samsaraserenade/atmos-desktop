/**
 * Settings → Devices: where each device's settings go, the mouse and cursor, the keyboard's layout and every shortcut.
 */
import { settingsShortcutSections } from '../keys/keymap.mjs';
import { escapeHtml } from '../shared/escape-html.js';
import { keysHtml } from './controls.js';

// Settings → Devices: every keyboard shortcut, from the same table the keys
// come from (keymap.mjs). The commands are in the command bar, each with
// what it does.
/** Devices into `host` (its page): a place each for Audio and Monitor (returned: others draw them), the mouse, the keyboard, then every shortcut. */
export function drawDevices(host) {
  const sections = settingsShortcutSections().map(section => `
    <section class="sa-section" data-group="${escapeHtml(section.group)}">
      <div class="sa-heading">${escapeHtml(section.title)}</div>
      <div class="sa-card">${section.rows.map(row => `
        <div class="sa-row sm-keys-row" data-shortcut="${escapeHtml(row.id)}">
          <span class="sa-label">${escapeHtml(row.label)}</span>
          <span class="sa-control sm-keys">${keysHtml(row.display)}</span>
        </div>`).join('')}</div>
    </section>`).join('');
  host.classList.add('sm-hotkeys');
  host.innerHTML = `${['audio', 'monitor', 'mouse', 'keyboard'].map(id => `<div data-device="${id}"></div>`).join('')}${sections}`;
  const place = id => host.querySelector(`[data-device="${id}"]`);
  if (window.atmosCore?.mouse) void _renderMouseSection(place('mouse'));
  if (window.atmosCore?.keyboard) void _renderKeyboardSection(place('keyboard'));
  return { audio: place('audio'), monitor: place('monitor') };
}

// Settings → Devices, in the Atmos session on Hyprland: the
// layout every keyboard types with, and its variant (keyboard-layout.cjs
// applies and saves them; until one is chosen, the system's, as the
// installer set it). Drawn above the shortcuts once the main process lists
// xkeyboard-config's layouts.
async function _renderKeyboardSection(page) {
  if (!page) return;
  const section = document.createElement('section');
  section.className = 'sa-section sm-keyboard';
  page.append(section);
  const state = await window.atmosCore.keyboard.get().catch(error => ({ ok: false, error: error.message }));
  if (!section.isConnected) return;
  if (!state.ok) { section.remove(); return; }
  // The system's own when it isn't one on offer (two layouts, "ru,us"): shown first, as it is.
  const offered = state.layouts.some(item => item.name === state.layout);
  const layouts = offered ? state.layouts : [{ name: state.layout, description: `${state.layout} (the system's)` }, ...state.layouts];
  const variantOptions = layout => [{ name: '', description: 'Standard' }, ...(state.variants[layout] || [])]
    .map(item => `<option value="${escapeHtml(item.name)}"${item.name === (layout === state.layout ? state.variant : '') ? ' selected' : ''}>${escapeHtml(item.description)}</option>`).join('');
  section.innerHTML = `
    <div class="sa-heading">Keyboard</div>
    <div class="sa-card">
    <div class="sa-row"><span class="sa-label">Layout</span>
      <span class="sa-control"><select class="sa-select sm-keyboard-layout" aria-label="Keyboard layout">${layouts.map(item => `<option value="${escapeHtml(item.name)}"${item.name === state.layout ? ' selected' : ''}>${escapeHtml(item.description)}</option>`).join('')}</select></span></div>
    <div class="sa-row"><span class="sa-label">Variant</span>
      <span class="sa-control"><select class="sa-select sm-keyboard-variant" aria-label="Keyboard variant">${variantOptions(state.layout)}</select></span></div>
    </div>
    <div class="sm-display-note sm-keyboard-note" role="status" hidden></div>`;
  const layout = section.querySelector('.sm-keyboard-layout'), variant = section.querySelector('.sm-keyboard-variant'), note = section.querySelector('.sm-keyboard-note');
  variant.disabled = !offered;
  const choose = async () => {
    layout.disabled = variant.disabled = true;
    const result = await window.atmosCore.keyboard.set({ layout: layout.value, variant: variant.value }).catch(error => ({ ok: false, error: error.message }));
    note.hidden = false;
    note.classList.toggle('is-error', !result.ok);
    const name = layout.selectedOptions[0]?.textContent || result.layout;
    // Said only when it isn't on now (29 Oct: no line saying what you just saw happen).
    note.textContent = result.ok ? (result.applied?.hyprland ? '' : `${name}: from your next login`) : result.error;
    note.hidden = !note.textContent;
    if (result.ok) { state.layout = result.layout; state.variant = result.variant; }
    else { layout.value = state.layout; variant.innerHTML = variantOptions(state.layout); }
    layout.disabled = false;
    variant.disabled = !state.layouts.some(item => item.name === layout.value);
  };
  layout.addEventListener('change', () => { variant.innerHTML = variantOptions(layout.value); void choose(); });
  variant.addEventListener('change', choose);
}

// Settings → Devices, in the Atmos session
// on Hyprland: every mouse's speed, acceleration, wheel and buttons (mouse-settings.cjs applies and
// saves them); a touchpad's own rows only while one is there. Unchanged, the mouse is as it always was: raw, 1:1.
async function _renderMouseSection(page) {
  if (!page) return;
  const section = document.createElement('section');
  section.className = 'sa-section sm-mouse';
  page.append(section);
  const cursor = window.atmosCore?.cursor;
  const [state, pointer] = await Promise.all([
    window.atmosCore.mouse.get().catch(error => ({ ok: false, error: error.message })),
    // The pointer's theme and size (cursor-theme.cjs: the XCursor themes in ~/.local/share/icons, ~/.icons and
    // /usr/share/icons), here since 17 Dec (Desktop → Screen's until then).
    cursor ? cursor.get().catch(() => ({ ok: false })) : { ok: false },
  ]);
  if (!section.isConnected) return;
  if (!state.ok) { section.remove(); return; }
  const themes = pointer.ok ? (pointer.themes.includes(pointer.theme) ? pointer.themes : [pointer.theme, ...pointer.themes]) : [];
  const sizes = pointer.ok ? [...new Set([...pointer.sizes, pointer.size])].sort((a, b) => a - b) : [];
  const cursorRows = pointer.ok ? `<div class="sa-row"><span class="sa-label">Cursor</span>
      <span class="sa-control"><select class="sa-select sm-cursor-theme" aria-label="Cursor theme">${themes.map(name => `<option value="${escapeHtml(name)}"${name === pointer.theme ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></span></div>
    <div class="sa-row"><span class="sa-label">Cursor size</span>
      <span class="sa-control"><select class="sa-select sm-cursor-size" aria-label="Cursor size">${sizes.map(size => `<option value="${size}"${size === pointer.size ? ' selected' : ''}>${size}</option>`).join('')}</select></span></div>` : '';
  const slider = (key, label, { min, max }) => `<div class="sa-row"><span class="sa-label">${label}</span>
      <span class="sa-control"><span class="sa-slider"><input type="range" class="crange" data-mouse="${key}" min="${min}" max="${max}" step="5" aria-label="${label}"><output></output></span></span></div>`;
  const toggle = (key, label) => `<div class="sa-row"><span class="sa-label">${label}</span>
      <span class="sa-control"><label class="sm-toggle"><input type="checkbox" data-mouse="${key}" aria-label="${label}"><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label></span></div>`;
  section.innerHTML = `
    <div class="sa-heading">Mouse</div>
    <div class="sa-card">
    ${cursorRows}
    ${slider('speed', 'Pointer speed', state.ranges.speed)}
    ${slider('scroll', 'Scroll speed', state.ranges.scroll)}
    ${toggle('accel', 'Acceleration')}
    ${toggle('natural', 'Inverted Scroll')}
    ${toggle('leftHanded', 'Swap buttons')}
    ${state.touchpad ? `${toggle('touchpadTap', 'Tap to click')}${toggle('touchpadNatural', 'Touchpad Inverted Scroll')}` : ''}
    </div>
    <div class="sm-display-note sm-mouse-note" role="status" hidden></div>`;
  const note = section.querySelector('.sm-mouse-note');
  const controls = [...section.querySelectorAll('[data-mouse]')];
  const show = () => {
    for (const control of controls) {
      const value = state[control.dataset.mouse];
      if (control.type === 'checkbox') control.checked = value === true;
      else { control.value = String(value); control.nextElementSibling.textContent = `${value}%`; }
    }
  };
  show();
  const change = async (key, value) => {
    const result = await window.atmosCore.mouse.set({ [key]: value }).catch(error => ({ ok: false, error: error.message }));
    if (result.ok) Object.assign(state, result);
    // Said only when it isn't on now, as Keyboard's.
    note.textContent = result.ok ? (result.applied?.hyprland ? '' : 'From your next login') : result.error;
    note.classList.toggle('is-error', !result.ok);
    note.hidden = !note.textContent;
    show();
  };
  if (pointer.ok) {
    const theme = section.querySelector('.sm-cursor-theme');
    const size = section.querySelector('.sm-cursor-size');
    const choose = async () => {
      theme.disabled = size.disabled = true;
      const result = await cursor.set({ theme: theme.value, size: Number(size.value) }).catch(error => ({ ok: false, error: error.message }));
      note.textContent = result.ok ? (result.applied?.hyprland ? '' : 'Cursor: from your next login') : result.error;
      note.classList.toggle('is-error', !result.ok);
      note.hidden = !note.textContent;
      if (!result.ok) { theme.value = pointer.theme; size.value = String(pointer.size); }
      else { pointer.theme = result.theme; pointer.size = result.size; }
      theme.disabled = size.disabled = false;
    };
    theme.addEventListener('change', choose);
    size.addEventListener('change', choose);
  }
  for (const control of controls) {
    if (control.type === 'checkbox') control.addEventListener('change', () => void change(control.dataset.mouse, control.checked));
    else {
      // Its value beside it as it moves; told on letting go, not at every step.
      control.addEventListener('input', () => { control.nextElementSibling.textContent = `${control.value}%`; });
      control.addEventListener('change', () => void change(control.dataset.mouse, Number(control.value)));
    }
  }
}
