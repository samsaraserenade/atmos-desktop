/**
 * The hidden background window's page (background.html). It holds the boot
 * frames the main process gave it (4c: Location, Finance, and
 * sandboxed extensions'; main.js _bootFrameHome), and the
 * hubs (4b: Location's),
 * through the same frame host as the desktop window (extension-frame-host.js,
 * which answers the relay for them). Each hub's change is told to the other
 * windows (frames:push).
 */
import { relayPush } from './js/core/frame-relay.js';
import { listInstalledPlugins, listInstalledServices } from './js/core/extension-list.js';
import { loadFramedExtensions } from './js/core/extension-frame-host.js';
import { runBootHooks } from './js/core/boot-registry.js';
// Atmos's player's sound (player-engine.js): the queue is the main process's (player.cjs).
import './js/core/player-engine.js';

// The main process lists only what this window holds (and the libraries they load).
loadFramedExtensions({ plugins: await listInstalledPlugins(), services: await listInstalledServices() });
await runBootHooks();

// Started (or started again, after a crash): the others send what this should know.
relayPush('host:ready', null);
window.__atmosBackgroundReady = true;
