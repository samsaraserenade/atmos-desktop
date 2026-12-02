/**
 * Windows of this page's own, in the Atmos session with the shell's windows:
 * Settings', and the effects'. Each is a child
 * window this page opens (window.open, the same origin and renderer): this
 * page's code keeps running here, with its one copy of Atmos's state, and
 * draws into the child's document, where its elements are moved. So nothing
 * is copied between windows or kept in step but the look: this page's styles
 * and the theme's attributes, mirrored.
 *
 * The main process allows only these, by names it makes up each run and
 * gives this page alone (surface-window:name): no extension frame can open
 * one. A child window has no rights of its own (no role); what its elements
 * do goes through this page.
 */
import { listenForShortcuts } from './shortcuts.js';
import { closeOpenMenu, openMenuOwner } from './context-menu.js';
import { setSurfaceDocument } from './surface-document.js';
import { snapLayoutsOnHover } from './snap-layouts-hover.js';

const SURFACE_CSS = {
  // Settings as an app's window (7b): Core's title bar over it, the window the glass (a panel's window's, panel.css), Hyprland's blur behind.
  settings: `
    html.atmos-surface-settings body {
      /* Clear: its title bar and page list are the interface's glass, its pages the panels' (index.html .sm-sidebar, .sm-main). */
      /* Its edge, as an app's window's (panel.css): the bare glass all round, then a faint line of the ink, what's inside clipped to its curve. */
      background:transparent !important; border:1px solid transparent; border-radius:var(--window-radius, 10px); position:relative;
      box-sizing:border-box; color:rgb(var(--ink-rgb)); font-family:var(--app-font-family, 'Segoe UI',Roboto,Helvetica,sans-serif);
    }
    html.atmos-surface-settings body::after { content:''; position:absolute; inset:0; z-index:40; border-radius:max(0px, calc(var(--window-radius, 10px) - 1px)); box-shadow:inset 0 0 0 1px rgba(var(--ink-rgb),.1); pointer-events:none; }
    html.atmos-surface-settings.atmos-surface-square body, html.atmos-surface-settings.atmos-surface-square body::after { border-radius:0; }
    /* Maximised: no edge, as an app's window (panel.css). */
    html.atmos-surface-settings.atmos-surface-maximised body { border-width:0; border-radius:0; }
    html.atmos-surface-settings.atmos-surface-maximised body::after { display:none; }
    html.atmos-surface-settings[data-glass="off"] body { background:rgb(var(--surface-rgb)) !important; }
    html.atmos-surface-settings[data-app-theme="amoled"] body { background:#000 !important; }
    html.atmos-surface-settings #settings-menu {
      position:absolute !important; inset:38px 0 0 !important; display:block !important; z-index:auto !important;
      opacity:1 !important; pointer-events:all !important; transition:none !important;
    }
    /* No backdrop; its own heading and close button are the title bar's now. */
    html.atmos-surface-settings #settings-menu-backdrop, html.atmos-surface-settings .sm-sidebar-header { display:none !important; }
    html.atmos-surface-settings #settings-menu-panel {
      zoom:1 !important; width:100% !important; height:100% !important; transform:none !important; transition:none !important;
      background:transparent !important; border:0 !important; border-radius:0 !important; box-shadow:none !important;
      backdrop-filter:none !important; -webkit-backdrop-filter:none !important;
    }
    /* The title bar looks as Settings' page list does (its .sm-sidebar): the interface's glass, a 1.5 % tint of the ink, a faint line on its edge. */
    .atmos-surface-titlebar { position:absolute; inset:0 0 auto; height:38px; display:flex; align-items:center; gap:9px; padding-left:12px; user-select:none; -webkit-app-region:drag; color:rgba(var(--ink-rgb),.8); font-size:.76rem; font-weight:500;
      background:linear-gradient(rgba(var(--ink-rgb),.015), rgba(var(--ink-rgb),.015)), rgba(var(--surface-rgb), var(--shell-opacity, .88)); box-shadow:inset 0 -1px 0 rgba(var(--ink-rgb),.07); }
    html[data-app-theme="amoled"] .atmos-surface-titlebar { background:#000; }
    .atmos-surface-titlebar-icon { width:16px; height:16px; flex:0 0 auto; display:flex; color:rgba(var(--ink-rgb),.85); }
    .atmos-surface-titlebar-icon svg { width:16px; height:16px; }
    .atmos-surface-titlebar-label { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .atmos-surface-titlebar-buttons { display:flex; height:100%; -webkit-app-region:no-drag; }
    .atmos-surface-titlebar-buttons button { width:46px; height:100%; border:0; background:transparent; color:rgba(var(--ink-rgb),.75); display:flex; align-items:center; justify-content:center; cursor:default; }
    .atmos-surface-titlebar-buttons button:hover { background:rgba(var(--ink-rgb),.1); color:rgb(var(--ink-rgb)); }
    .atmos-surface-titlebar-buttons button[data-action="close"]:hover { background:#c42b1c; color:#fff; }
    .atmos-surface-titlebar-buttons svg { width:10px; height:10px; }`,
  // The look's inspector (look-inspector.js): a menu's glass (css/shell.css's popups), the window its size (shell-host.cjs) and as round.
  inspector: `
    html.atmos-surface-inspector body { color:rgb(var(--ink-rgb)); font-family:var(--app-font-family, 'Segoe UI',Roboto,Helvetica,sans-serif); }
    .look-inspector { position:absolute; top:0; left:0; width:320px; box-sizing:border-box; padding:10px 10px 12px; display:flex; flex-direction:column; gap:10px;
      border-radius:var(--window-radius, 10px); background:rgba(var(--surface-rgb), var(--shell-opacity, .88)); box-shadow:inset 0 0 0 1px rgba(var(--ink-rgb),.1); }
    html[data-glass="off"] .look-inspector { background:rgb(var(--surface-rgb)); }
    html[data-app-theme="amoled"] .look-inspector { background:#000; }
    .li-head, .li-foot { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:0 2px 0 6px; }
    .li-title { font-size:.8rem; font-weight:500; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .li-close { width:26px; height:26px; border:0; border-radius:6px; background:transparent; color:rgba(var(--ink-rgb),.6); font-size:1rem; line-height:1; cursor:pointer; }
    .li-close:hover { background:rgba(var(--ink-rgb),.1); color:rgb(var(--ink-rgb)); }
    .look-inspector .sa-row { min-height:44px; padding:8px 12px; }
    .look-inspector .sa-slider { width:150px; }
    .li-part { padding:2px 6px 0; font-size:.66rem; color:rgba(var(--ink-rgb),.55); }
    .li-reset { align-self:flex-start; display:inline-flex; align-items:center; gap:6px; margin-top:-4px; padding:2px 6px; border:0; background:none; color:rgba(var(--ink-rgb),.55); font:inherit; font-size:.66rem; cursor:pointer; }
    .li-reset svg { width:12px; height:12px; flex:0 0 auto; }
    .li-reset:hover { color:rgb(var(--ink-rgb)); }
    .li-actions { display:flex; gap:6px; padding:0 2px; }
    .li-look { font-size:.64rem; color:rgba(var(--ink-rgb),.5); overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .li-none { margin:0; padding:0 6px; font-size:.7rem; color:rgba(var(--ink-rgb),.6); }`,
  // Extensions' effects (SDK 1.12; effects-layer.js): each a frame over the whole window, one over the other, taking nothing.
  effects: `
    html.atmos-surface-effects, html.atmos-surface-effects body { pointer-events:none !important; user-select:none !important; }
    html.atmos-surface-effects .atmos-effect { position:absolute; inset:0; pointer-events:none; }
    html.atmos-surface-effects .atmos-effect > .atmos-extension-frame { position:absolute; inset:0; pointer-events:none; }`,
};

