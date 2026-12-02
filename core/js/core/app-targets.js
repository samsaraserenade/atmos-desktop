/**
 * js/core/app-targets.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — your open apps as targets (bindings.js): one per window class of
 * the apps' windows Hyprland has (windows:list, kind 'native'), named as
 * the taskbar names them, each taking Backdrop Shadow. Their adapter is
 * Hyprland's, by class (hyprland.lua atmosShadow, told by main.js
 * _tellShadow): the app's windows now and the ones it opens later. In the
 * Atmos session only. An app that closes goes from the targets; its links
 * stay (bindings.js), for when it's open again.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { registerTarget, isTargetId } from './bindings.js';

const _registered = new Map(); // target id -> its unregistration

function _sync(list) {
  const apps = new Map();
  for (const window of Array.isArray(list) ? list : []) {
    if (window?.kind !== 'native' || typeof window.class !== 'string') continue;
    const id = `app:${window.class}`;
    // A class with other characters isn't offered: it couldn't reach Hyprland's adapter safely.
    if (!isTargetId(id) || apps.has(id)) continue;
    const icon = typeof window.icon === 'string' && /^data:image\/(png|svg\+xml|jpeg|webp);/.test(window.icon) ? window.icon : null;
    apps.set(id, { label: String(window.app || window.class).slice(0, 80), icon });
  }
  for (const [id, unregister] of _registered) {
    if (!apps.has(id)) { unregister(); _registered.delete(id); }
  }
  for (const [id, app] of apps) {
    if (!_registered.has(id)) _registered.set(id, registerTarget(id, { label: app.label, group: 'apps', icon: app.icon, inputs: ['shadow'] }));
  }
}

const windows = window.atmosCore?.windows;
if (windows?.list && document.documentElement.dataset.session !== undefined) {
  windows.list().then(_sync, () => {});
  windows.onChange?.(_sync);
}
