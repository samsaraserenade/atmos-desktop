// Loaded by index.html before the first paint (a file, not inline: the page's
// Content-Security-Policy allows no inline scripts).
// Apply the saved theme before the first paint. The full Appearance service
// validates and reapplies it during normal startup; this tiny bootstrap only
// keeps the first paint from flashing the dark defaults.
(function () {
  try {
    // Atmos's saved state is the main process's (shell-state.cjs); localStorage
    // has it only before the first start that moved it (persist.js).
    var kept = window.atmosCore && window.atmosCore.shellState ? window.atmosCore.shellState.peek() : null;
    var raw = kept && typeof kept.raw === 'string' ? kept.raw : (kept && kept.refused ? null : localStorage.getItem('samsara_v4') || localStorage.getItem('samsara_v3'));
    var saved = JSON.parse(raw || '{}');
    var appearance = saved.coreState && saved.coreState.appearance && saved.coreState.appearance.data || {};
    var theme = appearance.theme || null;
    // Linux: the installed family chosen, fontconfig's sans-serif, or
    // Default, JetBrains Mono when it's there (font-list.js's
    // LINUX_DEFAULT_STACK; appearance.js says the same once it loads).
    if (window.atmosCore && typeof window.atmosCore.systemFonts === 'function') {
      var font = typeof appearance.fontFamily === 'string' ? appearance.fontFamily : '';
      var family = font.indexOf('system:') === 0 ? font.slice(7) : '';
      document.documentElement.style.setProperty('--app-font-family',
        /^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(family) ? "'" + family.replace(/'/g, "\\'") + "', sans-serif"
          : font === 'system-sans' ? 'sans-serif'
            : "'JetBrains Mono', 'JetBrainsMono Nerd Font', sans-serif");
    }
    var themes = {
      'atmos-dark':  { ink: '255,255,255', surface: '22,22,24', workspace: '5,5,6', panelTint: '0,0,0', scheme: 'dark' },
      'amoled':      { ink: '255,255,255', surface: '0,0,0', workspace: '0,0,0', panelTint: '0,0,0', scheme: 'dark' },
      'atmos-light': { ink: '15,15,18', surface: '255,255,255', workspace: '228,229,233', panelTint: '250,250,252', scheme: 'light' }
    };
    if (!themes[theme]) return;
    // Interface Tint and Panel Tint, this theme's (#rrggbb; appearance.js checks them again): none with AMOLED.
    var tints = theme !== 'amoled' && appearance.tints && appearance.tints[theme] || {};
    var tint = function (hex, fallback) {
      return typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map(function (at) { return parseInt(hex.slice(at, at + 2), 16); }).join(',') : fallback;
    };
    document.documentElement.style.setProperty('--ink-rgb', themes[theme].ink);
    document.documentElement.style.setProperty('--surface-rgb', tint(tints.interface, themes[theme].surface));
    document.documentElement.style.setProperty('--workspace-rgb', themes[theme].workspace);
    document.documentElement.style.setProperty('--panel-tint-rgb', tint(tints.panel, themes[theme].panelTint));
    document.documentElement.style.colorScheme = themes[theme].scheme;
    document.documentElement.dataset.appTheme = theme;
  } catch (error) { /* use the CSS defaults when saved state is unavailable */ }
})();
