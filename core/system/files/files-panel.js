/**
 * Atmos Files' panel (docs/ATMOS_FILES.md): Core's own file
 * browser, on Linux, where the main process has its file service
 * (files-host.cjs, reached through window.atmosCore.files, which only
 * Files' own window may use). The window itself is core/system/files.
 *
 * In the Atmos session with the shell's windows it's a window of its own
 * (panel.html: mountFiles); with Atmos's one window, a panel in it, as the
 * Terminal is. rev/files opens it (rev/files <path>: a tab there). Settings'
 * "Atmos Files" switch, off, takes it away (no panel, no rev/files).
 */
import { registerPanelPlugin, activatePanelPlugin, getActivePanelPluginId, isWindowedPanel } from '../../js/core/panel-registry.js';
import { FILES_ICON } from './files-icon.mjs';
import { t } from './i18n.js';

export const FILES_PANEL_ID = 'files';

// What crosses Electron's context bridge of an Error is its message: the
// preload puts the main process's code there, and it's given back as `code`.
const withCodes = bridge => (bridge ? Object.fromEntries(Object.entries(bridge).map(([name, call]) => [name, typeof call !== 'function' ? call
  : (...args) => {
    const result = call(...args);
    return result && typeof result.then === 'function'
      ? result.catch(error => { throw Object.assign(new Error(error?.message || 'EFAIL'), { code: error?.code || error?.message || 'EFAIL' }); })
      : result;
  }])) : null);
const api = withCodes(window.atmosCore?.files || null);

let app = null;     // the window's controller (files-app.js), once mounted
let enabled = null; // Settings' switch, as last read

function ensureStyles(doc = document) {
  if (doc.querySelector('link[data-files-css]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./files.css', import.meta.url).href;
  link.dataset.filesCss = '';
  doc.head.append(link);
}

/** Whether this Atmos has Atmos Files (Linux) and it's switched on. */
export async function filesAvailable() {
  if (!api) return false;
  if (enabled === null) enabled = await api.enabled().catch(() => false);
  return enabled === true;
}
/** As last read, without asking (the command list's). */
export const filesAvailableNow = () => !!api && enabled !== false;

/** Settings' switch. */
export async function setFilesEnabled(on) {
  if (!api) return false;
  enabled = await api.setEnabled(on === true);
  return enabled;
}

async function mountApp(el, { windowed, pick = false, titleBar = false }) {
  ensureStyles(el.ownerDocument);
  const { createFilesApp } = await import('./files-app.js');
  app = createFilesApp(el, {
    api,
    windowed,
    pick,
    titleBar,
    // `whole`: the title as it is (a picker's: "Save as"), not a folder's name with "— Files".
    onTitle: (label, { whole = false } = {}) => {
      if (!windowed) return;
      const title = el.ownerDocument.querySelector('.panel-titlebar-label');
      if (title) title.textContent = whole ? label : `${label} — ${t('Files')}`;
    },
    closeWindow: () => { void window.atmosCore?.panelWindow?.control('close'); },
    maximiseWindow: () => { void window.atmosCore?.panelWindow?.control('maximise'); },
  });
  return app;
}

/** Files as a window of its own (panel.html); `titleBar`: its tabs are the window's title bar (panel-window.js). */
export function mountFiles(el, { pick = false, titleBar = false } = {}) {
  if (!api) return false;
  void mountApp(el, { windowed: true, pick, titleBar });
  return true;
}

/** rev/files [path]: Files' window opened or brought forward (a tab at `path`), or its panel shown. */
export async function showFiles({ path = null } = {}) {
  if (!await filesAvailable()) return;
  if (isWindowedPanel(FILES_PANEL_ID)) { await window.atmosCore?.panelWindow?.open(FILES_PANEL_ID, { path: path || null }); return; }
  if (getActivePanelPluginId() !== FILES_PANEL_ID) activatePanelPlugin(FILES_PANEL_ID);
  if (path) app?.open(path);
  else app?.focus();
}

/**
 * Register the panel, on Linux (at once, as the Terminal's, so a layout that
 * shows it finds it). With Settings' switch off it says so instead of
 * showing Files, and rev/files isn't listed.
 */
export function registerFilesPanel() {
  if (!api) return;
  void filesAvailable();
  let root = null;
  registerPanelPlugin(FILES_PANEL_ID, {
    label: t('Files'),
    icon: FILES_ICON,
    mount(surfaceEl) {
      if (!root) {
        root = document.createElement('div');
        root.className = 'files-panel-host';
        void filesAvailable().then(on => {
          if (on) { void mountApp(root, { windowed: false }); return; }
          root.textContent = t('Atmos Files is switched off (Settings → Panels).');
          root.classList.add('files-off');
        });
      }
      surfaceEl.append(root);
      requestAnimationFrame(() => app?.focus());
    },
    // The element leaves with the panel; its tabs stay.
    unmount() {},
  });
}
