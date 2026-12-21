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
import { onAtmosDot } from './atmos-status.js';
import { inShell } from './taskbar.js';
import { activatePanelPlugin, isPanelPluginRegistered } from './panel-registry.js';
import { closePanel } from './taskbar-panels.js';
import { toggleCommandBar } from './command-bar.js';
import { onAppearanceChange, shownShadowTargets, panelGlasses, surfaceGlass, getSessionBlur, getWindowCorners } from './appearance.js';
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

/** Each panel's own look where a glass or a tint is wired to it, 64 at most: { panelOpacities: { id: 0–1 }, panelTints: { id: 'r,g,b' } }. */
function panelGlassPayload() {
  const own = Object.entries(panelGlasses()).filter(([id]) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)).slice(0, 64);
  return {
    panelOpacities: Object.fromEntries(own.map(([id, glass]) => [id, Math.max(0, Math.min(1, glass.opacity))])),
    panelTints: Object.fromEntries(own.map(([id, glass]) => [id, glass.rgb.replace(/\s+/g, '')])),
  };
}

function sendAppearance() {
  const root = document.documentElement;
  const value = name => root.style.getPropertyValue(name).trim() || getComputedStyle(root).getPropertyValue(name).trim();
  const rgb = name => value(name).replace(/\s+/g, '');
  const font = value('--app-font-family');
  // 0 is an opacity too (Interface Opacity at 0 %): the default only for none at all.
  const opacity = (name, fallback) => { const number = Number(value(name) || NaN); return Math.max(0, Math.min(1, Number.isFinite(number) ? number : fallback)); };
  link.send('appearance', {
    theme: root.dataset.appTheme || 'atmos-dark',
    scheme: root.style.colorScheme === 'light' ? 'light' : 'dark',
    tokens: { ink: rgb('--ink-rgb'), surface: rgb('--surface-rgb'), workspace: rgb('--workspace-rgb'), panelTint: rgb('--panel-tint-rgb') },
    // A family whose name the shell's check wouldn't take (a character it
    // doesn't allow): the system's sans-serif there instead.
    font: font && font.length <= 400 && FONT.test(font) ? font : 'sans-serif',
    // The accent (29 Oct: the bell's count, a choice on), #rrggbb, or none.
    ...(/^#[0-9a-f]{6}$/i.test(value('--accent')) ? { accent: value('--accent') } : {}),
    shellOpacity: opacity('--shell-opacity', 0.88),
    // Hyprland's one blur (the strongest glass wired to anything).
    shellBlur: getSessionBlur(),
    // Every window's corners (px; the theme's, or what's wired into them): Hyprland's (window-look.cjs tellCorners) and
    // what Atmos's own windows draw (look.js --window-radius).
    corners: getWindowCorners(),
    // What panels and apps show in their windows (their content, under the title bar): each panel's own look
    // where a glass or a tint is wired to it (Settings' board), else solid (22 Oct: no "Panels" behind them).
    panelOpacity: 1,
    ...panelGlassPayload(),
    // The taskbar's own glass (its window draws it, look.js): what's wired to it, solid with none.
    surfaces: { taskbar: { opacity: surfaceGlass('taskbar').opacity, rgb: surfaceGlass('taskbar').rgb.replace(/\s+/g, ''), blur: surfaceGlass('taskbar').blur } },
    // Backdrop Shadow (bindings.js): the shell's windows that cast it, by role, and the apps, by window class, for
    // Hyprland to draw (window-look.cjs tellShadow).
    shadow: shownShadowTargets().filter(id => id === 'taskbar' || id === 'windows'),
    shadowApps: shownShadowTargets().filter(id => id.startsWith('app:')).map(id => id.slice(4)),
    // Atmos's semantic colours (Settings → Appearance: positive, negative, neutral): an app in its own
    // window draws with them too (Finance's candles), as the desktop's widgets do.
    semantic: getSemanticColors(),
  });
}

if (inShell && link) {
  link.onMessage((topic, payload) => {
    if (topic === 'panel-activate' && isPanelPluginRegistered(payload?.id)) activatePanelPlugin(payload.id);
    else if (topic === 'panel-close') closePanel(payload?.id);
    else if (topic === 'open-settings') {
      void import('./settings-menu.js').then(menu => (payload?.page ? menu.openSettingsPage(payload.page) : menu.openSettingsMenu()));
    } else if (topic === 'command-bar') toggleCommandBar();
    // Atmos's own keys pressed in a panel's window or the shell's (main.js shell:shortcut): as if pressed here.
    else if (topic === 'shortcut' && ['command-bar'].includes(payload?.id)) runShortcut(payload.id);
    // What the main process has to say (atmos-control measure-glass's result).
    else if (topic === 'toast' && typeof payload?.title === 'string') {
      void import('./toast.js').then(({ showToast }) => showToast({ title: payload.title.slice(0, 120), detail: String(payload.detail || '').slice(0, 600), ms: 20000 }));
    }
    // A boot frame's key, pressed there: here, where its listener is (it relays it on).
    else if (topic === 'boot-key' && typeof payload?.code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(payload.code)) {
      document.dispatchEvent(new KeyboardEvent('keydown', { code: payload.code, key: payload.code === 'Space' ? ' ' : payload.code, bubbles: true, cancelable: true }));
    }
  });
  onAppearanceChange(sendAppearanceSoon);
  onSemanticColorChange(sendAppearanceSoon);
  window.addEventListener('app:state-loaded', () => setTimeout(sendAppearance, 0));
  setTimeout(sendAppearance, 0);
  // What Settings has to say, for the Atmos button in the taskbar's window.
  onAtmosDot(({ state, said }) => link.send('settings-dot', { state, said: said.slice(0, 600) }));
}
