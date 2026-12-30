/**
 * The snipping tool's page side (the capture is snip.cjs, in the main
 * process): a toast with the screenshot's thumbnail once it's saved and
 * copied; clicked, it shows in Atmos's own viewer (Esc or a click
 * closes it). With the shell's windows it's above every window instead
 * (pages/shot.js), and only what went wrong is said here. rev/screenshot asks for one (runScreenshot).
 */
import { showToast } from '../shared/toast.js';
import { onEscape } from '../keys/shortcuts.js';
import { closeImageView, imageViewOpen, showImageView } from '../shared/image-view.js';

const api = window.atmosCore?.snip || null;
async function openViewer({ id, name }) {
  const bytes = await api.image(id);
  if (!bytes) { showToast({ title: 'That screenshot isn’t there any more', error: true }); return; }
  await showImageView(bytes, name);
}

/** rev/screenshot: 'region' (the default), 'window' or 'screen'. */
export function runScreenshot(mode = 'region') {
  return api?.run(mode);
}

export const screenshotAvailable = () => !!api;

if (api) {
  onEscape({ priority: 90, isOpen: imageViewOpen, close: closeImageView });
  api.onDone(shot => showToast({
    title: 'Saved',
    image: shot.thumb,
    open: () => { void openViewer(shot); },
  }));
  api.onError(message => showToast({ title: 'No screenshot', detail: message, error: true }));
}
