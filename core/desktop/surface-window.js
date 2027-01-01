/**
 * Windows of this page's own, in the Atmos session with the shell's windows:
 * Settings'. Each is a child
 * window this page opens (window.open, the same origin and renderer): this
 * page's code keeps running here, with its one copy of Atmos's state, and
 * draws into the child's document, where its elements are moved. So nothing
 * is copied between windows or kept in step but the look: this page's styles
 * and the theme's attributes, mirrored (its own few: css/settings-window.css).
 *
 * The main process allows only these, by names it makes up each run and
 * gives this page alone (surface-window:name): no plugin frame can open
 * one. A child window has no rights of its own (no role); what its elements
 * do goes through this page.
 */
import { listenForShortcuts } from '../keys/shortcuts.js';
import { closeOpenMenu, openMenuOwner } from '../shared/context-menu.js';
import { setSurfaceDocument } from './surface-document.js';
import { snapLayoutsOnHover } from './snap-layouts-hover.js';

// The child windows maximised or snapped now (window-look.cjs tellSquare), by kind, and how to draw each again.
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
  // The pointer resting on maximise: the snap layouts below it.
  snapLayoutsOnHover(bar.querySelector('button[data-action="maximise"]'), box => { void window.atmosCore?.surfaceWindow?.snapLayouts?.(kind, box)?.catch?.(() => false); });
  doc.body.prepend(bar);
  return bar;
}

/** Is this page in the session with the shell's windows (where its child windows are)? */
export const surfaceWindowsHere = () => document.documentElement.dataset.shell !== undefined && !!window.atmosCore?.surfaceWindow;

/**
 * Open the child window for `kind` ('settings'), its look this
 * page's. Resolves { win, doc, onGone(fn) } once it's ready (its one script
 * of its own loaded: desktop/surface-relay.js), or null where there's none.
 */
export async function openSurfaceWindow(kind) {
  const name = surfaceWindowsHere() ? window.atmosCore.surfaceWindow.name(kind) : null;
  if (typeof name !== 'string' || !name) return null;
  const win = window.open('about:blank', name, '');
  if (!win) return null;
  const doc = win.document;
  doc.documentElement.innerHTML = '<head><meta charset="utf-8"></head><body></body>';
  // This page's styles (its sheets, and those added later: a font imported), again whenever they change.
  const copyStyles = () => {
    for (const node of [...doc.head.querySelectorAll('[data-atmos-copied]')]) node.remove();
    for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      const copy = node.cloneNode(true);
      copy.dataset.atmosCopied = '';
      doc.head.append(copy);
    }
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
    relay.src = new URL('./surface-relay.js', import.meta.url).href;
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

