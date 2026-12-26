/**
 * Atmos's own block at the foot of Settings' page list: its version, updates, the sandbox and the keyring.
 */
import { manager, view } from './state.js';
import { onManagerAction, managerRequest, managerButton, managerErrorHtml } from './manager.js';
import { escapeHtml } from '../core/escape-html.js';
import { toggleHtml, formatWhen, markHtml, RELOAD_ICON, formatSize } from './controls.js';

// Atmos's version and updates, at the foot of the page list on every page (29 Oct; until then a fold under the
// wordmark): one line (2 Nov), the version, an icon that checks and a switch that updates automatically, each said by
// its tooltip; under it a newer version and what to do about it, no sandbox or no keyring if there's none. Drawn again as the version arrives and as the extension
// manager says what changed (_setManager, managerRequest); what had the keyboard keeps it.

/** What shouldn't wait: 'sandbox', 'update', 'keyring', 'check' (couldn't), or null (the version in the accent). */
function _atmosAttention() {
  const summary = manager.latest?.summary;
  if (!summary) return null;
  if (summary.sandboxOff) return 'sandbox';
  if (summary.atmosUpdate) return 'update';
  if (summary.keyringMissing) return 'keyring';
  if (manager.latest.status?.checkedAt && summary.reached === false && !manager.busy.has('check')) return 'check';
  return null;
}

export function renderAtmos() {
  if (!view.atmosEl) return;
  const body = view.atmosEl.querySelector('#sm-atmos-body');
  // What had the keyboard here (the check, the switch) keeps it.
  const doc = view.atmosEl.ownerDocument;
  const focusables = () => [...body.querySelectorAll('input, button')];
  const focused = body.contains(doc.activeElement) ? focusables().indexOf(doc.activeElement) : -1;
  body.innerHTML = `
    <div class="sm-atmos-updates">${_sandboxHtml()}${_atmosUpdateHtml()}${_keyringHtml()}</div>`;
  if (focused >= 0) focusables()[focused]?.focus({ preventScroll: true });
  const attention = _atmosAttention();
  if (attention) view.atmosEl.dataset.attention = attention;
  else delete view.atmosEl.dataset.attention;
  view.atmosEl.querySelector('.sm-atmos-number').textContent = view.appVersion || '\u2014';
}

/** What's in it: listened for once, on the element it's drawn in. */
export function wireAtmosActions() {
  view.atmosEl.addEventListener('click', event => {
    const button = event.target.closest?.('[data-manager-action]');
    if (button && view.atmosEl.contains(button)) onManagerAction(event, button);
  });
  view.atmosEl.addEventListener('change', event => {
    if (!event.target.matches?.('.sm-manager-row[data-key="atmos-auto"] input[type="checkbox"]')) return;
    const on = event.target.checked;
    managerRequest('atmos-auto', api => api.setAtmosAutoUpdate(on));
  });
}

/**
 * Chromium's sandbox off (main.js, chromium-sandbox.cjs): Atmos Browser
 * opens no web pages, so say so, and why, first under the version.
 */
function _sandboxHtml() {
  const off = manager.latest?.summary?.sandboxOff;
  if (!off) return '';
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="sandbox">
      <div class="sm-atmos-update-name">No sandbox: web pages are off</div>
      <div class="sm-atmos-update-detail">${escapeHtml(off.title)}. ${escapeHtml(off.detail)}</div>
    </div>`;
}

/**
 * Linux without a keyring Chromium can use (main.js _keyringMissing):
 * cookies and what extensions seal are kept under a fixed key, so say so,
 * once, under the version.
 */
function _keyringHtml() {
  const missing = manager.latest?.summary?.keyringMissing;
  if (!missing) return '';
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="keyring">
      <div class="sm-atmos-update-name">No keyring</div>
      <div class="sm-atmos-update-detail">Cookies and saved sign-ins aren’t properly encrypted. The Atmos session unlocks a keyring at login.</div>
    </div>`;
}

/**
 * Atmos, under the version (foot of the page list): whether it's up to date, or the
 * newer version and what to do about it, and "Update automatically". A
 * newer version comes from a source's signed index; the AppImage downloads
 * it, checks it and puts it in its own place (atmos-update.cjs; its offer
 * outlasts a check that couldn't reach the source), any other copy offers
 * the download page (the main process opens it).
 */
