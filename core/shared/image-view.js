/** Atmos's viewer for a picture (a screenshot): fitted, over all of the page; Esc or a click closes it. */
let viewer = null; // { element, url, onClose }

export const imageViewOpen = () => !!viewer;
export function closeImageView() {
  if (!viewer) return;
  const { element, url, onClose } = viewer;
  viewer = null;
  element.remove();
  URL.revokeObjectURL(url);
  onClose?.();
}

/** `bytes` (a PNG's) shown, called `name`. Resolves once it's there to draw. */
export async function showImageView(bytes, name, onClose = null) {
  closeImageView();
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
  element.addEventListener('click', closeImageView);
  document.body.append(element);
  viewer = { element, url, onClose };
  await image.decode().catch(() => {});
}
