/**
 * The taskbar's tray (taskbar.js), its slots in order: Extensions, Settings
 * (the footer's own buttons), Network, Volume, Notifications, Clock.
 * Atmos's own: no extension adds to it.
 *
 *   Network        NetworkManager's state, on hover (Wi-Fi picking: later)
 *   Volume         its level; a click: a slider and mute; the wheel: ±5%;
 *                  each change (keys too) shown on it for a moment
 *   Notifications  a placeholder (phase 4)
 *   Clock          the time and date, the system's time zone; a click: a calendar
 */
import { inSession, inShell } from './taskbar.js';
import { escapeHtml } from './escape-html.js';
import { onEscape } from './shortcuts.js';
import { calendarMonth } from './taskbar-model.js';
import { taskbarIcon, volumeIcon, wifiIcon } from './taskbar-icons.js';

const tray = window.atmosCore?.tray || null;
const slot = name => document.querySelector(`#sidebar-footer .taskbar-tray [data-tray="${name}"]`);

// ── A popover above the tray (the volume's slider, the calendar) ───────────
let popover = null; // { element, owner }

/** Close the popover open on the taskbar, if any. */
export function closePopover() {
  if (!popover) return;
  popover.owner.setAttribute('aria-expanded', 'false');
  popover.element.remove();
  popover = null;
  window.dispatchEvent(new CustomEvent('atmos:tray-popover', { detail: { open: false } }));
}

// With the shell's windows, a popover is a flyout: a window of its own above
// the taskbar, the size of what it draws (js/shell/flyout.js), which takes
// the keyboard while it's open. The taskbar's window only asks for it.
// (The shell's taskbar window: shell.js marks it before this module loads.)
const asFlyouts = document.documentElement.dataset.surface === 'taskbar';
let flyoutOpen = null;   // { owner, key }
let flyoutClosed = null; // { owner, key, at }: one just closed (a click on its button closes, never reopens)
const sameAs = (entry, owner, key) => !!entry && (entry.owner === owner || (key !== null && entry.key === key));
if (asFlyouts) {
  window.atmosCore?.shellLink?.onMessage((topic, payload) => {
    if (topic !== 'flyout' || payload?.type !== 'hide' || !flyoutOpen) return;
    flyoutOpen.owner.setAttribute('aria-expanded', 'false');
    flyoutClosed = { ...flyoutOpen, at: performance.now() };
    flyoutOpen = null;
  });
}
function toggleFlyout(owner, { kind, data = null }, { align, key }) {
  if (sameAs(flyoutOpen, owner, key)) { void window.atmosCore?.flyout?.close('back'); return; }
  // Its button pressed as the flyout closed for it (the click took the keyboard): closed it stays.
  if (sameAs(flyoutClosed, owner, key) && performance.now() - flyoutClosed.at < 400) return;
  const rect = owner.getBoundingClientRect();
  flyoutOpen = { owner, key };
  owner.setAttribute('aria-expanded', 'true');
  void window.atmosCore?.flyout?.open({ kind, data, align, anchor: Math.round(align === 'left' ? rect.left : rect.right) });
}

/**
 * A popover above `owner`, `build` filling it; a second click on the same
 * owner (or one with the same `key`: an owner drawn again) closes it.
 * Aligned to the owner's right edge (the tray), or its left (`align:
 * 'left'`: the shell taskbar's list of an app's windows). With the shell's
 * windows, `flyout` ({ kind, data }) is asked for instead (null returned).
 */
