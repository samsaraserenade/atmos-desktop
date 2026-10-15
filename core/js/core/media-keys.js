/**
 * The media keys in the Atmos session on Linux: the compositor takes them
 * (linux/hyprland.lua, sway.conf: atmos-control) and the main process hands
 * them here (session-control.cjs), so they do what Now Playing's commands
 * do, for whatever its widget shows: play-pause is rev/play, next and
 * previous rev/next and rev/previous. The compositor keeps them from the
 * page and from Chromium's own media controls, so one press is one action.
 */
import { runExtensionCommand } from './extension-frame-host.js';

const NOW_PLAYING = 'service:now-playing';
const COMMAND = Object.freeze({ 'play-pause': 'play', next: 'next', previous: 'previous' });

window.atmosCore?.onMediaKey?.(key => {
  const name = COMMAND[key];
  if (!name) return;
  runExtensionCommand(NOW_PLAYING, name, { args: '', value: null, options: {} })
    .catch(error => console.warn('[media keys]', error?.message || error));
});
