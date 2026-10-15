/**
 * A panel's own window (panel.html; panel-window-host.cjs), in the Atmos
 * session with the shell's windows: Core's title bar, drawn with the theme
 * the desktop window sends (js/shell/look.js), and one panel under it: the
 * Terminal (terminal-panel.js), Atmos Files (files-panel.js), or an
 * extension's panel in its frame (extension-frame-host.js mountPanelWindow),
 * whose state, calls and events reach the other windows through the main
 * process. An app's window (Atmos Browser's, step 6) holds its engine and its
 * web pages too, from the start, hidden until shown.
 *
 * The title bar is dragged to move the window (Hyprland moves it; to the
 * screen's edge, it snaps: hyprland.lua atmosSnap); its buttons minimise,
 * maximise (Atmos's: above the taskbar; a double-click on the title too;
 * the pointer resting on it shows the snap layouts) and close it. Atmos's own keys typed here do what they
 * do in the desktop window (window-keys.js); Ctrl+R reloads the panel's
 * frame (main's, as in the desktop window).
 */
import { followLook } from '../shell/look.js';
import { forwardAtmosKeys } from '../core/window-keys.js';
import { snapLayoutsOnHover } from '../core/snap-layouts-hover.js';
import { communityMarkElement } from '../core/community-mark.js';

const api = window.atmosCore?.panelWindow;
const body = document.getElementById('panel-body');
const ICON_DATA = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

followLook();

const info = await api?.info?.().catch(() => null);
if (info) {
  document.title = info.label;
  document.querySelector('.panel-titlebar-label').textContent = info.label;
  // A community extension's panel (Q22): marked beside its name, in this
  // page's own title bar, which its frame (below it) can't reach. The main
  // process says so from its record of the extension, not the panel's word.
  if (info.community === true) document.querySelector('.panel-titlebar-label').after(communityMarkElement(document));
  if (typeof info.icon === 'string' && ICON_DATA.test(info.icon)) {
    // Atmos's own monochrome icon, as a mask in the title bar's text colour: it follows the theme
    // (Audio Player's is drawn in black: as an <img> it stayed black on a dark title bar).
    const image = document.createElement('span');
    image.className = 'panel-titlebar-mask';
    image.style.setProperty('--panel-icon', `url('${info.icon}')`);
    document.querySelector('.panel-titlebar-icon').append(image);
  }
  document.documentElement.dataset.panel = info.id;
}

for (const button of document.querySelectorAll('.panel-titlebar-buttons button:not([data-action="maximise"])')) {
  button.addEventListener('click', () => { void api?.control(button.dataset.action); });
}

// ── Maximise, borderless, fullscreen ──
// A click maximises (as before); held HOLD_MS (the button fills as it's
// held), borderless: maximised, the sidebar and the taskbar still there, no
// title bar; with Ctrl, fullscreen: nothing else on screen. In either, a
// click on it (the title bar comes back while the pointer is at the top
// edge), Esc or F11 puts it back as a window.
const HOLD_MS = 450;
const maximiseButton = document.querySelector('.panel-titlebar-buttons [data-action="maximise"]');
let mode = 'window';
let press = null;
const MAXIMISE_TITLE = 'Maximise (hold: borderless; Ctrl+click: full screen)';
function showMode(next) {
  mode = next;
  if (next === 'window') delete document.documentElement.dataset.chrome; else document.documentElement.dataset.chrome = next;
  document.documentElement.removeAttribute('data-chrome-peek');
  maximiseButton.title = next === 'window' ? MAXIMISE_TITLE : 'Back to a window (Esc)';
  maximiseButton.setAttribute('aria-label', next === 'window' ? 'Maximise' : 'Back to a window');
}
showMode('window');
api?.onChrome?.(showMode);
maximiseButton.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  if (mode !== 'window') { press = { back: true }; return; }
  press = { ctrl: event.ctrlKey, held: false, timer: 0 };
  if (event.ctrlKey) return;
  maximiseButton.style.setProperty('--hold-ms', `${HOLD_MS}ms`);
  maximiseButton.classList.add('holding');
  press.timer = setTimeout(() => {
    if (!press) return;
    press.held = true;
    maximiseButton.classList.remove('holding');
    void api?.control('borderless');
  }, HOLD_MS);
});
const endPress = (act, event = null) => {
  if (!press) return;
  const done = press;
  press = null;
  clearTimeout(done.timer);
  maximiseButton.classList.remove('holding');
  if (!act || done.held) return;
  void api?.control(done.back ? 'window' : done.ctrl || event?.ctrlKey ? 'fullscreen' : 'maximise');
};
maximiseButton.addEventListener('pointerup', event => endPress(true, event));
maximiseButton.addEventListener('pointerleave', () => endPress(false));
maximiseButton.addEventListener('pointercancel', () => endPress(false));
// The keyboard on it (Enter, Space: a click with no pointer): as a click.
maximiseButton.addEventListener('click', event => {
  if (event.detail !== 0) return;
  void api?.control(mode !== 'window' ? 'window' : event.ctrlKey ? 'fullscreen' : 'maximise');
});
// The pointer at the top edge: the title bar slides in, over the content, until the pointer leaves it.
const reveal = document.createElement('div');
reveal.className = 'panel-reveal';
document.body.append(reveal);
let peekTimer = 0;
reveal.addEventListener('pointerenter', () => { clearTimeout(peekTimer); if (mode !== 'window') document.documentElement.setAttribute('data-chrome-peek', ''); });
const titlebar = document.querySelector('.panel-titlebar');
titlebar.addEventListener('pointerenter', () => clearTimeout(peekTimer));
titlebar.addEventListener('pointerleave', () => { clearTimeout(peekTimer); peekTimer = setTimeout(() => document.documentElement.removeAttribute('data-chrome-peek'), 500); });
// F11: fullscreen, or back (taken first, before a terminal or a page's own use of it). A frame's F11 it
// didn't use reaches here too; the main process makes the window full screen only just after a real key
// or click in it (panel-window-host.cjs control), since a frame's script can make one up.
window.addEventListener('keydown', event => {
  if (event.key !== 'F11' || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  void api?.control(mode === 'fullscreen' ? 'window' : 'fullscreen');
}, true);
// Esc: back to a window, when nothing here took it (Files closing its viewer, a frame's own use of it); never
// the Terminal's (what runs in it uses Esc: vim). A frame's Esc it didn't use reaches here (its SDK hands it over).
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || mode === 'window' || event.defaultPrevented || info?.id === 'terminal') return;
  event.preventDefault();
  void api?.control('window');
});
// Maximised or snapped: square corners, as Hyprland draws them then (main.js _tellSquare).
api?.onSquare?.((square, maximised) => { document.documentElement.toggleAttribute('data-square', square); document.documentElement.toggleAttribute('data-maximised', maximised); });
// The pointer resting on maximise: the snap layouts below it (step 8).
snapLayoutsOnHover(document.querySelector('.panel-titlebar-buttons [data-action="maximise"]'), box => { void api?.snapLayouts?.(box)?.catch?.(() => false); });
document.querySelector('.panel-titlebar').addEventListener('dblclick', event => {
  if (!event.target.closest('.panel-titlebar-buttons')) void api?.control('maximise');
});