export function openPopover(owner, build, { align = 'right', key = null, flyout = null } = {}) {
  if (asFlyouts && flyout) { toggleFlyout(owner, flyout, { align, key }); return null; }
  if (popover && (popover.owner === owner || (key !== null && popover.key === key))) { closePopover(); return null; }
  closePopover();
  const element = document.createElement('div');
  element.className = 'taskbar-popover';
  element.setAttribute('role', 'dialog');
  build(element);
  document.body.append(element);
  window.dispatchEvent(new CustomEvent('atmos:tray-popover', { detail: { open: true, element } }));
  const anchor = owner.getBoundingClientRect();
  const bar = document.getElementById('sidebar-footer').getBoundingClientRect();
  element.style.bottom = `${innerHeight - bar.top + 8}px`;
  if (align === 'left') element.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - element.offsetWidth - 8))}px`;
  else element.style.right = `${Math.max(8, innerWidth - anchor.right)}px`;
  owner.setAttribute('aria-expanded', 'true');
  popover = { element, owner, key };
  return element;
}

/** The popover open, if any: { element, owner, key }. */
export function openPopoverInfo() {
  return popover;
}

// ── Network ────────────────────────────────────────────────────────────────
function showNetwork(network) {
  const element = slot('network');
  if (!network || network.state === 'unknown') { element.hidden = true; return; }
  element.hidden = false;
  element.innerHTML = network.state === 'disconnected' ? taskbarIcon('wifiOff')
    : network.kind === 'ethernet' ? taskbarIcon('ethernet') : wifiIcon();
  element.className = `taskbar-tray-item taskbar-network${network.state === 'connected' ? '' : ' is-off'}`;
  element.title = network.state === 'connected'
    ? `${network.kind === 'ethernet' ? 'Wired' : 'Wi-Fi'}: ${network.name}${network.signal !== null ? ` · ${network.signal}%` : ''}`
    : network.state === 'connecting' ? `Connecting to ${network.name}…` : 'Not connected';
  element.setAttribute('aria-label', element.title);
}

// ── Volume ─────────────────────────────────────────────────────────────────
let volume = null; // { percent, muted }
let volumeTimer = null;

function showVolume(value, { flash = false } = {}) {
  // No volume to show (PipeWire not reachable yet): none in the tray until the
  // main process's watcher has one (volume-watch.cjs: its first reading too).
  // Once shown it stays; only a volume decides that, never the outputs.
  slot('volume').hidden = !value && !volume;
  if (!value) return;
  volume = value;
  const button = slot('volume').querySelector('button');
  button.innerHTML = `${volumeIcon(value)}<span class="taskbar-volume-flash"><span class="taskbar-volume-fill"></span><span class="taskbar-volume-value"></span></span>`;
  button.title = value.muted ? 'Volume: muted' : `Volume: ${value.percent}%`;
  button.setAttribute('aria-label', button.title);
  button.querySelector('.taskbar-volume-fill').style.width = `${value.muted ? 0 : value.percent}%`;
  button.querySelector('.taskbar-volume-value').textContent = value.muted ? 'Muted' : `${value.percent}%`;
  if (popover?.owner === button) syncSlider();
  if (flash) {
    button.classList.add('is-flashing');
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(() => button.classList.remove('is-flashing'), 1500);
  }
}

function syncSlider() {
  const range = popover?.element.querySelector('input[type="range"]');
  if (!range || !volume) return;
  if (document.activeElement !== range) range.value = String(volume.percent);
  popover.element.querySelector('.taskbar-slider-value').textContent = volume.muted ? 'Muted' : `${volume.percent}%`;
  popover.element.querySelector('[data-mute]').setAttribute('aria-pressed', String(volume.muted));
}

/**
 * The outputs to play through, in `element` (the volume's flyout or popover):
 * a row each (speakers, headphones, HDMI, a headset), the one playing ticked;
 * `choose(output)` for a click. Hidden with one output or none.
 */
export function renderOutputs(element, outputs, choose) {
  const list = Array.isArray(outputs) ? outputs : [];
  element.hidden = list.length < 2;
  element.innerHTML = element.hidden ? '' : `<div class="taskbar-menu-separator" role="separator"></div>
    <div class="taskbar-menu-label">Output</div>
    ${list.map((output, i) => `<button type="button" class="taskbar-menu-item taskbar-output" role="menuitemradio" aria-checked="${output.current === true}" data-output="${i}"
      title="${escapeHtml(output.detail ? `${output.label} · ${output.detail}` : output.label)}"><span class="taskbar-menu-tick" aria-hidden="true">${output.current ? '✓' : ''}</span><span class="taskbar-output-text"><span class="taskbar-output-label">${escapeHtml(output.label)}</span>${output.detail ? `<span class="taskbar-output-detail">${escapeHtml(output.detail)}</span>` : ''}</span></button>`).join('')}`;
  for (const button of element.querySelectorAll('[data-output]')) {
    button.addEventListener('click', () => { const output = list[Number(button.dataset.output)]; if (output && !output.current) choose(output); });
  }
}

/**
 * The volume's outputs in `element`, kept current: read now and when the
 * volume changes (another output chosen elsewhere says so too); a click plays
 * through that output, the volume then that output's (`showVolume`).
 */
export function watchOutputs(element, showVolume, isShown = () => true) {
  const tray = window.atmosCore?.tray;
  // Listing them failing (pactl missing, an answer not as expected) hides the
  // list; the slider and the tray's volume carry on without it.
  const show = list => {
    if (!isShown()) return;
    try { renderOutputs(element, list, choose); } catch (error) {
      console.warn('[tray] the outputs couldn\u2019t be shown:', error?.message);
      element.hidden = true;
      element.innerHTML = '';
    }
  };
  const read = () => { Promise.resolve().then(() => tray?.outputs?.()).then(show, () => show([])); };
  const choose = output => {
    tray?.setOutput?.(output.sink, output.port).then(result => {
      if (!result) { read(); return; }
      show(result.outputs);
      if (result.volume) showVolume(result.volume);
    }, () => read());
  };
  element.hidden = true;
  read();
  return read;
}

function setupVolume() {
  const element = slot('volume');
  element.innerHTML = '<button type="button" class="taskbar-tray-button taskbar-volume" aria-haspopup="dialog" aria-expanded="false"></button>';
  const button = element.querySelector('button');
  button.addEventListener('click', () => {
    const panel = openPopover(button, popoverEl => {
      popoverEl.classList.add('taskbar-volume-popover');
      popoverEl.innerHTML = `
        <div class="taskbar-popover-title">Volume</div>
        <div class="taskbar-slider-row">
          <button type="button" class="taskbar-mute" data-mute aria-pressed="false" title="Mute">${taskbarIcon('volumeX')}</button>
          <input type="range" min="0" max="100" step="1" aria-label="Volume">
          <span class="taskbar-slider-value"></span>
        </div>`;
      const range = popoverEl.querySelector('input');
      range.addEventListener('input', () => { void tray.setVolume(Number(range.value)).then(value => showVolume(value)); });
      popoverEl.querySelector('[data-mute]').addEventListener('click', () => { void tray.toggleMute().then(value => showVolume(value)); });
      popoverEl.insertAdjacentHTML('beforeend', '<div class="taskbar-outputs" role="group" aria-label="Output"></div>');
      watchOutputs(popoverEl.querySelector('.taskbar-outputs'), value => showVolume(value), () => popoverEl.isConnected);
    }, { flyout: { kind: 'volume' } });
    if (panel) { syncSlider(); panel.querySelector('input')?.focus(); }
  });
  // The wheel over the icon: 5% a notch.
  button.addEventListener('wheel', event => {
    event.preventDefault();
    if (!volume) return;
    const next = Math.max(0, Math.min(100, volume.percent + (event.deltaY < 0 ? 5 : -5)));
    void tray.setVolume(next).then(value => showVolume(value, { flash: true }));
  }, { passive: false });
  void tray.volume().then(value => showVolume(value));
  // Any change (the keys, the slider, another program) shown on it for a moment;
  // the first reading (PipeWire up after the look above) only shows it.
  window.atmosCore?.onVolumeChange?.(value => showVolume(value, { flash: value?.first !== true }));
}

// ── Notifications (phase 4) ────────────────────────────────────────────────
function setupNotifications() {
  const element = slot('notifications');
  element.innerHTML = taskbarIcon('bell');
  element.className = 'taskbar-tray-item taskbar-notifications';
  element.title = 'Notifications: coming in a later version';
  element.setAttribute('aria-label', element.title);
}

// ── Clock and calendar ─────────────────────────────────────────────────────
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

/** A month's calendar in `element` (the taskbar's popover, or its flyout window). */
export function renderCalendar(element, shown) {
  const { days, weekdays } = calendarMonth(shown.year, shown.month, new Date());
  element.innerHTML = `
    <div class="taskbar-calendar-head">
      <button type="button" data-step="-1" aria-label="Previous month">‹</button>
      <span>${escapeHtml(monthFormat.format(new Date(shown.year, shown.month, 1)))}</span>
      <button type="button" data-step="1" aria-label="Next month">›</button>
    </div>
    <div class="taskbar-calendar-grid" role="grid">
      ${weekdays.map(day => `<span class="taskbar-calendar-weekday">${escapeHtml(day)}</span>`).join('')}
      ${days.map(day => `<span class="taskbar-calendar-day${day.inMonth ? '' : ' is-other'}${day.today ? ' is-today' : ''}">${day.date}</span>`).join('')}
    </div>`;
  element.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => {
    const next = new Date(shown.year, shown.month + Number(button.dataset.step), 1);
    renderCalendar(element, { year: next.getFullYear(), month: next.getMonth() });
  }));
}

function setupClock() {
  const element = slot('clock');
  element.innerHTML = '<button type="button" class="taskbar-tray-button taskbar-clock" aria-haspopup="dialog" aria-expanded="false"><span class="taskbar-clock-time"></span><span class="taskbar-clock-date"></span></button>';
  const button = element.querySelector('button');
  const tick = () => {
    const now = new Date();
    button.querySelector('.taskbar-clock-time').textContent = timeFormat.format(now);
    button.querySelector('.taskbar-clock-date').textContent = dateFormat.format(now);
    button.title = longDate.format(now);
    // The next minute, on the minute.
    setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
  };
  tick();
  button.addEventListener('click', () => {
    openPopover(button, popoverEl => {
      popoverEl.classList.add('taskbar-calendar');
      const now = new Date();
      renderCalendar(popoverEl, { year: now.getFullYear(), month: now.getMonth() });
    }, { flyout: { kind: 'calendar' } });
  });
}

let started = false;
/** The tray in a taskbar: this page's own (the session without the shell's windows), or the shell's taskbar window's (js/shell/taskbar.js). */
export function startTray() {
  if (started || !tray) return;
  started = true;
  setupNetwork();
  setupVolume();
  setupNotifications();
  setupClock();
  onEscape({ priority: 95, isOpen: () => !!popover, close: closePopover });
  document.addEventListener('pointerdown', event => {
    if (!popover || popover.element.contains(event.target) || popover.owner.contains(event.target)) return;
    if (popover.key !== null && event.target.closest?.(`[data-popover-key="${CSS.escape(popover.key)}"]`)) return;
    closePopover();
  }, true);
}
if (inSession && !inShell) startTray();

function setupNetwork() {
  void tray.network().then(showNetwork);
  tray.onNetwork(showNetwork);
}
