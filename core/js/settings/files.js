/**
 * Settings → Files: what other apps open and pick with it.
 */
import { toggleHtml } from './controls.js';

/** What other apps open and pick with Atmos Files, into `list` (the page): no Files, no rows. */
export function drawFiles(list) {
  if (!window.atmosCore?.files) return;
  list.insertAdjacentHTML('beforeend', `<section class="sa-section">
    <div class="sa-heading">Atmos Files</div>
    <div class="sa-card sm-files-card">
      <div class="sa-row disabled" data-key="atmos-files-handler">
        <span class="sa-label">Open folders from other apps<small class="sm-card-detail"></small></span>
        <span class="sa-control">${toggleHtml(false, 'Open folders from other apps in Atmos Files')}</span>
      </div>
      <div class="sa-row disabled" data-key="atmos-files-chooser">
        <span class="sa-label">Pick and save files with Atmos Files<small class="sm-card-detail"></small></span>
        <span class="sa-control">${toggleHtml(false, 'Pick and save files with Atmos Files')}</span>
      </div>
    </div></section>`);
  const handlerCard = list.querySelector('[data-key="atmos-files-handler"]');
  const handlerBox = handlerCard.querySelector('input[type="checkbox"]');
  const handlerDetail = handlerCard.querySelector('.sm-card-detail');
  const handlerText = handlerDetail.textContent;
  // What xdg-mime says now; why it can't be on (atmos-control not installed).
  const showHandler = state => {
    handlerBox.checked = !!state?.on;
    handlerBox.disabled = state?.available === false;
    handlerCard.classList.toggle('disabled', !state?.on);
    handlerDetail.textContent = state?.error ? `That didn\u2019t work: ${state.message || state.error}`
      : state?.available === false ? 'Needs atmos-control (linux/install.sh)' : handlerText;
  };
  const readHandler = () => window.atmosCore.files.handler?.().then(showHandler, () => showHandler(null));
  void readHandler();
  // The file chooser (files-chooser.cjs): your portals.conf naming Atmos's backend; why it can't be on.
  const chooserCard = list.querySelector('[data-key="atmos-files-chooser"]');
  const chooserBox = chooserCard.querySelector('input[type="checkbox"]');
  const chooserDetail = chooserCard.querySelector('.sm-card-detail');
  const chooserText = chooserDetail.textContent;
  const showChooser = state => {
    chooserBox.checked = !!state?.on;
    chooserBox.disabled = !state || (!state.on && (!state.installed || state.foreign || !state.desktop));
    chooserCard.classList.toggle('disabled', !state?.on);
    chooserDetail.textContent = state?.error ? `That didn\u2019t work: ${state.message || state.error}`
      : !state ? chooserText
      : !state.installed ? 'Needs Atmos\u2019s portal backend (linux/install.sh)'
      : state.foreign ? 'Your own portals config is in use'
      : state.on && state.restarted === false ? 'Log out and back in for open apps to use it'
      : chooserText;
  };
  const readChooser = () => window.atmosCore.files.chooser?.().then(showChooser, () => showChooser(null));
  void readChooser();
  chooserBox.addEventListener('change', async event => {
    chooserBox.disabled = true;
    showChooser(await window.atmosCore.files.setChooser(event.target.checked).catch(() => null));
  });
  handlerBox.addEventListener('change', async event => {
    handlerBox.disabled = true;
    showHandler(await window.atmosCore.files.setHandler(event.target.checked).catch(() => null));
  });
}
