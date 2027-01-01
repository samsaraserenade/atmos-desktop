/**
 * Atmos Files' viewer: an image or a video opened from Files, full screen.
 *
 *   the set     the other images and videos of the folder, in its order now
 *               (the view's sort, hidden files and filter as shown)
 *   moving      ← → (↑ ↓, Page Up/Down, Home/End) and the wheel step through
 *               them; Ctrl+wheel (or a pinch) zooms towards the pointer
 *   leaving     Esc, or the close button: it and the arrows fade in as the
 *               pointer moves and out after IDLE_MS still (the pointer too);
 *               Files gets the keyboard back, with what was selected
 *
 * What it shows comes by token (files:media; atmos-files://media/…), made
 * by the main process only for Files' window, for a file whose content is
 * an image or a video; kept alive while shown, all let go on closing. A
 * token that may have gone meanwhile (media-cache.js: not renewed lately,
 * pushed out by newer ones, or its address failed to load) is asked for
 * again, never shown broken.
 *
 * Space in Files opens it as a quick look (`quick`): in the window, not full
 * screen; Space or Esc closes it, Enter goes on to the full viewer.
 */
import { UI } from './icons.js';
import { displayOf, countLabel } from './model.js';
import { createMediaCache } from './media-cache.js';
import { sayPlaying } from './now-playing.js';

const IDLE_MS = 1800;
const KEEP_MS = 60 * 1000;
const WHEEL_COOLDOWN_MS = 180; // between wheel steps: one scroll is many small events
const ZOOM_MAX = 8;
const ZOOM_EASE_MS = 45; // how quickly a zoom catches up with the wheel
const FILLS_FROM = 500; // a picture this many pixels on its longer side fills the screen; under it (an icon, pixel art) it stays its own size

/**
 * Opens the viewer over the whole window: `items` [{ key, path, name }],
 * starting at `start`, whose media (files:media's answer) is `first`.
 * `onClose(item)` once it's closed. Returns { close }.
 */
