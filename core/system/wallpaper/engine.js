import { createEventScope } from 'atmos-core/core/events.js';
import { deleteAsset, loadAsset, saveAsset } from 'atmos-core/persist.js';
import { wallpaperState, updateWallpaperState } from './persist.js';
import { applyWallpaperPresentation } from './interaction.js';

const events = createEventScope('wallpaper');
const temporary = new Map();
const ASSET_KEY = 'wallpaper:image';
// The image an extension replaced, kept so it can be put back (restorePrevious).
const PREVIOUS_KEY = 'wallpaper:previous';
// Where the image was kept before: as the Background plugin, and before that.
const LEGACY_ASSET_KEYS = ['background:wallpaper', 'background'];

// The image Atmos shows until you choose your own or remove it (Core's
// assets, served with the Atmos page).
const DEFAULT_IMAGE = new URL('assets/atmos-background.jpg', document.baseURI).href;

let imageEl = null;
let overlayEl = null;
let persistentImage = DEFAULT_IMAGE;
let persistentObjectUrl = null;
// A video wallpaper (MP4 or WebM): played from its own place on disk through
// the main process (atmos-wallpaper://current/<n>), never copied here;
// { url, name } while it's the wallpaper. Drawn as a muted, looping <video>
// inside the image's element, so the same parallax, colour and blur apply.
let persistentVideo = null;
let videoEl = null;
// Why nobody can see the wallpaper now (the main process says: a fullscreen
// window, another workspace, a window over all of it, the screen locked), or
// null. A video waits meanwhile.
let hiddenWhy = null;
const VIDEO_NAME = /\.(mp4|webm)$/i;
const isVideoFile = file => file instanceof Blob && (String(file.type).startsWith('video/') || VIDEO_NAME.test(String(file.name || '')));

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value)));

function effective() {
  const value = { ...wallpaperState, image: persistentVideo ? '' : persistentImage, video: persistentVideo ? persistentVideo.name : null };
  for (const override of temporary.values()) Object.assign(value, override);
  return value;
}

function paint() {
  const value = effective();
  applyWallpaperPresentation();
  if (!imageEl || !overlayEl) return;
  imageEl.style.backgroundImage = value.image ? `url("${String(value.image).replaceAll('"', '\\"')}")` : 'none';
  syncVideo(value);
  imageEl.style.backgroundPosition = `${value.positionX}% ${value.positionY}%`;
  // A filter that changes nothing is no filter: no extra pass over a
  // full-screen texture. Nor a layer of its own while nothing moves it
  // (parallax off, the default).
  const plain = value.brightness === 100 && value.contrast === 100 && value.hue === 0 && value.glassSaturation === 100;
  imageEl.style.filter = plain ? 'none' : `brightness(${value.brightness / 100}) contrast(${value.contrast / 100}) hue-rotate(${value.hue}deg) saturate(${value.glassSaturation / 100})`;
  imageEl.style.willChange = value.parallaxStrength > 0 ? 'transform' : 'auto';
  overlayEl.style.background = `radial-gradient(circle, rgba(0,0,0,0) 30%, rgba(0,0,0,${value.vignette / 100}) 100%)`;
  // Avoid a full-window backdrop-filter compositor pass at the default 0px.
  // Saturation is handled by the image filter above.
  overlayEl.style.backdropFilter = value.glassBlur > 0 ? `blur(${value.glassBlur}px)` : 'none';
  overlayEl.style.webkitBackdropFilter = overlayEl.style.backdropFilter;
  events.emit('changed', getState());
}

function replacePersistentObjectUrl(blob) {
  if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
  persistentObjectUrl = URL.createObjectURL(blob);
  persistentImage = persistentObjectUrl;
  persistentVideo = null;
}

/** A video as the wallpaper ({ url, name } from the main process): the image's copy let go. */
function showVideo(video) {
  if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
  persistentObjectUrl = null;
  persistentImage = '';
  persistentVideo = { url: String(video.url), name: String(video.name || 'Video') };
}

