/**
 * Atmos's own block at the foot of Settings' page list: its version, updates, the sandbox and the keyring.
 */
import { manager, view } from './state.js';
import { onManagerAction, managerButton, managerErrorHtml } from './manager.js';
import { escapeHtml } from '../shared/escape-html.js';
import { formatWhen, markHtml, RELOAD_ICON } from './controls.js';

// Atmos's version and updates, at the foot of the page list on every page (29 Oct; until then a fold under the
// wordmark): one line (2 Nov), the version, an icon that checks, said by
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
  // What had the keyboard here keeps it.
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
 * Atmos, under the version (foot of the page list): whether it's up to date, or the newer version a source's signed
 * index names, and Update.
 */
function _atmosUpdateHtml() {
  if (!window.atmosCore?.extensionManager || !manager.latest) return '';
  const { status, summary } = manager.latest;
  const offer = summary.atmosUpdate;
  if (!offer) {
    const firstError = (status.sources || []).find(source => source.error)?.error;
    const checking = manager.busy.has('check');
    let state;
    if (checking) state = 'Checking…';
    else if (!status.checkedAt) state = 'Not checked yet';
    else if (summary.reached === false) state = `Couldn't check${firstError ? `: ${firstError}` : ''}`;
    else state = `Up to date · ${formatWhen(status.checkedAt)}`;
    const title = `${state}${checking ? '' : '. Click to check.'}`;
    return `
      <div class="sm-atmos-status sm-manager-row" data-key="atmos">${markHtml(RELOAD_ICON, title, { attrs: `data-manager-action="check"${checking ? ' disabled' : ''}` })}</div>
      ${managerErrorHtml('check')}`;
  }
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="atmos">
      <div class="sm-atmos-update-name">Atmos ${escapeHtml(offer.version)} is available</div>
      <div class="sm-atmos-update-detail">You have ${escapeHtml(offer.current)}. Update opens the Terminal, where you see what it does and type your password.</div>
      <div class="sm-manager-actions">${managerButton('update-atmos', 'Update', { key: 'atmos', primary: true, busyLabel: 'Opening…' })}</div>
      ${managerErrorHtml('atmos')}
    </div>`;
}