function _atmosUpdateHtml() {
  if (!window.atmosCore?.extensionManager || !manager.latest) return '';
  const { status, summary } = manager.latest;
  const atmos = summary.atmos || {};
  const offer = summary.atmosUpdate;
  const current = escapeHtml(atmos.current || offer?.current || '');
  const mine = !!atmos.version && atmos.version === offer?.version;
  const page = offer?.download ? managerButton('atmos-page', 'Download page', { key: 'atmos-page', busyLabel: 'Opening…' }) : '';
  let name;
  let detail;
  let actions = '';
  const auto = atmos.canInstall ? `
    <div class="sm-atmos-auto sm-manager-row" data-key="atmos-auto" title="Update automatically">
      ${toggleHtml(atmos.auto !== false, 'Update Atmos automatically')}
    </div>` : '';
  if (!offer) {
    const updated = atmos.justInstalled ? `Updated from ${atmos.justInstalled.from || 'an older version'} · ` : '';
    const firstError = (status.sources || []).find(source => source.error)?.error;
    const checking = manager.busy.has('check');
    let state;
    if (checking) state = 'Checking…';
    else if (!status.checkedAt) state = 'Not checked yet';
    else if (summary.reached === false) state = `Couldn't check${firstError ? `: ${firstError}` : ''}`;
    else state = `Up to date · ${formatWhen(status.checkedAt)}`;
    const title = `${updated}${state}${checking ? '' : '. Click to check.'}`;
    return `
      <div class="sm-atmos-status sm-manager-row" data-key="atmos">${markHtml(RELOAD_ICON, title, { attrs: `data-manager-action="check"${checking ? ' disabled' : ''}` })}</div>
      ${managerErrorHtml('check')}
      ${auto}`;
  } else {
    const version = escapeHtml(offer.version);
    if (mine && atmos.phase === 'ready') {
      name = `Atmos ${version} is ready to install`;
      if (atmos.startFailed) detail = `It couldn't be put in place last time: ${escapeHtml(atmos.startFailed)}`;
      else if (atmos.failedBefore) detail = `The last try to install it didn't finish; you have ${current}.`;
      else if (atmos.installsOnQuit) detail = 'It installs when you quit Atmos, or restart now.';
      else detail = `Restart to install it. You have ${current}.`;
      const again = atmos.failedBefore || !!atmos.startFailed;
      actions = managerButton('install-atmos', again ? 'Try again' : 'Restart to update', { key: 'atmos', primary: true, busyLabel: 'Restarting…' })
        + (again ? page : '');
    } else if (mine && atmos.phase === 'downloading') {
      const progress = atmos.progress;
      if (progress?.total) {
        const percent = Math.floor((progress.bytes / progress.total) * 100);
        name = `Downloading Atmos ${version}…`;
        detail = `${percent}% of ${escapeHtml(formatSize(progress.total))}. You have ${current}.`;
      } else {
        name = `Checking Atmos ${version}…`;
        detail = `The download, against the signed index. You have ${current}.`;
      }
    } else if (mine && atmos.phase === 'error') {
      name = `Atmos ${version} couldn't be downloaded`;
      detail = escapeHtml(atmos.error || 'Something went wrong');
      actions = managerButton('get-atmos', 'Try again', { key: 'atmos', primary: true, busyLabel: 'Downloading…' }) + page;
    } else if (mine && atmos.installable) {
      name = `Atmos ${version} is available`;
      detail = `You have ${current}. Atmos downloads it, checks it against the signed index, then installs it when you restart.`;
      actions = managerButton('get-atmos', 'Download', { key: 'atmos', primary: true, busyLabel: 'Downloading…' });
    } else {
      name = `Atmos ${version} is available`;
      detail = `You have ${current || 'an older version'}. Download the new installer and run it; your settings and extensions stay.`;
      actions = offer.download ? managerButton('download-atmos', 'Download', { key: 'atmos', primary: true, busyLabel: 'Opening…' }) : '';
    }
  }
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="atmos">
      <div class="sm-atmos-update-name">${name}</div>
      <div class="sm-atmos-update-detail">${detail}</div>
      ${actions ? `<div class="sm-manager-actions">${actions}</div>` : ''}
      ${managerErrorHtml('atmos')}${managerErrorHtml('atmos-page')}
    </div>
    ${auto}`;
}