// Atmos's own keys: here, or handed over by the panel's frame (its SDK posts them; the frame host dispatches them on this document).
forwardAtmosKeys({ bootKeys: Array.isArray(info?.bootKeys) ? info.bootKeys : [] });

if (info?.id === 'terminal') {
  const terminal = await import('../core/terminal-panel.js');
  terminal.mountTerminal(body);
  api?.onNewTab?.(() => terminal.newTerminalTab());
} else if (info?.id === 'files' || info?.id === 'files-pick') {
  // Atmos Files (core/js/files): its folders asked for come through its own channel (files:pending).
  // Its picker (the file chooser, files-pick): Files choosing, for whoever asked.
  const files = await import('../core/files-panel.js');
  files.mountFiles(body, { pick: info.id === 'files-pick' });
} else if (info) {
  const [{ mountPanelWindow }, { listInstalledPlugins, listInstalledServices }] = await Promise.all([
    import('../core/extension-frame-host.js'), import('../core/extension-list.js'),
  ]);
  // An app's window (step 6: Atmos Browser's, Matrix Chat's): its engine
  // (boot frame) here too, and its web pages, under the panel's frame, in a
  // section of its own (web-layer.js, as in the desktop window's panel
  // host). The sound it plays stays here: an Audio service of its own (the
  // same one, core/system/audio), not the desktop window's (a Blob can't go
  // between windows).
  let container = body;
  // Its panel is the window's title bar (Atmos Browser's: its tabs in that
  // row, as Chrome's): no title row of Core's, its buttons over the panel's
  // top right, and where the panel says its row is empty, the window drags
  // (a double-click maximises).
  let windowControls = null, onDragRegions = null;
  if (info.titleBar) {
    document.documentElement.dataset.titleBar = '';
    const buttons = document.querySelector('.panel-titlebar-buttons').getBoundingClientRect();
    windowControls = { width: Math.round(buttons.width) || 138, height: Math.round(buttons.height) || 36 };
    const layer = document.createElement('div');
    layer.className = 'panel-drag-regions';
    document.body.append(layer);
    onDragRegions = regions => {
      layer.replaceChildren(...regions.map(({ x, y, width, height }) => {
        const region = document.createElement('div');
        region.className = 'panel-drag-region';
        Object.assign(region.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
        region.addEventListener('dblclick', () => { void api?.control('maximise'); });
        return region;
      }));
    };
  }
  if (info.app) {
    const [{ audioApi }, { provideCapability }] = await Promise.all([
      import('../../system/audio/engine.js'), import('../core/renderer-capabilities.js'),
    ]);
    provideCapability('media.audio', audioApi, { owner: 'audio' });
    container = document.createElement('div');
    container.className = 'panel-section';
    body.append(container);
  }
  // The main process lists this panel's extension alone, and the libraries.
  mountPanelWindow({ plugins: await listInstalledPlugins(), services: await listInstalledServices(), panel: info.id, container, globalKeys: info.bootKeys, boot: info.app === true, windowControls, onDragRegions });
}
window.__atmosPanelReady = true;
