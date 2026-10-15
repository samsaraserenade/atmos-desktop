import { registerBootHook } from 'atmos-core/core/boot-registry.js';
import { provideCapability } from 'atmos-core/core/renderer-capabilities.js';
import { registerSurface } from 'atmos-core/core/surface-registry.js';
import { registerContextMenuItem } from 'atmos-core/core/context-menu-registry.js';
import { wallpaperApi, initialize, mount, nextWallpaper, setWallpaper, useFromMain } from './engine.js';
import { mountWallpaperInteraction } from './interaction.js';

const styleUrl = new URL('./styles.css', import.meta.url).href;
const icon = '<svg class="ctx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function chooseWallpaper() {
  const input = document.createElement('input');
  input.type = 'file';
  // Images, and MP4 or WebM videos (played from where they are: engine.js).
  input.accept = 'image/*,video/mp4,video/webm,.mp4,.webm';
  input.addEventListener('change', () => {
    if (input.files?.[0]) setWallpaper(input.files[0]).catch(error => console.warn('[wallpaper] not set:', error.message));
  }, { once: true });
  input.click();
}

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
      label: 'Set Wallpaper…',
      icon,
      run: chooseWallpaper,
    }));

    await initialize();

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
    context.listen(window, 'atmos:wallpaper', async event => {
      if (event.detail?.action === 'choose') { chooseWallpaper(); return; }
      if (event.detail?.action === 'next') { event.detail.said = nextWallpaper().catch(error => error.message); return; }
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const type = item.types.find(value => value.startsWith('image/'));
          if (!type) continue;
          await setWallpaper(new File([await item.getType(type)], 'pasted-wallpaper', { type }));
          return;
        }
        console.warn('[wallpaper] nothing to paste: the clipboard holds no image');
      } catch (error) {
        console.warn('[wallpaper] clipboard image could not be applied:', error.message);
      }
    });
  },
});
