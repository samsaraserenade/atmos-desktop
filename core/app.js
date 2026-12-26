/** Core renderer entry point. Extension contributions are discovered at runtime. */

import { load, forgetStateNamespaces }    from './js/persist.js';
import './js/core/context-menu.js';
import './js/core/atmos-status.js';
import './js/core/taskbar.js';
import './js/core/taskbar-panels.js';
import './js/core/taskbar-tray.js';
import './js/core/notification-surface.js';
import './js/core/screenshot.js';
import { registerTerminalPanel } from './system/terminal/terminal-panel.js';
import { registerFilesPanel } from './system/files/files-panel.js';
import './js/core/command-bar.js';
import './js/core/shell-link.js';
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
import { holdSwitcherHere }                 from './js/core/window-keys.js';
import { startCanvasPan }                   from './js/core/canvas-pan.js';
import { startDesktopMenu }                 from './js/core/desktop-menu.js';
import { runBootHooks }                    from './js/core/boot-registry.js';
import { loadFramedExtensions, readyWeb }           from './js/core/extension-frame-host.js';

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
const _plugins = await listInstalledPlugins();
await readyWeb(_plugins);
loadFramedExtensions({ plugins: _plugins, services: await listInstalledServices(), elsewhere: _elsewhere });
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
}
holdSwitcherHere();

// The desktop as a canvas: a press on the bare desktop, held, moves the apps' windows with the pointer (in the session).
startCanvasPan();
// Its right-click menu's own controls (Show all windows, Show desktop, Screenshot, Lock), in the session.
void startDesktopMenu();

// After an upgrade, extensions are downloaded in the background; once they
// are, Settings → Extensions shows them waiting for a restart.
const _showDownloaded = () => import('./js/core/settings-menu.js').then(module => module.openExtensionManager()).catch(() => {});
window.atmosCore?.extensionManager?.onUpgradeDownloaded?.(_showDownloaded);
// A reminder that an Atmos update is waiting, clicked: Settings → Atmos.
window.atmosCore?.extensionManager?.onShowManager?.(() => import('./js/core/settings-menu.js').then(module => module.openAtmosSettings()).catch(() => {}));
// (The page may start after the download finished.)
if (await window.atmosCore?.extensionManager?.upgradeDownloaded?.().catch(() => false)) _showDownloaded();

// Run extension startup hooks in deterministic order.
await runBootHooks();

// Startup finished (the e2e scripts wait for it).
window.__atmosBootComplete = true;
