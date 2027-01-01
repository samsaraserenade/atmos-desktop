/**
 * Atmos's rows at the top of Settings → System → Updates (system.js): its version and whether there's a newer one, and,
 * where there's none, the sandbox and the keyring. Drawn again as the plugin manager says what changed.
 */
import { manager, view } from './state.js';
import { onManagerAction, managerErrorHtml } from './manager.js';
import { escapeHtml } from '../shared/escape-html.js';
import { formatWhen } from './controls.js';

/** Does something of Atmos's need reading (the page list marks System)? */
export function atmosNeedsYou() {
  const summary = manager.latest?.summary;
  return !!(summary && (summary.sandboxOff || summary.atmosUpdate || summary.keyringMissing));
}

/** `host` is where they're drawn, from now until Settings closes. */
export function mountAtmos(host) {
  view.atmosEl = host;
  host.addEventListener('click', event => {
    const button = event.target.closest?.('[data-manager-action]');
    if (button) onManagerAction(event, button);
  });
  renderAtmos();
}

export function renderAtmos() {
  const host = view.atmosEl;
  if (!host) return;
  const hadKeyboard = host.contains(host.ownerDocument.activeElement);
  const summary = manager.latest?.summary;
  host.innerHTML = _versionHtml()
    // Chromium's sandbox off (chromium-sandbox.cjs): Atmos Browser opens no web pages, so say so, and why.
    + (summary?.sandboxOff ? _row('No sandbox: web pages are off', `${summary.sandboxOff.title}. ${summary.sandboxOff.detail}`) : '')
    // No keyring Chromium can use: cookies and what plugins seal are kept under a fixed key.
    + (summary?.keyringMissing ? _row('No keyring', 'Cookies and saved sign-ins aren’t properly encrypted. The Atmos session unlocks a keyring at login.') : '');
  if (hadKeyboard) host.querySelector('button')?.focus({ preventScroll: true });
}

const _row = (name, detail, control = '') => `<div class="sa-row" data-key="atmos"><span class="sa-label">${escapeHtml(name)}${detail ? `<small>${escapeHtml(detail)}</small>` : ''}</span><span class="sa-control">${control}</span></div>`;
const _button = (action, label, busy) => `<button type="button" class="sa-btn" data-manager-action="${action}"${busy ? ' disabled' : ''}>${label}</button>`;

function _versionHtml() {
  const name = `Atmos ${view.appVersion || ''}`.trim();
  if (!window.atmosCore?.extensionManager || !manager.latest) return _row(name, '');
  const { status, summary } = manager.latest;
  if (summary.atmosUpdate) {
    const opening = manager.busy.has('atmos');
    return _row(name, `${summary.atmosUpdate.version} is available. Update opens the Terminal, where you see what it does and type your password.`,
      _button('update-atmos', opening ? 'Opening…' : 'Update', opening)) + managerErrorHtml('atmos');
  }
  const checking = manager.busy.has('check');
  const failed = (status.sources || []).find(source => source.error)?.error;
  const state = checking ? 'Checking…'
    : !status.checkedAt ? 'Not checked yet'
      : summary.reached === false ? `Couldn’t check${failed ? `: ${failed}` : ''}`
        : `Up to date · checked ${formatWhen(status.checkedAt)}`;
  return _row(name, state, _button('check', checking ? 'Checking…' : 'Check', checking)) + managerErrorHtml('check');
}