/** The <video> as the wallpaper says: made, given its address and place, or taken away. */
function syncVideo(value) {
  if (!imageEl) return;
  // A temporary image (an extension's preview) shows instead, while it's set.
  const url = persistentVideo && !temporaryImage() ? persistentVideo.url : null;
  if (!url) {
    if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); videoEl.remove(); videoEl = null; }
    return;
  }
  if (!videoEl) {
    videoEl = document.createElement('video');
    videoEl.className = 'wallpaper-video';
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
    videoEl.disablePictureInPicture = true;
    videoEl.disableRemotePlayback = true;
    // Its frames drawn for the thumbnail (the main process allows Atmos's page to).
    videoEl.crossOrigin = 'anonymous';
    videoEl.setAttribute('aria-hidden', 'true');
    videoEl.addEventListener('error', () => console.warn('[wallpaper] the video can\'t be played:', videoEl?.error?.message || videoEl?.error?.code));
    imageEl.append(videoEl);
  }
  if (videoEl.getAttribute('src') !== url) videoEl.src = url;
  videoEl.style.objectPosition = `${value.positionX}% ${value.positionY}%`;
  playIfSeen();
}

/** Played while anyone can see it; paused while nobody can (or Atmos's window is hidden). */
function playIfSeen() {
  if (!videoEl) return;
  const seen = !hiddenWhy && document.visibilityState !== 'hidden';
  if (seen && videoEl.paused) videoEl.play().catch(error => { if (error?.name !== 'AbortError') console.warn('[wallpaper] the video didn\'t start:', error.message); });
  else if (!seen && !videoEl.paused) videoEl.pause();
}

/** Whether a video wallpaper is playing now (false with none). */
export function videoPlaying() { return !!videoEl && !videoEl.paused; }
/** The video wallpaper's name, or null. */
export function videoName() { return persistentVideo?.name ?? null; }

export async function initialize() {
  if (wallpaperState.wallpaperRemoved === true) persistentImage = '';
  // A video: from its place, if it's still there and still a video; else the image or default below.
  if (wallpaperState.videoWallpaper === true && wallpaperState.wallpaperRemoved !== true) {
    const video = await Promise.resolve(window.atmosCore?.wallpaper?.currentVideo?.()).catch(() => null);
    if (video?.url) { showVideo(video); paint(); return; }
    console.warn('[wallpaper] the video wallpaper isn\'t there any more (moved, gone, or not a video now): the image before it, or the default');
    updateWallpaperState({ videoWallpaper: false });
  }
  let blob = await loadAsset(ASSET_KEY);
  for (const legacyKey of LEGACY_ASSET_KEYS) {
    if (blob) break;
    const legacy = await loadAsset(legacyKey);
    if (legacy && await saveAsset(ASSET_KEY, legacy)) {
      blob = legacy;
      await deleteAsset(legacyKey);
    }
  }
  // Your own image, else the default, unless the wallpaper was removed.
  if (wallpaperState.wallpaperRemoved === true) persistentImage = '';
  else if (blob) replacePersistentObjectUrl(blob);
  else persistentImage = DEFAULT_IMAGE;
  paint();
}

export function mount(host, context) {
  host.innerHTML = '<div class="wallpaper-image"></div><div class="wallpaper-overlay"></div>';
  imageEl = host.querySelector('.wallpaper-image');
  overlayEl = host.querySelector('.wallpaper-overlay');
  paint();

  // Whether anyone can see it (the main process, in the Atmos session), and Atmos's window hidden or shown.
  const seen = value => { hiddenWhy = value && value.visible === false ? String(value.why || 'hidden') : null; playIfSeen(); };
  void Promise.resolve(window.atmosCore?.wallpaper?.visibility?.()).then(seen, () => {});
  const offVisibility = window.atmosCore?.wallpaper?.onVisibility?.(seen);
  if (offVisibility) context.onCleanup(offVisibility);
  context.listen(document, 'visibilitychange', playIfSeen);

  let frame = null;
  context.onCleanup(() => { if (frame) cancelAnimationFrame(frame); });
  context.listen(document, 'mousemove', event => {
    if (wallpaperState.parallaxStrength <= 0 || frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const divisor = 2000 / wallpaperState.parallaxStrength;
      imageEl.style.transform = `translate3d(${(innerWidth / 2 - event.pageX) / divisor}px, ${(innerHeight / 2 - event.pageY) / divisor}px, 0) scale(1.1)`;
    });
  });
  context.listen(document, 'wheel', event => {
    if (!event.ctrlKey && !event.altKey) return;
    event.preventDefault();
    const step = (event.deltaY > 0 ? 1 : -1) * 2;
    if (event.ctrlKey) setState({ positionY: clamp(Number(wallpaperState.positionY) + step, 0, 100) });
    else setState({ positionX: clamp(Number(wallpaperState.positionX) + step, 0, 100) });
  }, { passive: false });
  context.onCleanup(() => {
    if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); videoEl = null; }
    imageEl = null;
    overlayEl = null;
    if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
    persistentObjectUrl = null;
  });
}