export function openViewer({ api, items, start, first, quick = false, onClose = () => {} }) {
  const doc = document;
  const overlay = doc.createElement('div');
  overlay.className = `files-viewer awake${quick ? ' files-viewer-quick' : ''}`;
  overlay.tabIndex = -1;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Viewer');
  overlay.innerHTML = `
    <div class="files-viewer-stage"></div>
    <div class="files-viewer-bar">
      <span class="files-viewer-name"></span>
      <span class="files-viewer-count"></span>
      <button type="button" class="files-viewer-close" aria-label="Close (Esc)" title="Close (Esc)">${UI.close}</button>
    </div>
    <button type="button" class="files-viewer-step files-viewer-prev" aria-label="Previous" title="Previous (←)">${UI.back}</button>
    <button type="button" class="files-viewer-step files-viewer-next" aria-label="Next" title="Next (→)">${UI.forward}</button>
    <div class="files-viewer-error" hidden></div>`;
  doc.body.append(overlay);
  const stage = overlay.querySelector('.files-viewer-stage');
  const errorEl = overlay.querySelector('.files-viewer-error');

  const media = createMediaCache(); // key -> { url, kind, token } | { error }, while its token is good
  let index = start;
  let closed = false;
  let idle = 0;
  let view = { zoom: 1, x: 0, y: 0 }; // as drawn: the picture's scale, and how far it's moved
  let aim = null;        // while zooming: { zoom, x, y }, the scale it's going to and the pointer it goes towards
  let ctrl = false;      // the key itself held: a touchpad's pinch comes as Ctrl+wheel without it, in far smaller steps
  let stepped = 0;       // the wheel's last step

  const fetchMedia = i => {
    const item = items[i];
    if (!item) return Promise.resolve(null);
    return media.get(item.key, () => api.media(item.path));
  };
  if (first?.url) void media.put(items[start].key, first);

  const showing = () => stage.querySelector('img, video');

  // Built as elements, not markup: nothing in an address or a name can become HTML. A video plays with its sound.
  function draw(item, { url, kind }) {
    const element = doc.createElement(kind === 'video' ? 'video' : 'img');
    if (kind === 'video') Object.assign(element, { controls: true, autoplay: true, playsInline: true, preload: 'metadata' });
    else element.alt = displayOf(item.name);
    element.src = url;
    view = { zoom: 1, x: 0, y: 0 };
    aim = null;
    stage.replaceChildren(element);
  }

  // One way: a picture larger than the screen covers it, a smaller one stands in the middle. `start` and `size`: the
  // element's in the stage; `shown`: the picture's own in it (it may leave bars at its sides).
  const keepIn = (at, room, start, size, shown) => {
    const bar = (size - shown) / 2, long = shown * view.zoom;
    if (long <= room) return room / 2 - start - (size / 2) * view.zoom;
    const most = -start - bar * view.zoom;
    return Math.min(most, Math.max(most + room - long, at));
  };
  function place() {
    const element = showing(), wide = element?.naturalWidth || element?.videoWidth, high = element?.naturalHeight || element?.videoHeight;
    if (!wide || !high) return;
    if (view.zoom === 1) { element.style.transform = ''; return; }
    const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = element;
    const fit = Math.min(width / wide, height / high);
    view.x = keepIn(view.x, stage.clientWidth, left, width, wide * fit);
    view.y = keepIn(view.y, stage.clientHeight, top, height, high * fit);
    element.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  }
  new ResizeObserver(place).observe(stage);

  // Zooming follows the wheel a frame at a time, however many notches come: each frame part of the way left. The
  // picture is only moved about on the GPU meanwhile (.zooming), and drawn sharp once, when it stops.
  function zoomTo(factor, event) {
    const element = showing(), box = stage.getBoundingClientRect();
    if (!element) return;
    const going = !!aim;
    aim = { zoom: Math.min(ZOOM_MAX, Math.max(1, (aim?.zoom ?? view.zoom) * factor)), x: event.clientX - box.left - element.offsetLeft, y: event.clientY - box.top - element.offsetTop };
    if (going) return;
    element.classList.add('zooming');
    let last = performance.now();
    const frame = now => {
      if (closed || !aim || showing() !== element) return;
      const left = Math.log(aim.zoom / view.zoom), there = Math.abs(left) < 0.002;
      const zoom = there ? aim.zoom : view.zoom * Math.exp(left * (1 - Math.exp(-Math.max(1, now - last) / ZOOM_EASE_MS)));
      last = now;
      // The point under the pointer stays under it.
      view = { zoom, x: aim.x - (aim.x - view.x) * (zoom / view.zoom), y: aim.y - (aim.y - view.y) * (zoom / view.zoom) };
      place();
      if (there) { aim = null; element.classList.remove('zooming'); } else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // The wheel steps, stopping at the ends; with Ctrl it zooms.
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    if (event.ctrlKey) {
      zoomTo(Math.exp(Math.min(0.3, Math.max(-0.3, -event.deltaY * (ctrl ? 0.0015 : 0.01)))), event);
      return;
    }
    const next = index + Math.sign(event.deltaY);
    if (!event.deltaY || !items[next] || event.timeStamp - stepped < WHEEL_COOLDOWN_MS) return;
    stepped = event.timeStamp;
    void show(next);
  }, { passive: false });

  // What's shown: its name and place in the set, the neighbours made ready.
  function shown() {
    const item = items[index];
    overlay.querySelector('.files-viewer-name').textContent = displayOf(item.name);
    overlay.querySelector('.files-viewer-count').textContent = items.length > 1 ? `${index + 1} of ${countLabel(items.length)}` : '';
    overlay.querySelector('.files-viewer-prev').disabled = index === 0;
    overlay.querySelector('.files-viewer-next').disabled = index === items.length - 1;
    sayPlaying('video', showing()?.tagName === 'VIDEO' ? item.name : null);
    void fetchMedia(index - 1);
    void fetchMedia(index + 1);
  }

  async function show(i) {
    if (i < 0 || i >= items.length) return;
    index = i;
    const answer = await fetchMedia(i);
    if (closed || index !== i) return;
    errorEl.hidden = !answer?.error;
    if (answer?.error) {
      stage.replaceChildren();
      errorEl.textContent = answer.error === 'ENOTMEDIA' ? `“${displayOf(items[i].name)}” isn’t an image or a video that can be shown here` : `“${displayOf(items[i].name)}” can’t be shown`;
      shown();
      return;
    }
    if (!answer?.url) return;
    media.renewed([items[i].key]); // read there as it's shown
    if (showing()?.getAttribute('src') !== answer.url) draw(items[i], answer); // shown already: a film goes on where it is
    shown();
  }

  // An address that doesn't load (its token gone there: the computer slept, it was pushed out): asked for
  // again, once until one loads; only the one shown, and only the address held for it now.
  const retried = new Set();
  stage.addEventListener('error', event => {
    const element = event.target;
    if (closed || !(element instanceof HTMLImageElement || element instanceof HTMLVideoElement)) return;
    const i = index, item = items[i];
    if (!item || element.getAttribute('src') !== media.url(item.key)) return;
    if (retried.has(item.key)) {
      errorEl.hidden = false;
      errorEl.textContent = `\u201c${displayOf(item.name)}\u201d can\u2019t be shown`;
      return;
    }
    retried.add(item.key);
    media.drop(item.key);
    void show(i);
  }, true);
  const loaded = event => {
    const item = items[index], element = event.target;
    // Shown only now its size is known: it doesn't jump from its own size to the screen's.
    if (element.tagName === 'IMG') element.classList.add('ready', Math.max(element.naturalWidth, element.naturalHeight) >= FILLS_FROM ? 'fills' : 'own-size');
    if (item && element.getAttribute('src') === media.url(item.key)) retried.delete(item.key);
  };
  stage.addEventListener('load', loaded, true);
  stage.addEventListener('loadeddata', loaded, true);

  // The controls fade in as the pointer moves, out after IDLE_MS still (not while over one).
  const wake = () => {
    overlay.classList.add('awake');
    clearTimeout(idle);
    idle = setTimeout(() => { if (!overlay.querySelector('.files-viewer-bar:hover, .files-viewer-step:hover')) overlay.classList.remove('awake'); }, IDLE_MS);
  };
  overlay.addEventListener('pointermove', wake);
  wake();

  overlay.querySelector('.files-viewer-close').addEventListener('click', () => close());
  overlay.querySelector('.files-viewer-prev').addEventListener('click', () => void show(index - 1));
  overlay.querySelector('.files-viewer-next').addEventListener('click', () => void show(index + 1));
  // Every key is the viewer's while it's open (Files under it gets none).
  overlay.addEventListener('keydown', event => {
    event.stopPropagation();
    const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[event.key];
    if (event.key === 'Control') ctrl = true;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (step) { event.preventDefault(); wake(); void show(index + step); return; }
    if (event.key === 'Home') { event.preventDefault(); void show(0); return; }
    if (event.key === 'End') { event.preventDefault(); void show(items.length - 1); return; }
    // Space closes a quick look (Space opened it); Enter goes on to the full viewer, full screen.
    if (quick && event.key === ' ') { event.preventDefault(); close(); return; }
    if (quick && event.key === 'Enter') { event.preventDefault(); quick = false; wentFull = true; overlay.classList.remove('files-viewer-quick'); api.fullscreen(true).catch(() => {}); return; }
    if (event.key === ' ') {
      event.preventDefault();
      const element = showing();
      if (element?.tagName === 'VIDEO') { if (element.paused) void element.play().catch(() => {}); else element.pause(); }
      else void show(index + 1);
    }
  });

  overlay.addEventListener('keyup', event => { if (event.key === 'Control') ctrl = false; });

  // What's shown (and its neighbours) kept alive, however long a film plays or waits; those it says it
  // didn't renew are gone there, so asked for again when next shown.
  const keep = setInterval(() => {
    const tokens = [index - 1, index, index + 1].map(i => items[i] && media.token(items[i].key)).filter(Boolean);
    if (closed || !tokens.length) return;
    api.mediaKeep(tokens).then(kept => { if (!closed && Array.isArray(kept)) media.kept(tokens, kept); }, () => {});
  }, KEEP_MS);

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(keep);
    clearTimeout(idle);
    for (const element of stage.querySelectorAll('video')) { element.pause(); element.removeAttribute('src'); element.load(); }
    sayPlaying('video', null);
    overlay.remove();
    api.mediaRelease().catch(() => {});
    if (wentFull) api.fullscreen(false).catch(() => {});
    onClose(items[index]);
  }

  // A quick look stays in the window; Open (and Enter in a quick look) fills the screen.
  let wentFull = !quick;
  if (wentFull) api.fullscreen(true).catch(() => {});
  overlay.focus();
  void show(start);
  return { close, get index() { return index; } };
}
