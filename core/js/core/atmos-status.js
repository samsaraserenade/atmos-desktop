/**
 * What Atmos has to say while Settings is shut, and what the desktop's menu and
 * the mouse's back button do. The taskbar has no Settings or Extensions button,
 * so what they'd say is a dot on the Atmos button: a newer Atmos, or in the
 * negative colour an extension that needs you (an approval, an update, a
 * failure), said on hover. With the shell's windows the taskbar is a window of
 * its own, told by shell-link.js (onAtmosDot); otherwise it's in this page.
 */
function toggleSettings() {
  import('./settings-menu.js')
    .then(module => module.toggleSettingsMenu())
    .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
}

document.getElementById('acc-plugin-settings')?.addEventListener('click', event => {
  event.stopImmediatePropagation();
  event.stopPropagation();
  toggleSettings();
}, true);

let atmosUpdate = null;      // what's said about a newer Atmos, if any
let extensionAttention = []; // what needs you of the extensions (describeExtensionAttention)

let atmosDot = { state: null, said: '' };
const atmosDotListeners = new Set();
function renderAtmosDot() {
  const said = [atmosUpdate?.long, extensionAttention.length ? `Extensions: ${extensionAttention.join(', ')}` : null].filter(Boolean).join(' · ');
  atmosDot = { state: extensionAttention.length ? 'attention' : atmosUpdate ? 'update' : null, said };
  const brand = document.querySelector('#sidebar-footer.is-taskbar .sidebar-footer-brand');
  if (brand) {
    brand.classList.toggle('has-update', atmosDot.state === 'update');
    brand.classList.toggle('has-attention', atmosDot.state === 'attention');
    const name = brand.querySelector('.sidebar-footer-name');
    name?.setAttribute('title', said || 'Launcher (Super)');
    name?.setAttribute('aria-label', said ? `Atmos: ${said}` : 'Atmos: launcher');
  }
  for (const fn of atmosDotListeners) fn(atmosDot);
}
/** fn({ state, said }) now and at each change. */
export function onAtmosDot(fn) {
  atmosDotListeners.add(fn);
  fn(atmosDot);
}

/** A newer Atmos. */
function describeAtmosUpdate(summary) {
  if (!summary?.atmosUpdate) return null;
  const { version } = summary.atmosUpdate;
  const self = summary.atmos?.version === version ? summary.atmos : null;
  if (self?.phase === 'ready') return { short: `${version} ready`, long: `Atmos ${version} is ready: restart to update` };
  if (self?.phase === 'downloading') return { short: `downloading ${version}`, long: `Downloading Atmos ${version}` };
  return { short: `${version} available`, long: `Atmos ${version} is available` };
}


function describeExtensionAttention(summary) {
  const lines = [];
  // A sandboxed extension copied in by hand shows nothing until approved.
  const approvals = summary?.approvals || [];
  if (approvals.length) {
    lines.push(approvals.length === 1
      ? `${approvals[0].name} needs your approval`
      : `${approvals.length} extensions need your approval`);
  }
  if (summary?.problems?.length) {
    lines.push(summary.problems.length === 1
      ? `${summary.problems[0].name} didn't load`
      : `${summary.problems.length} extensions didn't load`);
  }
  if (summary?.updates) lines.push(`${summary.updates} update${summary.updates === 1 ? '' : 's'} available`);
  if (summary?.pending) lines.push('Restart to apply changes');
  return lines;
}

function showManagerSummary(summary) {
  extensionAttention = describeExtensionAttention(summary);
  atmosUpdate = describeAtmosUpdate(summary);
  renderAtmosDot();
}

// Only in Atmos's own page (index.html): a panel's window may not ask for these.
if (/\/index\.html$/.test(location.pathname)) {
  window.atmosCore?.extensionManager?.onChange?.(payload => showManagerSummary(payload?.summary));
  Promise.resolve(window.atmosCore?.extensionManager?.status?.())
    .then(payload => showManagerSummary(payload?.summary))
    .catch(() => {});
}

// The back button does nothing, in this page. The middle button is the page's own: a middle click no
// longer opens Settings (it did until 15 October 2026), so it scrolls
// (Chromium's autoscroll, main.js) and pastes where Linux pastes with it.
const _listening = new WeakSet();
function listenForPointerGestures(doc) {
  if (_listening.has(doc)) return;
  _listening.add(doc);
  // The mouse back button does nothing in Atmos's own page (it used to switch
  // panels). Chromium treats it as "go back" unless mousedown is cancelled,
  // which would take the page or a frame back through its history. Pages in
  // Atmos Browser are their own web contents and keep it.
  for (const type of ['mousedown', 'mouseup', 'auxclick']) {
    doc.addEventListener(type, event => { if (event.button === 3) event.preventDefault(); });
  }
}
listenForPointerGestures(document);
