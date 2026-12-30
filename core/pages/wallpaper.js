/**
 * The wallpaper on a screen that isn't the main one (shell-host.cjs), under
 * everything: drawn as the desktop window draws its own (core/system/wallpaper
 * engine.js screenLook), from the image it saved or the same video.
 */
import { loadAsset } from '../shared/persist.js';

document.body.innerHTML = '<div class="wallpaper-image"></div><div class="wallpaper-overlay"></div>';
const picture = document.querySelector('.wallpaper-image');
const overlay = document.querySelector('.wallpaper-overlay');
let image = null, url = null, video = null;

/** The saved image, on the screen once it can be drawn: the one before stays until then. */
async function draw(next) {
  image = next;
  const blob = next && await loadAsset('wallpaper:image');
  const made = blob ? URL.createObjectURL(blob) : null;
  if (made) { const ready = new Image(); ready.src = made; await ready.decode().catch(() => {}); }
  if (image !== next) { if (made) URL.revokeObjectURL(made); return; }
  picture.style.backgroundImage = made ? `url("${made}")` : 'none';
  if (url) URL.revokeObjectURL(url);
  url = made;
}

function apply(look) {
  if (!look) return;
  picture.style.filter = look.filter;
  picture.style.backgroundPosition = look.position;
  overlay.style.backdropFilter = look.blur;
  if (look.image !== image) void draw(look.image);
  if (!look.video) { video?.remove(); video = null; return; }
  if (!video) {
    video = Object.assign(document.createElement('video'), { className: 'wallpaper-video', muted: true, loop: true, playsInline: true, disablePictureInPicture: true });
    picture.append(video);
  }
  if (video.getAttribute('src') !== look.video) video.src = look.video;
  video.style.objectPosition = look.position;
  if (look.paused) video.pause(); else void video.play().catch(() => {});
}

const link = window.atmosCore?.shellLink;
let told = false;
link?.onMessage((topic, payload) => { if (topic === 'wallpaper-look') { told = true; apply(payload); } });
void link?.state().then(state => { if (!told) apply(state?.['wallpaper-look']); }, () => {});
