/**
 * A shell window's page (shell.html; shell-host.cjs): which surface it is
 * comes in its address. Each draws with the theme the desktop window sends
 * (look.js).
 */
import { followLook } from './look.js';
import { forwardAtmosKeys } from '../keys/window-keys.js';

const asked = new URLSearchParams(location.search);
const surface = asked.get('surface');
// Another screen than the main one, by name.
if (asked.get('screen')) document.documentElement.dataset.screen = asked.get('screen');
document.documentElement.dataset.surface = surface || '';
followLook();
// Atmos's own keys while this window has the keyboard (the command bar, a flyout, Alt+Tab open to stay): the desktop window's to act on.
forwardAtmosKeys();
if (surface === 'taskbar') void import('./taskbar.js');
else if (surface === 'bar') void import('../launcher/bar.js');
else if (surface === 'switcher') void import('./switcher.js');
else if (surface === 'flyout') void import('./flyout.js');
else if (surface === 'snip') void import('./snip.js');
else if (surface === 'leave') void import('./leave.js');
else if (surface === 'wallpaper') void import('./wallpaper.js');
