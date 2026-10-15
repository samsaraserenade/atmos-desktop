/**
 * The hidden background window's page (background.html). It holds the boot
 * frames the main process gave it (4c: Location, Now Playing, Finance, and
 * community extensions'; 6c: Audio Player's; main.js _bootFrameHome), an
 * Audio service for them, and the hubs (4b: Location's; 6c: Now Playing's),
 * through the same frame host as the desktop window (extension-frame-host.js,
 * which answers the relay for them). Each hub's change is told to the other
 * windows (frames:push).
 */
import { relayPush } from './js/core/frame-relay.js';
import { listInstalledPlugins, listInstalledServices } from './js/core/extension-list.js';
import { loadFramedExtensions } from './js/core/extension-frame-host.js';
import { runBootHooks } from './js/core/boot-registry.js';
// An Audio service of its own (6c): what the engines here play (Audio
// Player's) plays here; a Blob never goes between windows.
import './system/audio/boot.js';

// The main process lists only what this window holds (and the libraries they load).
loadFramedExtensions({ plugins: await listInstalledPlugins(), services: await listInstalledServices() });
await runBootHooks();

// Started (or started again, after a crash): the others send what this should know.
relayPush('host:ready', null);
window.__atmosBackgroundReady = true;
