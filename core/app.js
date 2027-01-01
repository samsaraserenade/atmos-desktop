/** Core renderer entry point. Plugin contributions are discovered at runtime. */

import { load, forgetStateNamespaces }    from './shared/persist.js';
import './shared/context-menu.js';
import './desktop/atmos-status.js';
import './desktop/taskbar.js';
import './desktop/taskbar-panels.js';
import './desktop/taskbar-tray.js';
import './desktop/screenshot.js';
import { registerTerminalPanel } from './system/terminal/terminal-panel.js';
import { registerFilesPanel } from './system/files/files-panel.js';
import './launcher/command-bar.js';
import './desktop/shell-link.js';
import './plugins/frame-relay.js';
import './theme/appearance.js';
import { loadSystemState,
         loadSystemSettings,
         loadSystemBoot }                  from './boot/system-services.js';
import { listInstalledPlugins,
         listInstalledServices }           from './plugins/plugin-list.js';
import { ensureDefaultPanelPlugin, setWindowedPanels } from './desktop/panel-registry.js';
import { startCanvasPan }                   from './desktop/canvas-pan.js';
import { startDesktopMenu }                 from './desktop/desktop-menu.js';
import { runBootHooks }                    from './boot/boot-registry.js';
import { loadFramedPlugins, readyWeb }           from './plugins/plugin-frame-host.js';

// Register the system services' state before loading the shared state blob.
await loadSystemState();
load();
// Plugins removed with their data at this start (plugin-manager.cjs):
// forget their state namespaces (a plugin and a service may use kind-id).
try {
  const removed = await window.atmosCore?.extensionManager?.takeDataCleanup?.() || [];
  if (removed.length) forgetStateNamespaces(removed.flatMap(({ kind, id }) => [id, `${kind}-${id}`]));
} catch (error) {
  console.warn('[app] could not clear removed plugins\' data:', error.message);
}

// The system services' Appearance settings, once state is loaded, then their
// boot hooks (the background layer: Wallpaper).
await loadSystemSettings();
await loadSystemBoot();

// Every plugin runs in sandboxed frames; register their surfaces with
// Core's registries.
// With the shell's windows, some boot frames are the background window's: the
// main process says which.
const _elsewhere = document.documentElement.dataset.shell !== undefined
  ? await window.atmosCore?.frameRelay?.elsewhere?.().catch(() => []) ?? []
  : [];
const _plugins = await listInstalledPlugins();
await readyWeb(_plugins);
loadFramedPlugins({ plugins: _plugins, services: await listInstalledServices(), elsewhere: _elsewhere });
// Atmos's own panels, after the plugins' (on Linux): the Terminal, Atmos Files.
registerTerminalPanel();
registerFilesPanel();

// With the shell's windows, every panel is a window of its own: showing one opens it. None at start.
if (document.documentElement.dataset.shell !== undefined) {
  const windowed = await window.atmosCore?.panelWindow?.list?.().catch(() => []) ?? [];
  const openWindow = id => { void window.atmosCore?.panelWindow?.open(id); };
  setWindowedPanels(windowed, openWindow);
  // A sandboxed plugin started or stopped while Atmos runs: its panel gets a window, or loses it.
  window.atmosCore?.panelWindow?.onChanged?.(ids => setWindowedPanels(ids, openWindow));
}

// Without them, one is shown here.
ensureDefaultPanelPlugin();

// The desktop as a canvas: a press on the bare desktop, held, moves the apps' windows with the pointer (in the session).
startCanvasPan();
// Its right-click menu's own controls (Show all windows, Show desktop, Snap to grid), in the session.
void startDesktopMenu();

// After an upgrade, plugins are downloaded in the background; once they
// are, Settings → Plugins shows them waiting for a restart.
const _showDownloaded = () => import('./settings/settings-menu.js').then(module => module.openPluginManager()).catch(() => {});
window.atmosCore?.extensionManager?.onUpgradeDownloaded?.(_showDownloaded);
// A reminder that an Atmos update is waiting, clicked: Settings → Atmos.
window.atmosCore?.extensionManager?.onShowManager?.(() => import('./settings/settings-menu.js').then(module => module.openAtmosSettings()).catch(() => {}));
// (The page may start after the download finished.)
if (await window.atmosCore?.extensionManager?.upgradeDownloaded?.().catch(() => false)) _showDownloaded();

// Run plugin startup hooks in deterministic order.
await runBootHooks();

// Settings, if its window was open as the page before this one went.
if (sessionStorage.getItem('atmos:settings-reopen') !== null) void import('./settings/settings-menu.js').then(module => module.reopenSettings()).catch(() => {});

// Startup finished (the e2e scripts wait for it).
window.__atmosBootComplete = true;
