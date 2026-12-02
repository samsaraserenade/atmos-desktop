# Wallpaper

System service that paints what sits behind everything in Atmos: the
wallpaper image and its effects (parallax, blur, colour), the controls on
Settings → Appearance, a copied image pasted with `rev/wallpaper paste` and
temporary visual overrides. With no image (Remove), the theme's workspace
colour shows instead. The Atmos window is always opaque: the see-through
window, its See-through mode and opacity, and the click-through that went
with it were removed in Atmos 0.24 (Wallpaper 1.2.0; videos since 1.3.0).

It's Atmos's background layer: what runs behind every panel for the whole
session.

Part of Core (`core/system/wallpaper`): Core loads it itself
(`core/js/core/system-services.js`). It is always on, and is never
installed, packaged or switched off.

- In Core's own code, use the `visual.wallpaper` renderer capability from
  `atmos-core/core/renderer-capabilities.js` (`getState`,
  `getPersistentState`, `setState`, `setWallpaper`, `setWallpaperFor`,
  `restorePrevious`, `removeWallpaper`,
  `imageKind`, `setTemporaryEffects`,
  `clearTemporaryEffects`, `subscribe`, `getThumbnail`). With no image of your own it shows none: the theme's workspace colour
  (`wallpaperRemoved`). `setState` still takes `mode: 'transparent'` and
  an `opacity`, deprecated, and changes nothing for them; `getState` says
  `mode: 'wallpaper'` and `opacity: 100`.
- From a frame, use `atmos.wallpaper` in the SDK, with
  `"invokes": ["service:wallpaper"]`. An image an extension sets is recorded
  as its own (`setWallpaperFor`, with `setBy`, `setByName` and `previous` in
  its state): what it replaced is kept (an own image as the
  `wallpaper:previous` asset), Settings → Appearance says whose it is with
  a Restore previous button, and `restorePrevious(owner)` puts it back
  (`atmos.wallpaper.restore()`). Anything the user chooses (an image,
  Remove, a paste) forgets it. `get()`'s `mode` and `opacity` are
  deprecated since SDK 1.7 (always `'wallpaper'` and 100).

A video can be the wallpaper too (MP4 or WebM, at most 4 GB: Settings'
Choose…, the menu's Set Wallpaper…, `rev/wallpaper next` through a folder).
It's never copied here: the main process remembers where it is
(`wallpaper-source.cjs`) and serves it at `atmos-wallpaper://current/<n>`;
`videoWallpaper` in the saved state says one is the wallpaper. It's drawn as
a muted, looping `<video>` inside `.wallpaper-image` (the same parallax,
colour and blur), its thumbnail (`getThumbnail`) a frame of it, and it's
paused while nobody can see it (the main process says why:
`wallpaper:visibility`; Atmos's window hidden too). `videoName()` and
`videoPlaying()` say which and whether. An extension's wallpaper replacing
a video keeps it as `previous: 'video'`; extensions themselves still set
images only. Moved or deleted, the video falls back to the image before it,
or the default.

Its adjustments (parallax, blur, saturation, vignette, brightness,
contrast, hue; `adjustments.js` says each one's range once) are inputs of
the `wallpaper` target on Settings' board (`bindings.js`, Wallpaper 1.4.0,
22 October): what you set is each one's own value, kept in its state as
before, and a variable or an extension's output wired into one decides it
while it's there. What shows (`getState`, the SDK's `atmos.wallpaper.get`)
is each input as it is, under any temporary effects.

Its saved state is version 3: version 2 (Atmos 0.23 and older) is migrated
by dropping `mode` and `opacity`. Removed stays what `wallpaperRemoved`
says; only state saved before that flag existed takes See-through at 0%,
the old Remove, as removed (`withoutSeeThrough` in `persist.js`).

This was the Background plugin. Its saved settings (`background` state
namespace) and image (`background:wallpaper` asset) are carried over on
first launch.