// The child windows maximised or snapped now (main.js _tellSquare), by kind, and how to draw each again.
const squareKinds = new Set();
const maximisedKinds = new Set(); // filling the work area: no edge drawn (panel.css's way)
const redraws = new Map();
window.atmosCore?.surfaceWindow?.onSquare?.((kind, square, maximised) => {
  if (square) squareKinds.add(kind); else squareKinds.delete(kind);
  if (maximised) maximisedKinds.add(kind); else maximisedKinds.delete(kind);
  redraws.get(kind)?.();
});

// Core's title bar (panel.html's): an icon, the name; minimise, maximise, close.
const TITLE_BUTTONS = `
  <button type="button" data-action="minimise" aria-label="Minimise" title="Minimise"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" stroke-width="1"/></svg></button>
  <button type="button" data-action="maximise" aria-label="Maximise" title="Maximise"><svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1"/></svg></button>
  <button type="button" data-action="close" aria-label="Close" title="Close"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0 0 10" stroke="currentColor" stroke-width="1"/></svg></button>`;

/**
 * Core's title bar in a child window's document: dragged to move the window
 * (Hyprland moves it); its buttons and a double-click on it said to the main
 * process for this page (the child has no channel of its own). `iconSvg` is
 * Core's own markup.
 */
export function drawTitleBar(doc, kind, { label, iconSvg = '' }) {
  const bar = doc.createElement('header');
  bar.className = 'atmos-surface-titlebar';
  bar.innerHTML = `<span class="atmos-surface-titlebar-icon" aria-hidden="true">${iconSvg}</span><span class="atmos-surface-titlebar-label"></span><div class="atmos-surface-titlebar-buttons">${TITLE_BUTTONS}</div>`;
  bar.querySelector('.atmos-surface-titlebar-label').textContent = label;
  const control = action => { void window.atmosCore?.surfaceWindow?.control?.(kind, action)?.catch?.(() => false); };
  for (const button of bar.querySelectorAll('button[data-action]')) button.addEventListener('click', () => control(button.dataset.action));
  bar.addEventListener('dblclick', event => { if (!event.target.closest('.atmos-surface-titlebar-buttons')) control('maximise'); });
  // The pointer resting on maximise: the snap layouts below it (step 8).
  snapLayoutsOnHover(bar.querySelector('button[data-action="maximise"]'), box => { void window.atmosCore?.surfaceWindow?.snapLayouts?.(kind, box)?.catch?.(() => false); });
  doc.body.prepend(bar);
  return bar;
}

