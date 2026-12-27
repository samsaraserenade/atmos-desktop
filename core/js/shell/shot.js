/**
 * The picture just taken, in the snip's window between snips (shell-host.cjs
 * showShot): a small card above your windows, at the bottom right (toast.js:
 * its look, the swipe, how long it stays). Clicked, the window covers the
 * screen with the picture (image-view.js) until Esc or a click.
 */
import { showToast } from '../core/toast.js';
import { closeImageView, showImageView } from '../core/image-view.js';
import { endNotification } from './notification.js';

const api = window.atmosCore?.snipOverlay;
const root = document.documentElement;
let shown = null;   // the shot's id, from its card to its viewer's end
let dismiss = null;

/** Nothing of it left here: the snip's page again. */
export function endShot() {
  shown = null;
  dismiss?.();
  dismiss = null;
  endNotification();
  closeImageView();
  for (const element of document.querySelectorAll('.atmos-toast')) element.remove();
  delete root.dataset.shot;
}
const over = id => { if (shown === id) { endShot(); void api.shot(id, 'gone'); } };
const painted = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

async function view({ id, name }) {
  dismiss = null;
  void api.shot(id, 'gone'); // off the screen, and the screen's size again, before it's shown there
  document.querySelector('.atmos-toast')?.remove();
  const bytes = await api.image(id);
  if (shown !== id) return;
  if (!bytes) { endShot(); return; }
  await showImageView(bytes, name, () => over(id));
  await painted();
  if (shown === id) void api.shot(id, 'view');
}

api?.onShot(async shot => {
  endShot();
  if (!shot) return;
  const { id } = shot;
  shown = id;
  root.dataset.shot = '';
  let viewing = false;
  dismiss = showToast({ title: 'Saved', image: shot.thumb, open: () => { viewing = true; void view(shot); }, gone: () => { if (!viewing) over(id); } });
  const card = document.querySelector('.atmos-toast');
  await card.querySelector('img').decode().catch(() => {});
  if (shown === id) void api.shot(id, 'card', card.offsetWidth, card.offsetHeight);
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeImageView(); });