// `mode` and `opacity` are what they always are now, for code that still
// reads them: the see-through window they described is gone (Atmos 0.24).
const SEE_THROUGH_GONE = Object.freeze({ mode: 'wallpaper', opacity: 100 });

export function getState() { return Object.freeze({ ...effective(), ...SEE_THROUGH_GONE }); }
export function getPersistentState() {
  return Object.freeze({ ...wallpaperState, image: persistentVideo ? '' : persistentImage, video: persistentVideo ? persistentVideo.name : null, ...SEE_THROUGH_GONE });
}

let warnedSeeThrough = false;

export function setState(patch) {
  const next = {};
  // Deprecated (SDK 1.7): 'transparent' (See-through) and an opacity are
  // still taken, so nothing that sets them breaks, and change nothing.
  if (patch.mode != null && !['transparent', 'wallpaper'].includes(patch.mode)) throw new TypeError(`background: invalid mode '${patch.mode}'`);
  if ((patch.mode === 'transparent' || patch.opacity != null) && !warnedSeeThrough) {
    warnedSeeThrough = true;
    console.warn('[wallpaper] mode \'transparent\' and opacity are deprecated and do nothing: Atmos has no see-through window');
  }
  if (patch.parallaxStrength != null) next.parallaxStrength = clamp(patch.parallaxStrength, 0, 100);
  if (patch.glassBlur != null) next.glassBlur = clamp(patch.glassBlur, 0, 50);
  if (patch.glassSaturation != null) next.glassSaturation = clamp(patch.glassSaturation, 0, 200);
  if (patch.vignette != null) next.vignette = clamp(patch.vignette, 0, 100);
  if (patch.brightness != null) next.brightness = clamp(patch.brightness, 10, 100);
  if (patch.contrast != null) next.contrast = clamp(patch.contrast, 50, 150);
  if (patch.hue != null) next.hue = clamp(patch.hue, -180, 180);
  if (patch.positionX != null) next.positionX = clamp(patch.positionX, 0, 100);
  if (patch.positionY != null) next.positionY = clamp(patch.positionY, 0, 100);
  updateWallpaperState(next, { soon: true });
  if (next.parallaxStrength === 0 && imageEl) imageEl.style.transform = 'scale(1.1)';
  paint();
}

function checkImage(file) {
  if (!(file instanceof Blob)) throw new TypeError('wallpaper: wallpaper must be an image Blob');
  if (file.type && !file.type.startsWith('image/')) throw new TypeError('wallpaper: wallpaper must be an image');
}

/** The user chose something themselves: what an extension replaced is theirs to lose. */
async function forgetPrevious() {
  if (!wallpaperState.setBy && !wallpaperState.previous) return;
  await deleteAsset(PREVIOUS_KEY);
  updateWallpaperState({ setBy: null, setByName: null, previous: null });
}

/**
 * The user's own image (Settings, a paste, rev/wallpaper). Where it came from
 * is remembered by the main process (wallpaper-source.cjs) for
 * rev/wallpaper next: a chosen file's folder; a pasted image has none.
 * `remembered`: it came from the main process (useFromMain), which
 * remembers where it came from itself.
 */
export async function setWallpaper(file, { remembered = false } = {}) {
  if (isVideoFile(file)) return setVideoWallpaper(file);
  checkImage(file);
  if (!await saveAsset(ASSET_KEY, file)) throw new Error('wallpaper: wallpaper could not be saved');
  await forgetPrevious();
  updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: false });
  replacePersistentObjectUrl(file);
  paint();
  if (!remembered) await Promise.resolve(window.atmosCore?.wallpaper?.remember?.(file)).catch(() => {});
}

/**
 * A video chosen (Settings' Choose…, the menu's Set Wallpaper…): the main
 * process checks it (MP4 or WebM, at most 4 GB, a file of yours) and
 * remembers where it is; it plays from there. What was saved here for an
 * image is let go.
 */
async function setVideoWallpaper(file) {
  const reply = await Promise.resolve(window.atmosCore?.wallpaper?.useVideo?.(file)).catch(error => ({ error: error.message }));
  if (!reply?.url) throw new Error(`wallpaper: ${reply?.error || 'a video can be the wallpaper only in Atmos\'s own window'}`);
  await deleteAsset(ASSET_KEY);
  await forgetPrevious();
  showVideo(reply);
  updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: true });
  paint();
}