/** Is this page in the session with the shell's windows (where its child windows are)? */
export const surfaceWindowsHere = () => document.documentElement.dataset.shell !== undefined && !!window.atmosCore?.surfaceWindow;

/**
 * Open the child window for `kind` ('settings' | 'effects'), its look this
 * page's. Resolves { win, doc, onGone(fn) } once it's ready (its one script
 * of its own loaded: js/surface-relay.js), or null where there's none.
 */
export async function openSurfaceWindow(kind) {
  const name = surfaceWindowsHere() ? window.atmosCore.surfaceWindow.name(kind) : null;
  if (typeof name !== 'string' || !name) return null;
  const win = window.open('about:blank', name, '');
  if (!win) return null;
  const doc = win.document;
  doc.documentElement.innerHTML = '<head><meta charset="utf-8"></head><body></body>';
  const own = doc.createElement('style');
  own.dataset.atmosSurface = '';
  // See-through around what it draws, as the shell's windows are (css/shell.css): Hyprland's blur behind the
  // window is the glass. The desktop page's own background (its body's, inline too) never comes with its styles.
  own.textContent = `html.atmos-surface, html.atmos-surface body { margin:0; height:100%; overflow:hidden; background:transparent !important; }${SURFACE_CSS[kind] || ''}`;

  // This page's styles (its sheets, and those added later: a font imported), again whenever they change.
  const copyStyles = () => {
    for (const node of [...doc.head.querySelectorAll('[data-atmos-copied]')]) node.remove();
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const copy = node.cloneNode(true);
      copy.dataset.atmosCopied = '';
      doc.head.insertBefore(copy, own.isConnected ? own : null);
    }
    if (!own.isConnected) doc.head.append(own);
  };
  // The theme's attributes and variables on <html> and <body>, as here.
  const copyAttributes = () => {
    for (const [from, to, extra] of [[document.documentElement, doc.documentElement, `atmos-surface atmos-surface-${kind}${squareKinds.has(kind) ? ' atmos-surface-square' : ''}${maximisedKinds.has(kind) ? ' atmos-surface-maximised' : ''}`], [document.body, doc.body, '']]) {
      for (const attribute of [...to.attributes]) if (!from.hasAttribute(attribute.name)) to.removeAttribute(attribute.name);
      for (const attribute of [...from.attributes]) if (attribute.name !== 'class') to.setAttribute(attribute.name, attribute.value);
      to.className = `${from.className} ${extra}`.trim();
    }
  };
  copyStyles();
  copyAttributes();
  redraws.set(kind, copyAttributes);
  // Its one script: frames' "connect" sent from this window (their parent), as their SDK requires.
  await new Promise(resolve => {
    const relay = doc.createElement('script');
    relay.src = new URL('../surface-relay.js', import.meta.url).href;
    relay.addEventListener('load', resolve, { once: true });
    relay.addEventListener('error', () => { console.error('[surface-window] its relay didn\u2019t load'); resolve(); }, { once: true });
    doc.head.append(relay);
  });
  const styles = new MutationObserver(copyStyles);
  styles.observe(document.head, { childList: true, subtree: true, characterData: true });
  const attributes = new MutationObserver(copyAttributes);
  attributes.observe(document.documentElement, { attributes: true });
  attributes.observe(document.body, { attributes: true });

  // A frame's messages (its SDK says it's ready, to its parent: this window)
  // go on to this page's window, where the frame host hears every frame's.
  win.addEventListener('message', event => {
    window.dispatchEvent(new MessageEvent('message', { data: event.data, origin: event.origin, source: event.source, ports: [...event.ports] }));
  });

  // Atmos's keys and Esc work here too; a menu open over a frame closes as the keyboard moves into one.
  listenForShortcuts(doc);
  win.addEventListener('blur', () => {
    const focused = doc.activeElement;
    if (focused?.tagName === 'IFRAME' && openMenuOwner() !== focused) closeOpenMenu();
  });

  setSurfaceDocument(kind, doc);
  const gone = new Set();
  win.addEventListener('pagehide', () => {
    setSurfaceDocument(kind, null);
    if (redraws.get(kind) === copyAttributes) redraws.delete(kind);
    styles.disconnect();
    attributes.disconnect();
    for (const fn of [...gone]) { try { fn(); } catch (error) { console.error('[surface-window]', error); } }
  });
  return { win, doc, onGone: fn => gone.add(fn) };
}

