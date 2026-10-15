/**
 * The snipping tool's page side (the capture is snip.cjs, in the main
 * process): a toast with the screenshot's thumbnail once it's saved and
 * copied, and Open showing it in Atmos's own viewer (Esc or a click
 * closes it). rev/screenshot asks for one (runScreenshot).
 */
import { showToast } from './toast.js';
import { onEscape } from './shortcuts.js';

const api = window.atmosCore?.snip || null;
let viewer = null; // { element, url }

function closeViewer() {
  if (!viewer) return;
  viewer.element.remove();
  URL.revokeObjectURL(viewer.url);
  viewer = null;
}

async function openViewer({ id, name }) {
  const bytes = await api.image(id);
  if (!bytes) { showToast({ title: 'That screenshot isn’t there any more', error: true }); return; }
  closeViewer();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  const element = document.createElement('div');
  element.className = 'atmos-image-view';
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', name);
  const image = document.createElement('img');
  image.src = url;
  image.alt = name;
  const caption = document.createElement('div');
  caption.className = 'atmos-image-view-name';
  caption.textContent = `${name} · Esc to close`;
  element.append(image, caption);
  element.addEventListener('click', closeViewer);
  document.body.append(element);
  viewer = { element, url };
}

/** rev/screenshot: 'region' (the default), 'window' or 'screen'. */
export function runScreenshot(mode = 'region') {
  return api?.run(mode);
}

export const screenshotAvailable = () => !!api;

if (api) {
  onEscape({ priority: 90, isOpen: () => !!viewer, close: closeViewer });
  api.onDone(shot => showToast({
    title: 'Screenshot copied and saved',
    detail: `Pictures/Screenshots/${shot.name}`,
    image: shot.thumb,
    actions: [{ label: 'Open', run: () => { void openViewer(shot); } }],
  }));
  api.onError(message => showToast({ title: 'No screenshot', detail: message, error: true }));
}
