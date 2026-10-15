/**
 * The sidebar's space on the screen, in the Atmos
 * session with the shell's windows: while it's shown, its width on its side
 * is kept clear of maximised and snapped windows, as the taskbar's is along
 * the bottom (main.js shell:sidebar, Hyprland's reserved area). Said again
 * as it's shown, hidden, resized (its edge dragged) or moved to the other
 * side. The window that draws the sidebar says it: this one until step 7,
 * then the sidebar's own shell window, through the same channel.
 */
import { onSidebarDocument } from './sidebar-document.js';

const drawer = document.getElementById('settings-drawer');
const say = window.atmosCore?.shellSidebar;
let last = '';

function report() {
  if (!drawer || !say) return;
  const shown = drawer.classList.contains('open');
  const side = document.documentElement.dataset.sidebarPosition === 'left' ? 'left' : 'right';
  // Its own width (in its own window, step 7a, that window is made this size: never the window's, measured back).
  const width = shown ? Math.round(drawer.offsetWidth) : 0;
  const state = { shown, side, width };
  const text = JSON.stringify(state);
  if (text === last) return;
  last = text;
  void say(state).catch(() => { last = ''; });
}

if (drawer && say && document.documentElement.dataset.shell !== undefined) {
  new MutationObserver(report).observe(drawer, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(report).observe(document.documentElement, { attributes: true, attributeFilter: ['data-sidebar-position'] });
  // Its size watched from the window it's in (a page's observer sees only its own document's elements).
  let watching = null;
  onSidebarDocument(doc => {
    watching?.disconnect();
    const view = doc.defaultView || window;
    watching = new view.ResizeObserver(report);
    watching.observe(drawer);
    report();
  });
  window.addEventListener('resize', report);
}
