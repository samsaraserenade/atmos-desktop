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
    var themes = {
      'atmos-dark':  { ink: '255,255,255', surface: '22,22,24', workspace: '5,5,6', panelTint: '0,0,0', scheme: 'dark' },
      'amoled':      { ink: '255,255,255', surface: '0,0,0', workspace: '0,0,0', panelTint: '0,0,0', scheme: 'dark' },
      'atmos-light': { ink: '15,15,18', surface: '255,255,255', workspace: '228,229,233', panelTint: '250,250,252', scheme: 'light' }
    };
    // Your own themes (appearance.js checks them again): their colours, light or dark by the ink, and (since 22 Oct)
    // the look: each glass's opacity and blur on it.
    (Array.isArray(appearance.customThemes) ? appearance.customThemes : []).forEach(function (own) {
      var ok = own && /^custom-theme-\d{1,4}$/.test(own.id) && ['ink', 'surface', 'workspace', 'panelTint'].every(function (name) { return typeof own[name] === 'string' && /^\d{1,3},\d{1,3},\d{1,3}$/.test(own[name]); });
      if (!ok) return;
      var ink = own.ink.split(',').map(Number);
      themes[own.id] = { ink: own.ink, surface: own.surface, workspace: own.workspace, panelTint: own.panelTint,
        scheme: (ink[0] * 0.2126 + ink[1] * 0.7152 + ink[2] * 0.0722) / 255 < 0.5 ? 'light' : 'dark',
        positive: own.positive, negative: own.negative, neutral: own.neutral, tint: own.tint,
        glass: own.glass && typeof own.glass === 'object' ? own.glass : {}, font: own.font, black: own.black === true, custom: true };
    });
    var bindings = saved.coreState && saved.coreState.bindings && saved.coreState.bindings.data || {};
    var links = Array.isArray(bindings.links) ? bindings.links : null;
    var variables = Array.isArray(bindings.variables) ? bindings.variables : [];
    var variable = function (id) { return variables.filter(function (item) { return item && item.id === id; })[0] || null; };
    // What an extension's output gave last (bindings.js keepValue), as a variable's value.
    var kept = bindings.kept && typeof bindings.kept === 'object' ? bindings.kept : {};
    var given = function (id) { return Object.prototype.hasOwnProperty.call(kept, id) ? { id: id, type: 'given', value: kept[id] } : null; };
    // A wire into the theme (bindings.js 'appearance#theme'): the variable's or the output's choice, when it's a theme.
    var themeLink = links && links.filter(function (item) { return item && item.target === 'appearance' && item.input === 'theme'; })[0];
    var wiredTheme = themeLink && (variable(themeLink.source) || given(themeLink.source));
    if (wiredTheme && typeof wiredTheme.value === 'string' && themes[wiredTheme.value]) theme = wiredTheme.value;
    // Linux: the theme's font (since 27 Oct; one for every theme before, `fontFamily`, until appearance.js moves it):
    // an installed family, fontconfig's sans-serif, or Default, JetBrains Mono when it's there (font-list.js's
    // LINUX_DEFAULT_STACK; appearance.js says the same once it loads).
    if (window.atmosCore && typeof window.atmosCore.systemFonts === 'function') {
      var own = themes[theme] && themes[theme].custom && typeof themes[theme].font === 'string' ? themes[theme].font : null;
      var font = own !== null ? own : typeof appearance.fontFamily === 'string' ? appearance.fontFamily : '';
      var family = font.indexOf('system:') === 0 ? font.slice(7) : '';
      document.documentElement.style.setProperty('--app-font-family',
        /^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(family) ? "'" + family.replace(/'/g, "\\'") + "', sans-serif"
          : font === 'system-sans' ? 'sans-serif'
            : "'JetBrains Mono', 'JetBrainsMono Nerd Font', sans-serif");
    }
    if (!themes[theme]) return;
    // Each surface's look (appearance.js surfaceLook, worked out again there): the glass wired to it, its opacity
    // and blur as the theme has them (else its own), at the wire's level -- that far from solid -- and its colour, the
    // theme's, or a colour wired to its tint at its level. None wired: solid. (Until 22 Oct the glasses had no level
    // and a tint of their own, and the panels one between them, 'panels': Settings' now.)
    var current = themes[theme];
    var semantic = { positive: '#34d399', negative: '#f87171', neutral: '#9ca3af' };
    var hexOk = function (hex) { return typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex); };
    var rgbOf = function (hex) { return [1, 3, 5].map(function (at) { return parseInt(hex.slice(at, at + 2), 16); }); };
    var hexOf = function (triplet) { return '#' + triplet.split(',').map(function (part) { return ('0' + Number(part).toString(16)).slice(-2); }).join(''); };
    var themeHex = function (name) {
      if (name === 'surface' || name === 'ink' || name === 'panelTint') return hexOf(current[name]);
      var own = current.custom && hexOk(current[name]) ? current[name] : null;
      return own || semantic[name] || (current.scheme === 'light' ? '#6d5bd0' : (theme === 'amoled' || current.black) ? '#8b7cf6' : '#080807');
    };
    var sources = { background: 'surface', text: 'ink', tint: 'tint', positive: 'positive', negative: 'negative', neutral: 'neutral' };
    var levelOf = function (link) { return typeof link.level === 'number' && isFinite(link.level) ? Math.max(0, Math.min(100, link.level)) / 100 : 1; };
    var linkInto = function (target, input) {
      return links && links.filter(function (item) { return item && (item.target === target || (target === 'settings' && item.target === 'panels')) && item.input === input; })[0];
    };
    var look = function (target, base) {
      var glassLink = linkInto(target, 'glass');
      var own = glassLink && variable(glassLink.source);
      var out = { opacity: 1, blur: 0, colour: themeHex(base) };
      if (own && own.type === 'glass') {
        var theirs = current.custom && current.glass && current.glass[own.id] || {};
        var opacity = typeof theirs.opacity === 'number' ? theirs.opacity : own.value && typeof own.value.opacity === 'number' ? own.value.opacity : 60;
        var blur = typeof theirs.blur === 'number' ? theirs.blur : own.value && typeof own.value.blur === 'number' ? own.value.blur : 16;
        var level = levelOf(glassLink);
        out.opacity = (100 - (100 - Math.max(0, Math.min(100, opacity))) * level) / 100;
        out.blur = blur * level;
      }
      var tintLink = linkInto(target, 'tint');
      var colour = tintLink && (sources[tintLink.source] ? themeHex(sources[tintLink.source]) : (variable(tintLink.source) || {}).value);
      if (hexOk(colour)) {
        var t = levelOf(tintLink), from = rgbOf(out.colour), to = rgbOf(colour);
        out.colour = hexOf(from.map(function (a, i) { return Math.round(a + (to[i] - a) * t); }).join(','));
      }
      out.rgb = rgbOf(out.colour).join(',');
      return out;
    };
    var root = document.documentElement.style;
    var menus = look('menus', 'surface'), settings = look('settings', 'panelTint');
    root.setProperty('--ink-rgb', current.ink);
    root.setProperty('--surface-rgb', menus.rgb);
    root.setProperty('--shell-opacity', String(menus.opacity));
    root.setProperty('--shell-blur', menus.blur + 'px');
    ['taskbar'].forEach(function (surface) {
      var own = look(surface, 'surface');
      root.setProperty('--' + surface + '-rgb', own.rgb);
      root.setProperty('--' + surface + '-opacity', String(own.opacity));
      root.setProperty('--' + surface + '-blur', own.blur + 'px');
    });
    root.setProperty('--workspace-rgb', current.workspace);
    root.setProperty('--panel-tint-rgb', settings.rgb);
    root.setProperty('--default-panel-opacity', String(settings.opacity));
    root.setProperty('--default-panel-blur', settings.blur + 'px');
    ['positive', 'negative', 'neutral'].forEach(function (role) { root.setProperty('--color-' + role, themeHex(role)); });
    document.documentElement.style.colorScheme = current.scheme;
    document.documentElement.dataset.appScheme = current.scheme;
    // A copy of AMOLED Black is drawn as it is (appearance.js).
    document.documentElement.dataset.appTheme = current.black ? 'amoled' : theme;
  } catch (error) { /* use the CSS defaults when saved state is unavailable */ }
})();
