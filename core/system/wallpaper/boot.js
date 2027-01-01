import { registerBootHook } from 'atmos-core/boot/boot-registry.js';
import { provideCapability } from 'atmos-core/plugins/renderer-capabilities.js';
import { registerSurface } from 'atmos-core/desktop/surface-registry.js';
import { registerContextMenuItem } from 'atmos-core/shared/context-menu-registry.js';
import { wallpaperApi, initialize, mount, nextWallpaper, setState, setWallpaper, useFromMain } from './engine.js';
import { wallpaperState } from './persist.js';
import { ADJUSTMENTS } from './adjustments.js';
import { mountWallpaperInteraction } from './interaction.js';
import { watchLockLook } from '../lock/lock-look.js';
import { watchLook, watchTone } from './tone.js';

const styleUrl = new URL('./styles.css', import.meta.url).href;
const icon = '<svg class="ctx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Asked and set by the main process: a file input opens only in a page just clicked or typed in, and the launcher is
// another window.
const chooseWallpaper = () => { window.atmosCore?.wallpaper?.choose?.().catch(error => console.warn('[wallpaper] not set:', error.message)); };

registerBootHook('wallpaper', {
  order: -100,
  async run(context) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = styleUrl;
    document.head.appendChild(link);
    context.onCleanup(() => link.remove());
    await mountWallpaperInteraction(context);

    context.onCleanup(registerSurface('wallpaper', {
      layer: 'workspace-background',
      mount,
    }));
    context.onCleanup(provideCapability('visual.wallpaper', wallpaperApi, { owner: 'wallpaper' }));
    context.onCleanup(registerContextMenuItem('wallpaper.choose', {
      order: -100,
      label: 'Wallpaper…',
      icon,
      run: chooseWallpaper,
    }));

    await initialize();
    // The lock screen shows it, in the theme's colours (lock-look.js).
    watchLockLook(context);
    watchTone(context);
    watchLook(context);

    // Set as Wallpaper in Atmos Files and Atmos Browser: what the main
    // process read or remembered, made the wallpaper here, and the answer back.
    const offApply = window.atmosCore?.wallpaper?.onApply?.((id, reply) => {
      useFromMain(reply).then(
        () => window.atmosCore.wallpaper.applied(id, null),
        error => { console.warn('[wallpaper] not set:', error.message); return window.atmosCore.wallpaper.applied(id, error.message.replace(/^wallpaper: /, '')); },
      ).catch(() => {});
    });
    if (offApply) context.onCleanup(offApply);

    // rev/wallpaper choose, next (the next image in the current one's
    // folder) and paste (the copied image), from Atmos's command bar
    // (command-bar.js), which shows what `said` resolves to. Ctrl+Shift+V
    // pasted until 0.22; it is "paste as plain text" in fields and pages.
    context.listen(window, 'atmos:wallpaper', event => {
      if (event.detail?.action === 'choose') { chooseWallpaper(); return; }
      if (event.detail?.action === 'adjust') {
        // `wallpaper blur 30` / `blur +10` (command-list.js): kept within its range, as its slider is.
        const adjustment = ADJUSTMENTS.find(item => item.input === event.detail.input);
        const amount = Number(event.detail.amount);
        if (!adjustment || !Number.isFinite(amount)) { event.detail.said = 'The wallpaper has no such adjustment.'; return; }
        let value = Math.round(/^[+-]/.test(String(event.detail.amount)) ? Number(wallpaperState[adjustment.key]) + amount : amount);
        // Hue is a wheel: past 180° it comes round from −180°. The rest stop at their ends.
        if (adjustment.input === 'hue') value = ((((value + 180) % 360) + 360) % 360) - 180;
        value = Math.min(adjustment.max, Math.max(adjustment.min, value));
        setState({ [adjustment.key]: value });
        // What it is now (said back by the bar's runTyped), so "+1000" reads as where it landed.
        event.detail.now = `${adjustment.label} is now ${value}${adjustment.shown}${value === adjustment.max || value === adjustment.min ? ` (its ${value === adjustment.max ? 'most' : 'least'})` : ''}`;
        return;
      }
      if (event.detail?.action === 'next') { event.detail.said = nextWallpaper().catch(error => error.message); return; }
      event.detail.said = pasteWallpaper();
    });
    /** The clipboard's picture as the wallpaper: null, or why not. */
    async function pasteWallpaper() {
      try {
        // Read only with the keyboard here, which the launcher's window is only now giving back.
        if (!document.hasFocus()) await new Promise(resolve => { window.addEventListener('focus', resolve, { once: true }); setTimeout(resolve, 1000); });
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const type = item.types.find(value => value.startsWith('image/'));
          if (!type) continue;
          await setWallpaper(new File([await item.getType(type)], 'pasted-wallpaper', { type }));
          return null;
        }
        return 'There\u2019s no picture on the clipboard.';
      } catch (error) {
        console.warn('[wallpaper] clipboard image could not be applied:', error.message);
        return 'That picture couldn\u2019t be used.';
      }
    }
  },
});
