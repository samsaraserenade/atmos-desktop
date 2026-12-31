/**
 * The hidden background window's page (background.html). It holds the boot
 * frames the main process gave it (4c: Finance, and sandboxed plugins';
 * plugins/background-main.cjs _bootFrameHome), through the same frame host as
 * the desktop window (plugin-frame-host.js, which answers the relay for them).
 */
import { listInstalledPlugins, listInstalledServices } from './plugins/plugin-list.js';
import { loadFramedPlugins, readyWeb } from './plugins/plugin-frame-host.js';
import { runBootHooks } from './boot/boot-registry.js';

// The main process lists only what this window holds (and the libraries they load).
const plugins = await listInstalledPlugins();
await readyWeb(plugins);
loadFramedPlugins({ plugins, services: await listInstalledServices() });
await runBootHooks();
window.__atmosBackgroundReady = true;
