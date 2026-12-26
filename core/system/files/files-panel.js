/**
 * Atmos Files' panel (docs/ATMOS_FILES.md): Core's own file
 * browser, on Linux, where the main process has its file service
 * (files-host.cjs, reached through window.atmosCore.files, which only
 * Files' own window may use). The window itself is core/system/files.
 *
 * In the Atmos session with the shell's windows it's a window of its own
 * (panel.html: mountFiles); with Atmos's one window, a panel in it, as the
 * Terminal is. rev/files opens it (rev/files <path>: a tab there).
 */
import { registerPanelPlugin, activatePanelPlugin, getActivePanelPluginId, isWindowedPanel } from '../../js/core/panel-registry.js';
import { FILES_ICON } from './files-icon.mjs';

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

function ensureStyles(doc = document) {
  if (doc.querySelector('link[data-files-css]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./files.css', import.meta.url).href;
  link.dataset.filesCss = '';
  doc.head.append(link);
}

/** Whether this Atmos has Atmos Files (Linux). */
export const filesAvailable = () => !!api;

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
      if (title) title.textContent = whole ? label : `${label} — Files`;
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
  if (!api) return;
  if (isWindowedPanel(FILES_PANEL_ID)) { await window.atmosCore?.panelWindow?.open(FILES_PANEL_ID, { path: path || null }); return; }
  if (getActivePanelPluginId() !== FILES_PANEL_ID) activatePanelPlugin(FILES_PANEL_ID);
  if (path) app?.open(path);
  else app?.focus();
}

/**
 * Register the panel, on Linux (at once, as the Terminal's, so a layout that
 * shows it finds it).
 */
export function registerFilesPanel() {
  if (!api) return;
  let root = null;
  registerPanelPlugin(FILES_PANEL_ID, {
    label: 'Files',
    icon: FILES_ICON,
    mount(surfaceEl) {
      if (!root) {
        root = document.createElement('div');
        root.className = 'files-panel-host';
        void mountApp(root, { windowed: false });
      }
      surfaceEl.append(root);
      requestAnimationFrame(() => app?.focus());
    },
    // The element leaves with the panel; its tabs stay.
    unmount() {},
  });
}
