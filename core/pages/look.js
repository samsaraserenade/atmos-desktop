/**
 * The theme in a shell window, or a panel's (panel.html): what the desktop window draws with
 * (shell-link.js), checked by the main process (shell-windows.cjs
 * TO_SHELL.appearance), applied here as the same CSS custom properties.
 */
const TOKENS = { ink: '--ink-rgb', surface: '--surface-rgb', workspace: '--workspace-rgb', panelTint: '--panel-tint-rgb' };

function applyLook(look) {
  if (!look || typeof look !== 'object') return;
  const root = document.documentElement;
  for (const [name, property] of Object.entries(TOKENS)) if (typeof look.tokens?.[name] === 'string') root.style.setProperty(property, look.tokens[name]);
  root.style.colorScheme = look.scheme === 'light' ? 'light' : 'dark';
  root.style.setProperty('--shade', look.scheme === 'light' ? '.3' : '1'); // appearance.js
  root.dataset.appScheme = root.style.colorScheme;
  root.dataset.appTheme = String(look.theme || '');
  if (typeof look.font === 'string') root.style.setProperty('--app-font-family', look.font);
  // Atmos's semantic colours: what its frames get as --color-positive and so on (an app's own window: Finance's candles).
  for (const role of ['positive', 'negative', 'neutral']) {
    const value = look.semantic?.[role];
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) root.style.setProperty(`--color-${role}`, value);
  }
  if (Number.isFinite(look.shellOpacity)) root.style.setProperty('--shell-opacity', String(look.shellOpacity));
  // The accent (a choice on).
  if (typeof look.accent === 'string' && /^#[0-9a-f]{6}$/i.test(look.accent)) root.style.setProperty('--accent', look.accent);
  else root.style.removeProperty('--accent');
  // Panels' blur is the one Blur, as the desktop window has it (appearance.js applyAppearance, which a panel's window doesn't run).
  if (Number.isFinite(look.shellBlur)) { root.style.setProperty('--shell-blur', `${look.shellBlur}px`); root.style.setProperty('--default-panel-blur', `${look.shellBlur}px`); }
  // Every window's corners, as Hyprland rounds them (css/panel.css, css/shell.css).
  if (Number.isFinite(look.corners)) root.style.setProperty('--window-radius', `${look.corners}px`);
  // What a panel's window shows under its title bar: its own opacity, else solid.
  if (Number.isFinite(look.panelOpacity)) root.style.setProperty('--default-panel-opacity', String(look.panelOpacity));
  const panelId = new URLSearchParams(location.search).get('panel');
  const own = panelId && look.panelOpacities && Object.hasOwn(look.panelOpacities, panelId) ? look.panelOpacities[panelId] : null;
  if (Number.isFinite(own)) root.style.setProperty('--panel-opacity', String(own));
  else root.style.removeProperty('--panel-opacity');
  // …and its own colour (its tint's), where it has one.
  const ownTint = panelId && look.panelTints && Object.hasOwn(look.panelTints, panelId) ? look.panelTints[panelId] : null;
  if (typeof ownTint === 'string') root.style.setProperty('--panel-tint-rgb', ownTint);
  // The taskbar's own glass (shell.css #sidebar-footer.is-taskbar), else the interface's.
  const taskbar = look.surfaces?.taskbar;
  root.style.setProperty('--taskbar-opacity', String(Number.isFinite(taskbar?.opacity) ? taskbar.opacity : look.shellOpacity ?? 0.88));
  root.style.setProperty('--taskbar-rgb', typeof taskbar?.rgb === 'string' ? taskbar.rgb : look.tokens?.surface || '22,22,24');
  if (Number.isFinite(taskbar?.blur)) root.style.setProperty('--taskbar-blur', `${taskbar.blur}px`);
  // Solid is a glass at 100% now (a panel not seen yet): the glass's CSS draws both.
  root.dataset.glass = 'on';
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
