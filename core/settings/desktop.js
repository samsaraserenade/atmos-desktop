/**
 * Settings → Desktop: the taskbar, windows, glass, the clipboard, the screen and recording.
 */
import { escapeHtml } from '../shared/escape-html.js';
import { keysHtml, toggleHtml } from './controls.js';
import { applyTaskbarAutohide } from '../desktop/taskbar.js';
import { playNotificationSound } from '../shared/notification-sound.js';

// Settings → Desktop → Recording, in the Atmos session (7 Dec): the screen recorder's size, bitrate and limit
// (recording.cjs, read by linux/programs/atmos-record at each start). Super+Shift+R or `record` starts and stops it.
const _RECORDING_SIZES = [['1440', '1440p'], ['1080', '1080p'], ['screen', 'The screen’s own']];
// A recording stops by itself at this size (7 Dec: one left running unnoticed reached 11 GB).
// Mbit/s, each with what a minute of it takes; Auto is by size as before (8/12/30).
const _RECORDING_BITRATES = Object.freeze([['auto', 'Auto'], ['8', '8 Mbit/s · 60 MB a minute'], ['12', '12 Mbit/s · 90 MB a minute'], ['20', '20 Mbit/s · 150 MB a minute'], ['30', '30 Mbit/s · 225 MB a minute'], ['50', '50 Mbit/s · 375 MB a minute']]);
const _RECORDING_LIMITS = Object.freeze([['5', '5 GB'], ['10', '10 GB'], ['20', '20 GB'], ['off', 'No limit']]);
export async function renderRecording(host) {
  const api = window.atmosCore?.recording;
  if (!api) return;
  const state = await api.get().catch(error => ({ ok: false, error: error.message }));
  if (!host.isConnected || !state.ok) return;
  host.innerHTML = `
    <section class="sa-section sm-recording">
      <div class="sa-heading">Recording</div>
      <div class="sa-card">
        <div class="sa-row"><span class="sa-label">Size</span>
          <span class="sa-control"><select class="sa-select sm-recording-size" aria-label="Recording size">${_RECORDING_SIZES.map(([value, label]) => `<option value="${value}"${value === state.size ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Bitrate</span>
          <span class="sa-control"><select class="sa-select sm-recording-bitrate" aria-label="Recording bitrate">${_RECORDING_BITRATES.map(([value, label]) => `<option value="${value}"${value === state.bitrate ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Stop at</span>
          <span class="sa-control"><select class="sa-select sm-recording-limit" aria-label="Stop a recording at this size">${_RECORDING_LIMITS.map(([value, label]) => `<option value="${value}"${value === state.limit ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Start and stop</span>
          <span class="sa-control sm-keys">${keysHtml('Super+Shift+R')}</span></div>
      </div>
      <div class="sm-display-note sm-recording-note" role="status"${state.installed === false ? '' : ' hidden'}>${state.installed === false ? 'Needs Atmos’s session files from 2.0.10: run Atmos’s installer again' : ''}</div>
    </section>`;
  const size = host.querySelector('.sm-recording-size');
  const bitrate = host.querySelector('.sm-recording-bitrate');
  const limit = host.querySelector('.sm-recording-limit');
  const note = host.querySelector('.sm-recording-note');
  const save = async change => {
    const result = await api.set(change).catch(error => ({ ok: false, error: error.message }));
    if (!result.ok || state.installed !== false) {
      note.hidden = result.ok;
      note.classList.toggle('is-error', !result.ok);
      note.textContent = result.ok ? '' : result.error;
    }
    if (result.ok) { state.size = result.size; state.bitrate = result.bitrate; state.limit = result.limit; }
    size.value = state.size;
    bitrate.value = state.bitrate;
    limit.value = state.limit;
  };
  limit.addEventListener('change', () => { void save({ limit: limit.value }); });
  size.addEventListener('change', () => { void save({ size: size.value }); });
  bitrate.addEventListener('change', () => { void save({ bitrate: bitrate.value }); });
}

// Settings → Desktop → Screen, in the Atmos session on Hyprland (29 Oct; until then Appearance's Scale and Cursor):
// the whole screen's scale (display-scale.cjs: at once through Hyprland, kept for the next login; Atmos's own zoom is
// separate), one of the choices or your own. The Cursor went to Hotkeys → Mouse (17 Dec). Only what a change
// couldn't do is said, under it.
export async function renderScreen(host) {
  const here = () => host.isConnected;
  const display = window.atmosCore?.display;
  const scale = display ? await display.get().catch(() => ({ ok: false })) : { ok: false };
  if (!here()) return;
  // Not on Hyprland (or it didn't answer).
  if (!scale.ok) { host.replaceChildren(); return; }
  const rows = [];
  if (scale.ok) {
    const { current, monitor } = scale;
    // Each as what this screen really does (175% on 4K is 167%), once each.
    const real = value => Math.round(value * 100);
    const choices = scale.choices.filter((choice, index, all) => all.findIndex(other => other.steps === choice.steps) === index);
    rows.push(`<div class="sa-row sm-scale-row"><span class="sa-label">Scale</span><span class="sa-control">
      <span class="sa-segmented sm-display-scales" role="radiogroup" aria-label="Scale">${choices.map(choice => `<button type="button" role="radio"${choice.percent === current ? ' class="active"' : ''} aria-checked="${choice.percent === current}" data-percent="${choice.percent}">${real(choice.scale)}%</button>`).join('')}</span>
      <input type="number" class="sa-input sm-display-custom-value" min="${scale.custom?.min ?? 100}" max="${scale.custom?.max ?? 300}" step="1" inputmode="numeric"
        value="${real(monitor.scale)}" aria-label="Scale of your own, in percent"></span></div>`);
  }
  // Several: which is the main one (the taskbar, the launcher and games on it). The scale is that one's.
  const screens = scale.monitor.others?.length ? [scale.monitor, ...scale.monitor.others].sort((a, b) => a.name.localeCompare(b.name)) : [];
  if (screens.length) {
    rows.unshift(`<div class="sa-row"><span class="sa-label">Main screen</span><span class="sa-control">
      <select class="sa-select sm-main-screen" aria-label="Main screen">${screens.map(({ name, description }) => `<option value="${escapeHtml(name)}"${name === scale.monitor.name ? ' selected' : ''}>${escapeHtml(description ? `${description} (${name})` : name)}</option>`).join('')}</select></span></div>`);
  }
  host.innerHTML = `<section class="sa-section" data-section="screen" data-keywords="display scale">
    <div class="sa-heading">Screen</div><div class="sa-card">${rows.join('')}</div>
    <div class="sm-display-note" role="status" hidden></div></section>`;
  const note = host.querySelector('.sm-display-note');
  const say = (message, error = true) => { note.textContent = message || ''; note.hidden = !message; note.classList.toggle('is-error', !!message && error); };
  host.querySelector('.sm-main-screen')?.addEventListener('change', async event => {
    const result = await display.setMain(event.target.value);
    if (!here()) return;
    if (result.ok) { void renderScreen(host); return; }
    event.target.value = scale.monitor.name;
    say(result.error);
  });
  if (scale.ok) {
    // One of the scales, or your own (any whole percent Hyprland takes at login: display-scale.cjs).
    const choose = async percent => {
      if (percent === scale.current || percent === Math.round(scale.monitor.scale * 100)) return;
      host.querySelectorAll('[data-percent], .sm-display-custom-value').forEach(control => { control.disabled = true; });
      const result = await display.set(percent);
      if (!here()) return;
      if (result.ok) { void renderScreen(host); return; }
      host.querySelectorAll('[data-percent], .sm-display-custom-value').forEach(control => { control.disabled = false; });
      say(result.error);
    };
    host.querySelectorAll('[data-percent]').forEach(button => button.addEventListener('click', () => choose(Number(button.dataset.percent))));
    const own = host.querySelector('.sm-display-custom-value');
    const useOwn = () => {
      const percent = Math.round(Number(own.value));
      if (!Number.isFinite(percent) || percent < Number(own.min) || percent > Number(own.max)) { own.setCustomValidity(`${own.min}% to ${own.max}%`); own.reportValidity(); return; }
      own.setCustomValidity('');
      void choose(percent);
    };
    own.addEventListener('change', useOwn);
    own.addEventListener('keydown', event => { if (event.key === 'Enter') useOwn(); });
  }
}

/**
 * Settings → Desktop, in the session: the taskbar's switches (display-scale.cjs keeps them, as the scale) and the
 * clipboard history (only with the shell's windows, where its flyout is), into `host`. Appearance's picture of the
 * desktop follows them (<html>'s data-taskbar-*).
 */
export async function renderDesktopSession(host) {
  const here = () => host.isConnected;
  const display = window.atmosCore?.display;
  const state = display ? await display.get() : { ok: false };
  const keepers = await window.atmosCore?.appWindows?.keepers?.().catch(() => []) ?? [];
  if (!here() || !state.ok) return;
  host.innerHTML = `
    <section class="sa-section">
      <div class="sa-heading">Taskbar</div>
      <div class="sa-card">
      <div class="sa-row sm-display-autohide"><span class="sa-label">Hide automatically</span>
        <span class="sa-control">${toggleHtml(state.autohide === true, 'Hide the taskbar automatically')}</span></div>
      ${keepers.map(app => `<div class="sa-row sm-display-keeps" data-id="${escapeHtml(app.id)}"><span class="sa-label">Keep ${escapeHtml(app.label)} running when closed</span>
        <span class="sa-control">${toggleHtml(app.stays, `Keep ${app.label} running when closed`)}</span></div>`).join('')}
      <div class="sa-row sm-display-shell-restart" hidden><span class="sa-label">Needs a restart</span>
        <span class="sa-control"><button type="button" class="sa-btn">Restart Atmos</button></span></div>
      </div>
    </section>
    <section class="sa-section">
      <div class="sa-heading">Windows</div>
      <div class="sa-card">
      <div class="sa-row sm-display-window-grid" title="A window you drag or resize lines up as you let go, and so does the desktop. Hold Alt to leave it where it is."><span class="sa-label">Snap to grid</span>
        <span class="sa-control"><span class="sa-segmented" role="radiogroup" aria-label="Snap to grid">${[[0, 'Off'], [16, '16'], [32, '32'], [64, '64'], [128, '128']].map(([points, label]) => {
          const on = points === (state.windowGrid || 0);
          return `<button type="button" role="radio" data-window-grid="${points}" aria-checked="${on}"${on ? ' class="active"' : ''}>${label}</button>`;
        }).join('')}</span></span></div>
      </div>
    </section>
    <section class="sa-section">
      <div class="sa-heading">Notifications</div>
      <div class="sa-card">
      <div class="sa-row sm-notify-on" title="On the taskbar, when an app or extension has something to tell you. Click it to read it and again to open it, right-click it away, drag it where you like. Off, they show nothing."><span class="sa-label">Show notifications</span>
        <span class="sa-control"><button type="button" class="sa-btn sm-notify-try" title="Show one, to see where they go and drag it where you like">Try it</button>${toggleHtml(true, 'Show notifications')}</span></div>
      <div class="sa-row sm-notify-sound" title="Two soft notes with each notification, unless it asks to be silent."><span class="sa-label">Sound</span>
        <span class="sa-control">${toggleHtml(false, 'A sound with each notification')}</span></div>
      </div>
    </section>
    <section class="sa-section">
      <div class="sa-heading">Glass</div>
      <div class="sa-card">
      <div class="sa-row sm-display-edge-light" title="Windows&#39; edges catch light from the pointer, brightest where they face it. Drawn by Atmos&#39;s compositor."><span class="sa-label">Edge light</span>
        <span class="sa-control"><span class="sa-segmented" role="radiogroup" aria-label="Edge light">${[{ id: '', label: 'Off', about: 'No light on windows\' edges' }, ...(state.edgeLightStyles || [])].map(style => {
          const on = style.id === '' ? state.edgeLight !== true : state.edgeLight === true && style.id === state.edgeLightStyle;
          return `<button type="button" role="radio" data-edge-light="${escapeHtml(style.id)}" title="${escapeHtml(style.about || '')}" aria-checked="${on}"${on ? ' class="active"' : ''}>${escapeHtml(style.label)}</button>`;
        }).join('')}</span></span></div>
      </div>
    </section>
    <section class="sa-section sm-display-clipboard" hidden>
      <div class="sa-heading">Clipboard</div>
      <div class="sa-card">
      <div class="sa-row sm-clipboard-on"><span class="sa-label">History</span>
        <span class="sa-control">${toggleHtml(false, 'Clipboard history')}</span></div>
      <div class="sa-row sm-clipboard-forget"><span class="sa-label">Forget each</span>
        <span class="sa-control"><select class="sa-select" aria-label="When to forget each"></select></span></div>
      <div class="sa-row sm-clipboard-clear"><span class="sa-label">Clear history</span>
        <span class="sa-control"><button type="button" class="sa-btn">Clear</button></span></div>
      </div>
    </section>`;
  for (const row of host.querySelectorAll('.sm-display-keeps')) {
    row.querySelector('input').addEventListener('change', event => { void window.atmosCore.appWindows.setCloses(row.dataset.id, event.target.checked ? 'hide' : 'quit'); });
  }
  const autohide = host.querySelector('.sm-display-autohide input');
  autohide?.addEventListener('change', async () => {
    autohide.disabled = true;
    const result = await display.setAutohide(autohide.checked);
    if (result.ok) applyTaskbarAutohide(result.autohide);
    else autohide.checked = !autohide.checked;
    autohide.disabled = false;
  });
  // Notifications (extension-preferences.cjs): on unless switched off.
  const notificationsApi = window.atmosCore?.notifications;
  const notifyToggle = host.querySelector('.sm-notify-on input');
  const tryButton = host.querySelector('.sm-notify-try');
  const soundToggle = host.querySelector('.sm-notify-sound input');
  void notificationsApi?.state().then(state => {
    if (!notifyToggle || !here()) return;
    notifyToggle.checked = state?.enabled !== false;
    soundToggle.checked = state?.sound === true;
    tryButton.disabled = !notifyToggle.checked;
  }, () => {});
  tryButton?.addEventListener('click', () => void notificationsApi?.tryOne());
  notifyToggle?.addEventListener('change', async () => {
    notifyToggle.disabled = true;
    const result = await notificationsApi?.setEnabled(notifyToggle.checked).catch(() => null);
    if (!result?.ok) notifyToggle.checked = !notifyToggle.checked;
    notifyToggle.disabled = false;
    tryButton.disabled = !notifyToggle.checked;
  });
  soundToggle?.addEventListener('change', async () => {
    soundToggle.disabled = true;
    const result = await notificationsApi?.setSound(soundToggle.checked).catch(() => null);
    if (!result?.ok) soundToggle.checked = !soundToggle.checked;
    else if (result.sound) playNotificationSound(); // what it is, heard as it's turned on
    soundToggle.disabled = false;
  });
  const gridButtons = [...host.querySelectorAll('[data-window-grid]')];
  for (const button of gridButtons) button.addEventListener('click', async () => {
    gridButtons.forEach(item => { item.disabled = true; });
    const result = await display.setWindowGrid?.(Number(button.dataset.windowGrid));
    gridButtons.forEach(item => {
      item.disabled = false;
      if (!result?.ok) return;
      item.classList.toggle('active', item === button);
      item.setAttribute('aria-checked', String(item === button));
    });
  });
  // Edge light:
  // windows' edges lit by the pointer (the compositor's src/atmos/rim.cpp), told at once. One row since 17 Dec: Off, or one of edge-light-presets.cjs's
  // styles (Ambient, White), the switch and the style's list gone.
  const lightButtons = [...host.querySelectorAll('[data-edge-light]')];
  const pressLight = () => {
    for (const button of lightButtons) {
      const on = button.dataset.edgeLight === '' ? state.edgeLight !== true : state.edgeLight === true && button.dataset.edgeLight === state.edgeLightStyle;
      button.classList.toggle('active', on);
      button.setAttribute('aria-checked', String(on));
    }
  };
  for (const button of lightButtons) button.addEventListener('click', async () => {
    const id = button.dataset.edgeLight;
    lightButtons.forEach(item => { item.disabled = true; });
    if (id && id !== state.edgeLightStyle) {
      const styled = await display.setEdgeLightStyle?.(id);
      if (styled?.ok) state.edgeLightStyle = id;
    }
    const wanted = id !== '';
    if (wanted !== (state.edgeLight === true)) {
      const result = await display.setEdgeLight?.(wanted);
      if (result?.ok) state.edgeLight = wanted;
    }
    lightButtons.forEach(item => { item.disabled = false; });
    pressLight();
  });
  // The taskbar a window of its own, always (29 Oct: its switch cut). Restarting turns it on where it was off, and tries
  // it again where it gave way this login (shell-guard.cjs).
  host.querySelector('.sm-display-shell-restart button')?.addEventListener('click', async () => {
    await display.setShellWindows?.(true);
    void window.atmosCore?.restartAtmos?.();
  });
  if (state.shellWindows === false) host.querySelector('.sm-display-shell-restart').hidden = false;
  // It gave way this login (it stopped working): said here, with the restart that tries it again.
  // An update waiting for a log-out comes first: a restart doesn't help with that.
  void Promise.all([window.atmosCore?.updatePending?.().catch(() => null), window.atmosCore?.shellFellBack?.()]).then(([pending, why]) => {
    const restart = host?.querySelector('.sm-display-shell-restart');
    if (pending && restart) {
      restart.querySelector('.sa-label').textContent = `Log out to finish updating (${pending.why}).`;
      restart.querySelector('.sa-control').hidden = true;
      restart.hidden = false;
      return;
    }
    if (!why || !restart || state.shellWindows === false) return;
    restart.querySelector('.sa-label').textContent = `The taskbar's window stopped working (${why}).`;
    restart.hidden = false;
  }, () => {});
  // Clipboard history (Super+V): only with the shell's windows, where its flyout is.
  const clipboard = window.atmosCore?.clipboardHistory;
  void clipboard?.state().then(state => {
    const section = host?.querySelector('.sm-display-clipboard');
    if (!section || !state?.available || !here()) return;
    const on = section.querySelector('.sm-clipboard-on input');
    const clear = section.querySelector('.sm-clipboard-clear button');
    on.checked = state.on === true;
    clear.disabled = !state.on || !state.count;
    section.hidden = false;
    // How long: the main process's choices (clipboard-history.cjs).
    const forget = section.querySelector('.sm-clipboard-forget select');
    const forgetWords = { hour: 'After an hour', day: 'After a day', week: 'After a week', never: 'Never' };
    forget.innerHTML = (state.forgetChoices || []).map(value => `<option value="${escapeHtml(value)}"${value === state.forget ? ' selected' : ''}>${escapeHtml(forgetWords[value] || value)}</option>`).join('');
    section.querySelector('.sm-clipboard-forget').hidden = !forget.options.length;
    forget.addEventListener('change', () => void clipboard.setForget?.(forget.value).catch(() => {}));
    on.addEventListener('change', async () => {
      on.disabled = true;
      const result = await clipboard.setOn(on.checked).catch(() => null);
      if (!result?.ok) on.checked = !on.checked;
      clear.disabled = !on.checked;
      on.disabled = false;
    });
    clear.addEventListener('click', async () => {
      clear.disabled = true;
      await clipboard.clear().catch(() => {});
    });
  }, () => {});
}
