/** Core renderer entry point. Extension contributions are discovered at runtime. */

import { load, forgetStateNamespaces }    from './js/persist.js';
import './js/core/context-menu.js';
import './js/core/atmos-status.js';
import './js/core/taskbar.js';
import './js/core/taskbar-panels.js';
import './js/core/taskbar-tray.js';
import './js/core/screenshot.js';
// Atmos's player's sound, for Atmos as one window (with the shell's windows, the background window's plays).
import './js/core/player-engine.js';
import { registerTerminalPanel } from './js/core/terminal-panel.js';
import { registerFilesPanel } from './js/core/files-panel.js';
import './js/core/command-bar.js';
import './js/core/shell-link.js';
import './js/core/look-inspector.js';
import './js/core/frame-relay.js';
import './js/core/appearance.js';
import { loadSystemState,
         loadSystemSettings,
         loadSystemBoot }                  from './js/core/system-services.js';
import { listInstalledPlugins,
         listInstalledServices }           from './js/core/extension-list.js';
import { ensureDefaultPanelPlugin,
         setWindowedPanels,
         isWindowedPanel,
         activatePanelPlugin,
         getPersistedPanelPluginId,
         isPanelPluginRegistered,
         listPanelPlugins,
         restorePanelWorkspace }            from './js/core/panel-registry.js';
import { openOnboardingSettings }           from './js/core/settings-menu.js';
import { initTaskView }                     from './js/core/task-view.js';
import { startCanvasPan }                   from './js/core/canvas-pan.js';
import { startDesktopMenu }                 from './js/core/desktop-menu.js';
import { runBootHooks }                    from './js/core/boot-registry.js';
import { loadFramedExtensions }           from './js/core/extension-frame-host.js';

// ── Title bar controls ────────────────────────────────────────────────────────
// In the Atmos session the page is the desktop (js/boot/session.js): no
// window header at all, so no drag area either; it's never drawn there.
if (document.documentElement.dataset.session !== undefined) document.getElementById('titlebar')?.remove();
document.getElementById('win-min')  ?.addEventListener('click', () => window.atmosCore?.minimize());
document.getElementById('win-max')  ?.addEventListener('click', () => window.atmosCore?.maximize());
document.getElementById('win-close')?.addEventListener('click', () => window.atmosCore?.close());

const _fullscreenButton = document.getElementById('win-fullscreen');
function _syncFullscreenButton(fullscreen) {
  if (!_fullscreenButton) return;
  _fullscreenButton.classList.toggle('active', !!fullscreen);
  _fullscreenButton.setAttribute('aria-pressed', String(!!fullscreen));
  const label = fullscreen ? 'Exit borderless fullscreen' : 'Enter borderless fullscreen';
  _fullscreenButton.title = label;
  _fullscreenButton.setAttribute('aria-label', label);
  document.documentElement.classList.toggle('window-fullscreen', !!fullscreen);
}
_fullscreenButton?.addEventListener('click', async () => {
  _syncFullscreenButton(await window.atmosCore?.toggleFullscreen?.());
});
window.atmosCore?.onFullscreenChange?.(_syncFullscreenButton);
window.atmosCore?.isFullscreen?.()?.then(_syncFullscreenButton);

function _syncMaximizedState(maximized) {
  document.documentElement.classList.toggle('window-maximized', !!maximized);
}
window.atmosCore?.onMaximizedChange?.(_syncMaximizedState);
window.atmosCore?.isMaximized?.()?.then(_syncMaximizedState);

// ── Double-click title bar → toggle fullscreen ────────────────────────────────
document.getElementById('titlebar')?.addEventListener('dblclick', event => {
  if (event.target.closest('.win-controls')) return;
  window.atmosCore?.toggleFullscreen();
});

