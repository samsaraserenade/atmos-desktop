// Wallpaper's section of Settings → Appearance. Uses the Appearance page's
// shared row classes (.sa-row, .sa-slider…, styled in Core's index.html).
// Each adjustment's row is an input of the wallpaper (bindings.js,
// data-input): while a wire is in it (an extension's output), Settings says
// what from and the slider shows the wire's value (adjustments.js).
import { onValuesChange, valueOf } from 'atmos-core/core/bindings.js';
import { wallpaperState } from './persist.js';
import { ADJUSTMENTS } from './adjustments.js';
import { imageKind, removeWallpaper, restorePrevious, setState, setWallpaper, subscribe, videoName } from './engine.js';

const row = (label, control, hint = '', input = null) =>
  `<div class="sa-row"${input ? ` data-input="wallpaper#${input}" data-port` : ''}><span class="sa-label">${label}${hint ? `<small>${hint}</small>` : ''}</span><span class="sa-control">${control}</span></div>`;
/** An adjustment as it is: its input's (a wire's, else yours). */
const shownValue = ({ key, input }) => valueOf('wallpaper', input) ?? wallpaperState[key];

export function mountControls(body, context) {
  body.innerHTML = `
    ${row('Image', `
      <button type="button" class="sa-btn wallpaper-restore" hidden>Restore previous</button>
      <button type="button" class="sa-btn wallpaper-choose">Choose…</button>
      <button type="button" class="sa-btn wallpaper-remove">Remove</button>`, '<span class="wallpaper-image-status"></span>')}
    <details class="sa-details">
      <summary>Adjustments</summary>
      ${ADJUSTMENTS.map(({ key, input, label, min, max }) => row(label, `
        <span class="sa-slider">
          <input type="range" class="crange" data-wallpaper-key="${key}" min="${min}" max="${max}" step="1" aria-label="Wallpaper ${label.toLowerCase()}">
          <output></output>
        </span>`, '', input)).join('')}
    </details>
    <input class="wallpaper-file" type="file" accept="image/*,video/mp4,video/webm,.mp4,.webm" hidden>`;

  const input = body.querySelector('.wallpaper-file');
  const removeButton = body.querySelector('.wallpaper-remove');
  const restoreButton = body.querySelector('.wallpaper-restore');
  const imageStatus = body.querySelector('.wallpaper-image-status');
  // What the wallpaper is now: the Image row's tooltip, as Settings' hints are (12 Oct); said under its
  // label only when something went wrong.
  const imageRow = imageStatus.closest('.sa-row');
  const say = (text, error = false) => {
    imageStatus.textContent = text;
    imageStatus.classList.toggle('is-error', error);
    imageRow.title = error ? '' : text;
  };

  // Image
  const renderImage = () => {
    const kind = imageKind();
    // An extension's image: say whose, and offer what it replaced.
    const setBy = wallpaperState.setBy ? wallpaperState.setByName || wallpaperState.setBy : null;
    const video = videoName();
    say(setBy ? `Set by ${setBy}`
      : video ? `Your own video: ${video}` : kind === 'own' ? 'Your own image' : 'None');
    restoreButton.hidden = !(setBy && wallpaperState.previous);
    restoreButton.title = wallpaperState.previous === 'video' ? 'Your own video'
      : wallpaperState.previous === 'own' ? 'Your own image' : 'No wallpaper';
    removeButton.hidden = kind === 'none';
  };
  context.listen(restoreButton, 'click', async () => {
    restoreButton.disabled = true;
    try { await restorePrevious(); }
    catch (error) { console.error('[wallpaper] restore failed:', error); say(error.message.replace(/^wallpaper: /, ''), true); }
    finally { restoreButton.disabled = false; }
  });
  context.listen(body.querySelector('.wallpaper-choose'), 'click', () => input.click());
  context.listen(removeButton, 'click', async () => {
    removeButton.disabled = true;
    try { await removeWallpaper(); }
    catch (error) { console.error('[wallpaper] remove failed:', error); }
    finally { removeButton.disabled = false; }
  });
  context.listen(input, 'change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try { await setWallpaper(file); }
    catch (error) { console.warn('[wallpaper] not set:', error.message); say(error.message.replace(/^wallpaper: /, ''), true); }
  });

  // Adjustments
  const sliders = [...body.querySelectorAll('[data-wallpaper-key]')];
  const adjustmentOf = slider => ADJUSTMENTS.find(({ key }) => key === slider.dataset.wallpaperKey);
  const renderSliders = () => {
    for (const slider of sliders) {
      if (slider === slider.ownerDocument.activeElement) continue;
      const adjustment = adjustmentOf(slider);
      const value = shownValue(adjustment);
      slider.value = String(value);
      slider.nextElementSibling.textContent = `${value}${adjustment.shown}`;
    }
  };
  for (const slider of sliders) {
    const { key, shown } = adjustmentOf(slider);
    context.listen(slider, 'input', () => {
      const value = Number(slider.value);
      slider.nextElementSibling.textContent = `${value}${shown}`;
      setState({ [key]: value });
    });
  }

  subscribe(() => { renderImage(); renderSliders(); }, { signal: context.signal });
  // A wire into an adjustment, or taken out: the slider shows what it is now.
  context.onCleanup(onValuesChange(renderSliders));
}
