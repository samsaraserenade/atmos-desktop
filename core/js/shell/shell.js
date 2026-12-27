/**
 * A shell window's page (shell.html; shell-host.cjs): which surface it is
 * comes in its address. Each draws with the theme the desktop window sends
 * (look.js).
 */
import { followLook } from './look.js';
import { forwardAtmosKeys } from '../core/window-keys.js';

const surface = new URLSearchParams(location.search).get('surface');
document.documentElement.dataset.surface = surface || '';
followLook();
// Atmos's own keys while this window has the keyboard (the command bar, a flyout, Alt+Tab open to stay): the desktop window's to act on.
forwardAtmosKeys();
if (surface === 'taskbar') void import('./taskbar.js');
else if (surface === 'bar') void import('./bar.js');
else if (surface === 'switcher') void import('./switcher.js');
else if (surface === 'flyout') void import('./flyout.js');
else if (surface === 'notification') void import('./notification.js');
else if (surface === 'snip') void import('./snip.js');
else if (surface === 'leave') void import('./leave.js');