// Register the system services' state before loading the shared state blob.
await loadSystemState();
load();
// Extensions removed with their data at this start (extension-manager.cjs):
// forget their state namespaces (a plugin and a service may use kind-id).
try {
  const removed = await window.atmosCore?.extensionManager?.takeDataCleanup?.() || [];
  if (removed.length) forgetStateNamespaces(removed.flatMap(({ kind, id }) => [id, `${kind}-${id}`]));
} catch (error) {
  console.warn('[app] could not clear removed extensions\' data:', error.message);
}

// The system services' Appearance settings, once state is loaded, then their
// boot hooks (the background layer: Audio and Wallpaper).
await loadSystemSettings();
await loadSystemBoot();

// Every extension runs in sandboxed frames; register their surfaces with
// Core's registries.
// With the shell's windows, some boot frames are the background window's: the
// main process says which.
const _elsewhere = document.documentElement.dataset.shell !== undefined
  ? await window.atmosCore?.frameRelay?.elsewhere?.().catch(() => []) ?? []
  : [];
loadFramedExtensions({ plugins: await listInstalledPlugins(), services: await listInstalledServices(), elsewhere: _elsewhere });
// Atmos's own panels, after the extensions' (on Linux): the Terminal, Atmos Files.
registerTerminalPanel();
registerFilesPanel();

// With the shell's windows, some panels are windows of their own (step 5):
// showing one opens its window. Never at start: one shown when Atmos last
// stopped stays shut (the panel before it shows).
if (document.documentElement.dataset.shell !== undefined) {
  const windowed = await window.atmosCore?.panelWindow?.list?.().catch(() => []) ?? [];
  const openWindow = id => { void window.atmosCore?.panelWindow?.open(id); };
  setWindowedPanels(windowed, openWindow);
  // A sandboxed extension started or stopped while Atmos runs: its panel gets a window, or loses it.
  window.atmosCore?.panelWindow?.onChanged?.(ids => setWindowedPanels(ids, openWindow));
}

// Preserve the restored selection before mounting the registry default.
const _savedPanelId = getPersistedPanelPluginId();

if (listPanelPlugins().length > 0) {
  document.getElementById('media-fullscreen')?.classList.remove('panel-host-empty');
  ensureDefaultPanelPlugin();
  if (_savedPanelId && isPanelPluginRegistered(_savedPanelId) && !isWindowedPanel(_savedPanelId)) {
    activatePanelPlugin(_savedPanelId);
  }
  restorePanelWorkspace();
  initTaskView();
}

// The desktop as a canvas: a press on the bare desktop, held, moves the apps' windows with the pointer (in the session).
startCanvasPan();
// Its right-click menu's own controls (Show all windows, Task View, Show desktop, Screenshot, Lock), in the session.
void startDesktopMenu();

// First start of an installed Atmos: choose from the extensions its sources
// offer (Settings, first run), only when one offers any (28 Oct: the shell is
// released alone; with none installed, Settings opened at every start).
const _setup = await window.atmosCore?.extensionManager?.setup?.().catch(() => null);
// After an upgrade, extensions are downloaded in the background; once they
// are, Settings → Extensions shows them waiting for a restart.
const _showDownloaded = () => import('./js/core/settings-menu.js').then(module => module.openExtensionManager()).catch(() => {});
window.atmosCore?.extensionManager?.onUpgradeDownloaded?.(_showDownloaded);
// A reminder that an Atmos update is waiting, clicked: Settings → Atmos.
window.atmosCore?.extensionManager?.onShowManager?.(() => import('./js/core/settings-menu.js').then(module => module.openAtmosSettings()).catch(() => {}));
if (_setup?.upgradeDownloaded) _showDownloaded();
if (_setup?.needed && _setup.packages?.some(item => item.kind === 'plugin')) {
  openOnboardingSettings();
}

// Run extension startup hooks in deterministic order.
await runBootHooks();

// Startup finished: lets the boot splash in index.html fade out.
window.__atmosBootComplete = true;
window.dispatchEvent(new Event('atmos:boot-complete'));