/** rev/wallpaper next: the next image or video in the current one's folder. Resolves what to say when there is none, else null. */
export async function nextWallpaper() {
  const reply = await window.atmosCore?.wallpaper?.next?.();
  if (!reply || reply.error) return reply?.error || 'There is no next wallpaper here.';
  if (reply.video && !reply.video.url) return 'That video can\'t be played.';
  await useFromMain(reply);
  return null;
}

/**
 * An image or a video the main process read or remembered (rev/wallpaper
 * next; Set as Wallpaper in Atmos Files and Atmos Browser), as your own: an
 * image as { name, type, bytes }, a video as { name, type, video: { url, name } }.
 */
export async function useFromMain(reply) {
  if (reply?.video) {
    if (!reply.video.url) throw new Error('wallpaper: that video can\'t be played');
    await deleteAsset(ASSET_KEY);
    await forgetPrevious();
    showVideo(reply.video);
    updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: true });
    paint();
    return;
  }
  if (!reply?.bytes) throw new Error('wallpaper: no image');
  await setWallpaper(new File([reply.bytes], String(reply.name || 'wallpaper'), { type: String(reply.type || '') }), { remembered: true });
}

/**
 * An extension's image (atmos.wallpaper.set). What it replaces is kept,
 * once: after several extensions in a row, the one kept is still what the
 * user had. `owner` is "plugin:<id>", `name` what Settings calls it.
 */
export async function setWallpaperFor(owner, name, file) {
  if (typeof owner !== 'string' || !owner) throw new TypeError('wallpaper: an extension wallpaper needs its owner');
  checkImage(file);
  let previous = wallpaperState.previous;
  if (!wallpaperState.setBy || !previous) {
    // A video is kept where it is (the main process still remembers it): only its being the wallpaper is kept here.
    previous = persistentVideo ? 'video' : imageKind();
    if (previous === 'own') {
      const current = await loadAsset(ASSET_KEY);
      if (!current || !await saveAsset(PREVIOUS_KEY, current)) throw new Error('wallpaper: the current wallpaper could not be kept, so it was not replaced');
    } else {
      await deleteAsset(PREVIOUS_KEY);
    }
  }
  if (!await saveAsset(ASSET_KEY, file)) throw new Error('wallpaper: wallpaper could not be saved');
  updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: false, setBy: owner, setByName: String(name || owner), previous });
  replacePersistentObjectUrl(file);
  paint();
}

/**
 * Put back what an extension's wallpaper replaced. `owner` given (a frame
 * asking): only if that extension set the current one. Resolves whether
 * anything was put back.
 */
export async function restorePrevious(owner = null) {
  const { setBy, previous } = wallpaperState;
  if (!setBy || !previous || (owner !== null && owner !== setBy)) return false;
  if (previous === 'own') {
    const blob = await loadAsset(PREVIOUS_KEY);
    if (!blob) throw new Error('wallpaper: the previous wallpaper is no longer there');
    if (!await saveAsset(ASSET_KEY, blob)) throw new Error('wallpaper: wallpaper could not be saved');
    replacePersistentObjectUrl(blob);
    updateWallpaperState({ wallpaperRemoved: false });
  } else if (previous === 'video') {
    const video = await Promise.resolve(window.atmosCore?.wallpaper?.currentVideo?.()).catch(() => null);
    if (!video?.url) throw new Error('wallpaper: the previous video is no longer there');
    await deleteAsset(ASSET_KEY);
    showVideo(video);
    updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: true });
  } else {
    if (!await deleteAsset(ASSET_KEY)) throw new Error('wallpaper: wallpaper could not be restored');
    if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
    persistentObjectUrl = null;
    persistentVideo = null;
    persistentImage = previous === 'default' ? DEFAULT_IMAGE : '';
    updateWallpaperState({ wallpaperRemoved: previous === 'none' });
  }
  await deleteAsset(PREVIOUS_KEY);
  updateWallpaperState({ setBy: null, setByName: null, previous: null });
  paint();
  return true;
}

