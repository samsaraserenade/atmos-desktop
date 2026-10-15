/**
 * Atmos's desktop window's side of the shell:
 * with the shell's windows (shell-host.cjs), the taskbar is a window of its
 * own, so this page tells it what to show and does what it asks, through the
 * main process (shell-windows.cjs says which messages, in which shapes).
 *
 *   tells     the open panels (taskbar-panels.js), the theme as drawn here,
 *             Settings' dot (an approval, a failure, a newer Atmos)
 *   does      show a panel, close one, open Settings, the command bar
 */
import { inShell } from './taskbar.js';
import { activatePanelPlugin, isPanelPluginRegistered } from './panel-registry.js';
import { closePanel } from './taskbar-panels.js';
import { toggleCommandBar } from './command-bar.js';
import { onAppearanceChange, appearanceState } from './appearance.js';
import { getSemanticColors, onSemanticColorChange } from './semantic-colors.js';
import { runShortcut } from './shortcuts.js';

const link = window.atmosCore?.shellLink || null;
const FONT = /^[A-Za-z0-9 ,'"._-]*$/;

/** The theme as this page draws it: what the shell's windows draw with. */
// A slider in Settings changes the appearance on every input event: the
// shell's and panels' windows are told once per frame (or within 100 ms
// when this window draws no frames), with what it is by then.
let _appearanceQueued = false;
function sendAppearanceSoon() {
  if (_appearanceQueued) return;
  _appearanceQueued = true;
  let timer = null;
  const go = () => {
    if (!_appearanceQueued) return;
    _appearanceQueued = false;
    clearTimeout(timer);
    sendAppearance();
  };
  requestAnimationFrame(go);
  timer = setTimeout(go, 100);
}

function sendAppearance() {
  const root = document.documentElement;
  const value = name => root.style.getPropertyValue(name).trim() || getComputedStyle(root).getPropertyValue(name).trim();
  const rgb = name => value(name).replace(/\s+/g, '');
  const font = value('--app-font-family');
  link.send('appearance', {
    theme: root.dataset.appTheme || 'atmos-dark',
    scheme: root.style.colorScheme === 'light' ? 'light' : 'dark',
    tokens: { ink: rgb('--ink-rgb'), surface: rgb('--surface-rgb'), workspace: rgb('--workspace-rgb'), panelTint: rgb('--panel-tint-rgb') },
    // A family whose name the shell's check wouldn't take (a character it
    // doesn't allow): the system's sans-serif there instead.
    font: font && font.length <= 400 && FONT.test(font) ? font : 'sans-serif',
    shellOpacity: Math.max(0, Math.min(1, Number(value('--shell-opacity')) || 0.88)),
    shellBlur: Math.max(0, Math.min(60, parseFloat(value('--shell-blur')) || 0)),
    // What panels and apps show in their windows (their content, under the title bar): Panel Opacity,
    // and each panel's own where it has one (Settings → Appearance → Glass, Custom).
    panelOpacity: Math.max(0, Math.min(1, Number(value('--default-panel-opacity')) || 0.69)),
    panelOpacities: Object.fromEntries(Object.entries(appearanceState.panelOverrides || {})
      .filter(([id, override]) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && Number.isFinite(override?.opacity))
      .slice(0, 64).map(([id, override]) => [id, Math.max(0, Math.min(1, override.opacity / 100))])),
    // Panels' own windows: the taskbar's glass, or solid (Settings → Appearance → Glass Windows).
    glassWindows: appearanceState.glassWindows !== false,
    // Atmos's semantic colours (Settings → Appearance: positive, negative, neutral): an app in its own
    // window draws with them too (Finance's candles), as the desktop's widgets do.
    semantic: getSemanticColors(),
  });
}

/** Settings' dot, as sidebar-shell.js sets it on the Settings button. */
function sendSettingsDot(button) {
  const state = button.classList.contains('has-attention') ? 'attention' : button.classList.contains('has-update') ? 'update' : null;
  link.send('settings-dot', { state });
}

if (inShell && link) {
  link.onMessage((topic, payload) => {
    if (topic === 'panel-activate' && isPanelPluginRegistered(payload?.id)) activatePanelPlugin(payload.id);
    else if (topic === 'panel-close') closePanel(payload?.id);
    else if (topic === 'open-settings') {
      void import('./settings-menu.js').then(menu => (payload?.page ? menu.openSettingsPage(payload.page) : menu.openSettingsMenu()));
    } else if (topic === 'command-bar') toggleCommandBar();
    // Atmos's own keys pressed in a panel's window or the shell's (main.js shell:shortcut): as if pressed here.
    else if (topic === 'shortcut' && ['command-bar', 'settings', 'sidebar'].includes(payload?.id)) runShortcut(payload.id);
    // What the main process has to say (atmos-control measure-glass's result).
    else if (topic === 'toast' && typeof payload?.title === 'string') {
      void import('./toast.js').then(({ showToast }) => showToast({ title: payload.title.slice(0, 120), detail: String(payload.detail || '').slice(0, 600), ms: 20000 }));
    }
    // A boot frame's key (Space for Now Playing), pressed there: here, where its listener is (it relays it on).
    else if (topic === 'boot-key' && typeof payload?.code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(payload.code)) {
      document.dispatchEvent(new KeyboardEvent('keydown', { code: payload.code, key: payload.code === 'Space' ? ' ' : payload.code, bubbles: true, cancelable: true }));
    }
  });
  onAppearanceChange(sendAppearanceSoon);
  onSemanticColorChange(sendAppearanceSoon);
  window.addEventListener('app:state-loaded', () => setTimeout(sendAppearance, 0));
  setTimeout(sendAppearance, 0);
  const settings = document.getElementById('sidebar-footer-settings');
  if (settings) {
    new MutationObserver(() => sendSettingsDot(settings)).observe(settings, { attributes: true, attributeFilter: ['class'] });
    sendSettingsDot(settings);
  }
}
