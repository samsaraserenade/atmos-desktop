/**
 * The snap preview (step 8; shell-host.cjs snapPreview): where a window
 * dragged to the screen's edge would go, drawn just under it as the glass
 * of the shell. Its window is the size of the zone (Hyprland blurs a
 * window's whole rectangle); this draws the rounded pane filling it, and
 * plays it in each time it comes on the screen.
 */
const pane = document.createElement('div');
pane.className = 'snap-preview';
document.body.append(pane);

// Seen coming on the screen: the main process says so as it places it.
window.atmosCore?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'snap') return;
  pane.classList.remove('is-showing');
  if (payload?.zone) {
    void pane.offsetWidth; // the animation again from its start
    pane.classList.add('is-showing');
  }
});