export async function removeWallpaper() {
  if (!await deleteAsset(ASSET_KEY)) throw new Error('wallpaper: wallpaper could not be removed');
  await forgetPrevious();
  for (const legacyKey of LEGACY_ASSET_KEYS) await deleteAsset(legacyKey);
  if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
  persistentObjectUrl = null;
  persistentImage = '';
  persistentVideo = null;
  updateWallpaperState({ wallpaperRemoved: true, videoWallpaper: false });
  paint();
}

/** Back to Atmos's default image: your own is deleted, and the wallpaper shows again. */
export async function useDefaultWallpaper() {
  if (!await deleteAsset(ASSET_KEY)) throw new Error('wallpaper: wallpaper could not be reset');
  await forgetPrevious();
  for (const legacyKey of LEGACY_ASSET_KEYS) await deleteAsset(legacyKey);
  if (persistentObjectUrl) URL.revokeObjectURL(persistentObjectUrl);
  persistentObjectUrl = null;
  persistentImage = DEFAULT_IMAGE;
  persistentVideo = null;
  updateWallpaperState({ wallpaperRemoved: false, videoWallpaper: false });
  paint();
}

/** Which wallpaper is showing: 'own' (an image or a video of yours, or an extension's), 'default' or 'none'. */
export function imageKind() {
  if (persistentVideo) return 'own';
  if (!persistentImage) return 'none';
  return persistentImage === DEFAULT_IMAGE ? 'default' : 'own';
}

export function setTemporaryEffects(owner, effects = {}) {
  if (!owner) throw new TypeError('wallpaper: temporary effect owner is required');
  temporary.set(owner, { ...(temporary.get(owner) || {}), ...effects });
  paint();
}

export function clearTemporaryEffects(owner) {
  if (temporary.delete(owner)) paint();
}

export function subscribe(listener, options = {}) {
  const off = events.on('changed', listener, options);
  listener(getState());
  return off;
}

// A small copy of the current image, for code that samples its colours
// without being able to load the page's own blob: URL (framed extensions).
const thumbnails = new Map(); // image URL -> Promise<data URL | null>
export function getThumbnail(width = 320) {
  const size = Math.max(16, Math.min(640, Math.round(Number(width) || 320)));
  if (persistentVideo && !temporaryImage()) return videoThumbnail(size);
  const image = effective().image;
  if (!image) return Promise.resolve(null);
  const cacheKey = `${size}|${image}`;
  if (!thumbnails.has(cacheKey)) {
    if (thumbnails.size > 8) thumbnails.clear();
    thumbnails.set(cacheKey, new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = Math.max(1, Math.round(size * img.naturalHeight / Math.max(1, img.naturalWidth)));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = image;
    }));
  }
  return thumbnails.get(cacheKey);
}

/** An image a temporary override shows instead of the wallpaper, or null. */
function temporaryImage() {
  for (const override of temporary.values()) if (override.image) return override.image;
  return null;
}

/** A video wallpaper's thumbnail: its frame now (the first one it has, once loaded), as a JPEG data: URL; cached per video. */
function videoThumbnail(size) {
  const cacheKey = `${size}|${persistentVideo.url}`;
  if (thumbnails.has(cacheKey)) return thumbnails.get(cacheKey);
  if (thumbnails.size > 8) thumbnails.clear();
  const made = new Promise(resolve => {
    const draw = () => {
      try {
        const video = videoEl;
        if (!video || !video.videoWidth) { resolve(null); return; }
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = Math.max(1, Math.round(size * video.videoHeight / Math.max(1, video.videoWidth)));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch (error) {
        console.warn('[wallpaper] no thumbnail from the video:', error.message);
        resolve(null);
      }
    };
    if (videoEl && videoEl.readyState >= 2) { draw(); return; }
    if (!videoEl) { resolve(null); return; }
    const timer = setTimeout(() => { videoEl?.removeEventListener('loadeddata', ready); resolve(null); }, 5000);
    const ready = () => { clearTimeout(timer); draw(); };
    videoEl.addEventListener('loadeddata', ready, { once: true });
  });
  // A failure isn't kept: asked again, it tries again.
  thumbnails.set(cacheKey, made.then(url => { if (!url) thumbnails.delete(cacheKey); return url; }));
  return thumbnails.get(cacheKey);
}

export const wallpaperApi = Object.freeze({
  getState, getPersistentState, setState, setWallpaper, setWallpaperFor, restorePrevious, removeWallpaper, useDefaultWallpaper, imageKind, videoName, videoPlaying,
  setTemporaryEffects, clearTemporaryEffects, subscribe, getThumbnail,
});
