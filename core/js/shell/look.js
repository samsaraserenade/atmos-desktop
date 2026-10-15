/**
 * The theme in a shell window, or a panel's (panel.html): what the desktop window draws with
 * (shell-link.js), checked by the main process (shell-windows.cjs
 * TO_SHELL.appearance), applied here as the same CSS custom properties.
 */
const TOKENS = { ink: '--ink-rgb', surface: '--surface-rgb', workspace: '--workspace-rgb', panelTint: '--panel-tint-rgb' };

export function applyLook(look) {
  if (!look || typeof look !== 'object') return;
  const root = document.documentElement;
  for (const [name, property] of Object.entries(TOKENS)) if (typeof look.tokens?.[name] === 'string') root.style.setProperty(property, look.tokens[name]);
  root.style.colorScheme = look.scheme === 'light' ? 'light' : 'dark';
  root.dataset.appTheme = String(look.theme || '');
  if (typeof look.font === 'string') root.style.setProperty('--app-font-family', look.font);
  // Atmos's semantic colours: what its frames get as --color-positive and so on (an app's own window: Finance's candles).
  for (const role of ['positive', 'negative', 'neutral']) {
    const value = look.semantic?.[role];
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) root.style.setProperty(`--color-${role}`, value);
  }
  if (Number.isFinite(look.shellOpacity)) root.style.setProperty('--shell-opacity', String(look.shellOpacity));
  // Panels' blur is the one Blur, as the desktop window has it (appearance.js applyAppearance, which a panel's window doesn't run).
  if (Number.isFinite(look.shellBlur)) { root.style.setProperty('--shell-blur', `${look.shellBlur}px`); root.style.setProperty('--default-panel-blur', `${look.shellBlur}px`); }
  // What a panel's window shows under its title bar: its own opacity if it has one, else Panel Opacity.
  if (Number.isFinite(look.panelOpacity)) root.style.setProperty('--default-panel-opacity', String(look.panelOpacity));
  const panelId = new URLSearchParams(location.search).get('panel');
  const own = panelId && look.panelOpacities && Object.hasOwn(look.panelOpacities, panelId) ? look.panelOpacities[panelId] : null;
  if (Number.isFinite(own)) root.style.setProperty('--panel-opacity', String(own));
  else root.style.removeProperty('--panel-opacity');
  // A panel's window: glass (see-through, Hyprland's blur behind) or solid.
  root.dataset.glass = look.glassWindows === false ? 'off' : 'on';
  // A panel's window (panel.html) redraws what follows it (the Terminal's colours).
  window.dispatchEvent(new Event('atmos:look-changed'));
}

/** Apply what the desktop last sent, and each change after. */
export function followLook() {
  const link = window.atmosCore?.shellLink;
  if (!link) return;
  link.onMessage((topic, payload) => { if (topic === 'appearance') applyLook(payload); });
  void link.state().then(state => applyLook(state?.appearance), () => {});
}
