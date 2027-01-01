/**
 * Settings → System,
 * in the Atmos session: Wi-Fi, Bluetooth, power
 * (the battery, the screen's brightness, the power mode), and (19 Dec) default apps,
 * storage and About this PC, and updates: Atmos's and Arch's. Each section only
 * where there's something to set: no Wi-Fi card, no Wi-Fi section; no
 * battery, no battery row. What's done goes through the main process
 * (system-settings.cjs: the system's own services); what it couldn't do is
 * said under the section, as the other pages say it.
 *
 * Kept current while the page shows (Wi-Fi and Bluetooth every few seconds,
 * power every half minute), never while a password is being typed.
 */
import { escapeHtml } from '../shared/escape-html.js';
import { mountAtmos } from './atmos.js';

const ICONS = {
  speaker: muted => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>${muted ? '<path d="m16 9.5 5 5m0-5-5 5"/>' : '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.5a8 8 0 0 1 0 11"/>'}</svg>`,
  mic: muted => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>${muted ? '<path d="M4 4l16 16"/>' : ''}</svg>`,
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
};

/** Signal as four bars, as many lit as it's strong (white ink, the rest faint). */
function bars(signal) {
  const lit = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
  return `<svg class="ss-bars" viewBox="0 0 16 12" aria-label="Signal ${signal}%">${[0, 1, 2, 3].map(index => `<rect x="${index * 4.2}" y="${9 - index * 3}" width="2.6" height="${3 + index * 3}" rx="0.6" opacity="${index < lit ? 1 : 0.22}"/>`).join('')}</svg>`;
}
const toggle = (checked, label, data) => `<label class="sm-toggle"><input type="checkbox" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}" ${data}><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label>`;
const button = (label, data, { disabled = false } = {}) => `<button type="button" class="sa-btn" ${data}${disabled ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
const minutesText = minutes => (minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`);

/**
 * One section: its heading, a card, a note under it. `show(markup, quiet)` fills the card (`quiet`, looked at again on its
 * own: only if it says something new, so a click or the keyboard in it isn't lost); `say(text, error)` the note.
 */
function section(host, { title, keywords }) {
  const element = document.createElement('section');
  element.className = 'sa-section ss-section';
  element.dataset.keywords = keywords;
  element.innerHTML = `<div class="sa-heading">${escapeHtml(title)}</div><div class="sa-card"></div><div class="sm-display-note" role="status" hidden></div>`;
  host.append(element);
  const card = element.querySelector('.sa-card');
  const note = element.querySelector('.sm-display-note');
  const say = (text, error = true) => { note.textContent = text || ''; note.hidden = !text; note.classList.toggle('is-error', !!text && error); };
  let shown = null;
  const show = (markup, quiet = false) => { if (quiet && markup === shown) return; shown = markup; card.innerHTML = markup; };
  return { element, card, show, say };
}

const MISSING = {
  bluez: 'Not set up yet',
  'bluetooth-service': 'Its service isn’t running',
  networkmanager: 'Wi-Fi is set through NetworkManager, which isn’t installed',
  'networkmanager-running': 'NetworkManager isn’t running: <code>sudo systemctl enable --now NetworkManager</code>',
};

// ── Wi-Fi ───────────────────────────────────────────────────────────────────
async function wifiSection(host, api, keep) {
  let state = await api.get().catch(error => ({ ok: false, error: error.message }));
  if (!state.available && state.missing !== 'networkmanager' && state.missing !== 'networkmanager-running') return; // no Wi-Fi here
  const { element, card, show, say } = section(host, { title: 'Wi-Fi', keywords: 'wifi wi-fi wireless network internet password' });
  let busy = null;    // { ssid, what } while something's being done
  let asking = null;  // the network whose password is being typed
  const draw = quiet => {
    if (!state.available) { show(`<div class="sa-row"><span class="sa-label">Wi-Fi<small>${MISSING[state.missing] || ''}</small></span></div>`, quiet); return; }
    const current = state.networks.find(network => network.inUse);
    const rows = [`<div class="sa-row"><span class="sa-label">Wi-Fi<small>${state.on ? (current ? `Connected to ${escapeHtml(current.ssid)}` : 'Not connected') : 'Off'}</small></span>
      <span class="sa-control">${state.on ? button(busy?.what === 'scan' ? 'Looking…' : 'Look for networks', 'data-act="scan"', { disabled: !!busy }) : ''}${toggle(state.on, 'Wi-Fi', 'data-act="power"')}</span></div>`];
    if (state.on) {
      for (const network of state.networks) {
        const ssid = escapeHtml(network.ssid);
        const doing = busy?.ssid === network.ssid ? busy.what : null;
        const facts = [network.inUse ? 'Connected' : network.saved ? 'Saved' : '', network.enterprise ? 'Work or school sign-in' : ''].filter(Boolean).join(' · ');
        const actions = doing ? `<span class="ss-doing">${doing}</span>`
          : network.inUse ? `${button('Disconnect', `data-act="disconnect"`, { disabled: !!busy })}${button('Forget', `data-act="forget" data-ssid="${ssid}"`, { disabled: !!busy })}`
            : `${network.saved ? button('Forget', `data-act="forget" data-ssid="${ssid}"`, { disabled: !!busy }) : ''}${network.enterprise ? '' : button('Connect', `data-act="connect" data-ssid="${ssid}"`, { disabled: !!busy })}`;
        rows.push(`<div class="sa-row ss-network${network.inUse ? ' is-current' : ''}" data-ssid="${ssid}"><span class="sa-label"><span class="ss-name">${bars(network.signal)}${network.secure ? `<span class="ss-lock" title="Needs a password">${ICONS.lock}</span>` : ''}<span>${ssid}</span></span><small>${facts}</small></span>
          <span class="sa-control">${actions}</span></div>`);
        if (asking === network.ssid) {
          rows.push(`<div class="sa-row ss-password"><span class="sa-label"><small>Password for ${ssid}</small></span><span class="sa-control">
            <input type="password" class="sa-input ss-password-input" autocomplete="off" spellcheck="false" maxlength="63" aria-label="Password for ${ssid}">
            ${button('Show', 'data-act="reveal"')}${button('Join', `data-act="join" data-ssid="${ssid}"`)}${button('Cancel', 'data-act="cancel"')}</span></div>`);
        }
      }
      if (!state.networks.length) rows.push('<div class="sa-row"><span class="sa-label"><small>No networks found yet</small></span></div>');
    }
    show(rows.join(''), quiet);
    if (asking) card.querySelector('.ss-password-input')?.focus();
  };
  const take = result => {
    if (result.available !== undefined && result.networks) state = { ...state, ...result };
    say(result.ok === false ? result.error : '');
  };
  const run = async (ssid, what, call) => {
    busy = { ssid, what }; draw();
    const result = await call().catch(error => ({ ok: false, error: error.message }));
    busy = null;
    take(result);
    if (result.ok === false && result.needsPassword && ssid) asking = ssid;
    draw();
    return result;
  };
  const join = ssid => {
    const field = card.querySelector('.ss-password-input');
    const password = field?.value || '';
    asking = null;
    void run(ssid, 'Connecting…', () => api.connect(ssid, password));
  };
  element.addEventListener('click', event => {
    const target = event.target.closest('[data-act]');
    if (!target || target.disabled || target.tagName === 'INPUT') return;
    const ssid = target.dataset.ssid;
    switch (target.dataset.act) {
      case 'scan': void run(null, 'scan', () => api.scan()); break;
      case 'disconnect': void run(state.networks.find(network => network.inUse)?.ssid, 'Disconnecting…', () => api.disconnect()); break;
      case 'forget': void run(ssid, 'Forgetting…', () => api.forget(ssid)); break;
      case 'connect': {
        const network = state.networks.find(item => item.ssid === ssid);
        if (network?.secure && !network.saved) { asking = ssid; say(''); draw(); } else void run(ssid, 'Connecting…', () => api.connect(ssid, ''));
        break;
      }
      case 'join': join(ssid); break;
      case 'cancel': asking = null; draw(); break;
      case 'reveal': { const field = card.querySelector('.ss-password-input'); if (field) { field.type = field.type === 'password' ? 'text' : 'password'; target.textContent = field.type === 'password' ? 'Show' : 'Hide'; } break; }
      default: break;
    }
  });
  element.addEventListener('change', event => {
    if (event.target.dataset.act === 'power') void run(null, 'power', () => api.setOn(event.target.checked));
  });
  element.addEventListener('keydown', event => {
    if (!event.target.classList.contains('ss-password-input')) return;
    if (event.key === 'Enter') { event.preventDefault(); join(asking); }
    if (event.key === 'Escape') { event.stopPropagation(); asking = null; draw(); }
  });
  draw();
  keep(5000, async () => {
    if (busy || asking) return;
    const fresh = await api.get().catch(() => null);
    if (fresh?.ok !== false && fresh && !busy && !asking) { state = fresh; draw(true); }
  });
}

// ── Bluetooth ───────────────────────────────────────────────────────────────
const BT_KIND = { audio: 'Audio', mouse: 'Mouse', keyboard: 'Keyboard', phone: 'Phone', gamepad: 'Controller', other: '' };
async function bluetoothSection(host, api, keep) {
  let state = await api.get().catch(error => ({ ok: false, error: error.message }));
  if (!state.available && (!MISSING[state.missing])) return; // no Bluetooth radio
  const { element, show, say } = section(host, { title: 'Bluetooth', keywords: 'bluetooth headphones earbuds mouse keyboard controller pair' });
  let busy = null;
  let settingUp = false; // its command is in the Terminal: looked for until it's here
  const draw = quiet => {
    if (!state.available) {
      show(`<div class="sa-row"><span class="sa-label">Bluetooth<small>${settingUp ? 'Setting up in the Terminal: type your password there' : MISSING[state.missing]}</small></span>
        <span class="sa-control">${button(state.missing === 'bluez' ? 'Set up' : 'Turn on', 'data-act="set-up"')}</span></div>`, quiet);
      return;
    }
    settingUp = false;
    const connected = state.devices.filter(device => device.connected);
    const rows = [`<div class="sa-row"><span class="sa-label">Bluetooth<small>${state.on ? (connected.length ? `Connected to ${escapeHtml(connected.map(device => device.name).join(', '))}` : 'On') : 'Off'}</small></span>
      <span class="sa-control">${state.on ? button(busy?.what === 'scan' ? 'Looking…' : 'Add a device', 'data-act="scan"', { disabled: !!busy }) : ''}${toggle(state.on, 'Bluetooth', 'data-act="power"')}</span></div>`];
    if (state.on) {
      for (const device of state.devices) {
        const doing = busy?.address === device.address ? busy.what : null;
        const facts = [device.connected ? 'Connected' : device.paired ? 'Paired' : 'Found', BT_KIND[device.kind], device.battery !== null ? `${device.battery}% battery` : ''].filter(Boolean).join(' · ');
        const address = escapeHtml(device.address);
        const actions = doing ? `<span class="ss-doing">${doing}</span>`
          : `${device.connected ? button('Disconnect', `data-act="disconnect" data-address="${address}"`, { disabled: !!busy }) : button(device.paired ? 'Connect' : 'Pair', `data-act="connect" data-address="${address}"`, { disabled: !!busy })}${device.paired ? button('Remove', `data-act="remove" data-address="${address}"`, { disabled: !!busy }) : ''}`;
        rows.push(`<div class="sa-row"><span class="sa-label">${escapeHtml(device.name)}<small>${facts}</small></span><span class="sa-control">${actions}</span></div>`);
      }
      if (!state.devices.length) rows.push('<div class="sa-row"><span class="sa-label"><small>No devices yet. Put one in pairing mode, then Add a device</small></span></div>');
    }
    show(rows.join(''), quiet);
  };
  const run = async (address, what, call) => {
    busy = { address, what }; draw();
    const result = await call().catch(error => ({ ok: false, error: error.message }));
    busy = null;
    if (result.devices || result.available !== undefined) state = { ...state, ...result };
    say(result.error || '');
    draw();
  };
  element.addEventListener('click', event => {
    const target = event.target.closest('button[data-act]');
    if (!target || target.disabled) return;
    const { act, address } = target.dataset;
    if (act === 'set-up') {
      void api.setUp().catch(error => ({ ok: false, error: error.message })).then(result => {
        settingUp = result.ok !== false;
        say(result.ok === false ? result.error : '');
        draw();
      });
      return;
    }
    if (act === 'scan') void run(null, 'scan', () => api.scan());
    else if (act === 'connect') void run(address, 'Connecting…', () => api.act(address, 'connect'));
    else if (act === 'disconnect') void run(address, 'Disconnecting…', () => api.act(address, 'disconnect'));
    else if (act === 'remove') void run(address, 'Removing…', () => api.act(address, 'remove'));
  });
  element.addEventListener('change', event => {
    if (event.target.dataset.act === 'power') void run(null, 'power', () => api.setOn(event.target.checked));
  });
  draw();
  keep(6000, async () => {
    if (busy || (!state.available && !settingUp)) return;
    const fresh = await api.get().catch(() => null);
    if (fresh && fresh.ok !== false && !busy && (fresh.available || MISSING[fresh.missing])) { state = fresh; draw(true); }
  });
}

// ── Audio (Settings → Devices): what sound comes out of and goes into, how loud, muted ───
/** Devices → Audio, into `host`. */
export async function renderAudio(host) {
  const { speakers, mic } = window.atmosCore?.system || {};
  const read = api => Promise.resolve(api?.get()).catch(() => null);
  const kinds = [
    { id: 'out', title: 'Output', api: speakers, list: 'outputs', key: 'sink' },
    { id: 'in', title: 'Input', api: mic, list: 'inputs', key: 'source' },
  ];
  await Promise.all(kinds.map(async kind => { kind.state = await read(kind.api); }));
  const here = kinds.filter(kind => kind.state?.available);
  if (!here.length) return;
  const { element, card, say } = section(host, { title: 'Audio', keywords: 'audio sound volume mute output speakers headphones input microphone mic recording' });
  const draw = () => {
    // What each is first, then how loud each is.
    card.innerHTML = here.map(({ id, title, list, key, state }) => `
      <div class="sa-row"><span class="sa-label">${title}</span><span class="sa-control"><select class="sa-select ss-audio" data-kind="${id}" aria-label="${title}">${state[list].map(item => `<option value="${escapeHtml(item[key])}"${item.current ? ' selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}</select></span></div>`).join('')
    + here.map(({ id, title, state }) => {
      const volume = state.volume?.percent ?? 100, muted = state.volume?.muted === true;
      const said = `${muted ? 'Unmute' : 'Mute'} ${title.toLowerCase()}`;
      return `
      <div class="sa-row${muted ? ' is-muted' : ''}"><span class="sa-label">${title} volume</span><span class="sa-control"><button type="button" class="ss-mute" data-mute="${id}" aria-label="${said}" title="${said}">${ICONS[id === 'in' ? 'mic' : 'speaker'](muted)}</button><span class="sa-slider"><input type="range" class="crange ss-audio-volume" data-kind="${id}" min="0" max="100" step="1" value="${volume}" aria-label="${title} volume"><output>${volume}%</output></span></span></div>`;
    }).join('');
  };
  const act = async (id, what) => {
    const kind = here.find(each => each.id === id);
    if (!kind) return;
    const result = await what(kind.api).catch(error => ({ ok: false, error: error.message }));
    if (result[kind.list]) kind.state = result;
    say(result.ok === false ? result.error : '');
    draw();
  };
  element.addEventListener('change', event => {
    const { classList, dataset, value } = event.target;
    if (classList.contains('ss-audio')) void act(dataset.kind, api => api.choose(value));
    else if (classList.contains('ss-audio-volume')) void act(dataset.kind, api => api.setVolume(Number(value)));
  });
  element.addEventListener('click', event => {
    const mute = event.target.closest('[data-mute]');
    if (mute) void act(mute.dataset.mute, api => api.toggleMute());
  });
  element.addEventListener('input', event => {
    if (event.target.classList.contains('ss-audio-volume')) event.target.nextElementSibling.textContent = `${event.target.value}%`;
  });
  draw();
}

// ── Default apps: which app opens links, music, videos, pictures, text, PDFs ─
async function defaultsSection(host, api) {
  let state = await api.get().catch(() => ({ available: false }));
  if (!state.available || !state.groups.some(group => group.apps.length)) return;
  const { element, card, say } = section(host, { title: 'Default apps', keywords: 'default apps open with browser music video pictures text pdf mime' });
  const draw = () => {
    card.innerHTML = state.groups.filter(group => group.apps.length).map(group => `
      <div class="sa-row"><span class="sa-label">${escapeHtml(group.label)}</span><span class="sa-control"><select class="sa-select ss-default" data-group="${escapeHtml(group.id)}" aria-label="${escapeHtml(group.label)}">${group.current ? '' : '<option value="" selected>None chosen</option>'}${group.apps.map(app => `<option value="${escapeHtml(app.id)}"${app.id === group.current ? ' selected' : ''}>${escapeHtml(app.name)}</option>`).join('')}</select></span></div>`).join('');
  };
  element.addEventListener('change', async event => {
    const select = event.target.closest('.ss-default');
    if (!select || !select.value) return;
    const result = await api.set(select.dataset.group, select.value).catch(error => ({ ok: false, error: error.message }));
    if (result.groups) state = result;
    say(result.ok === false ? result.error : '');
    draw();
  });
  draw();
}

// ── Storage: how full each drive is ─────────────────────────────────────────
const bytesText = bytes => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(bytes >= 1e13 ? 0 : 1)} TB` : `${Math.round(bytes / 1e9)} GB`);
async function storageSection(host, api) {
  const state = await api.get().catch(() => ({ available: false }));
  if (!state.available) return;
  const { element, card, say } = section(host, { title: 'Storage', keywords: 'storage disk drive space free full ssd' });
  card.innerHTML = state.drives.map(drive => {
    const used = drive.size ? Math.min(100, Math.round((drive.used / drive.size) * 100)) : 0;
    return `<div class="sa-row ss-drive"><span class="sa-label">${escapeHtml(drive.label)}<small>${bytesText(drive.free)} free of ${bytesText(drive.size)}${drive.target === '/' ? '' : ` · ${escapeHtml(drive.target)}`}</small></span>
      <span class="sa-control"><span class="ss-usage${used >= 90 ? ' is-full' : ''}" role="img" aria-label="${used}% used"><span style="width:${used}%"></span></span>${button('Open', `data-target="${escapeHtml(drive.target)}"`)}</span></div>`;
  }).join('');
  element.addEventListener('click', async event => {
    const open = event.target.closest('[data-target]');
    if (!open) return;
    const result = await api.open(open.dataset.target).catch(error => ({ ok: false, error: error.message }));
    say(result.ok === false ? result.error : '');
  });
}

// ── Updates: Atmos's (atmos.js), and Arch's through pacman (system-updates.cjs) ──
const sizeText = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const agoText = at => { const minutes = Math.round((Date.now() - at) / 60000); return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
async function updatesSection(host, api) {
  let state = await api?.get().catch(() => ({ available: false })) ?? { available: false };
  const { element, card, say } = section(host, { title: 'Updates', keywords: 'updates update upgrade atmos version pacman arch packages system software' });
  element.classList.add('ss-updates');
  card.innerHTML = '<div class="ss-atmos"></div>';
  mountAtmos(card.firstElementChild);
  if (!state.available) return;
  const arch = card.appendChild(card.ownerDocument.createElement('div'));
  let checking = false;
  const draw = () => {
    let summary;
    if (checking) summary = 'Checking…';
    else if (!state.checked) summary = 'Not checked yet';
    else if (state.error) summary = `Couldn’t check ${agoText(state.checked)}`;
    else if (state.stale) summary = 'Updating in the Terminal: check again when it’s done';
    else if (!state.count) summary = `Up to date · checked ${agoText(state.checked)}`;
    else summary = `${state.count} update${state.count === 1 ? '' : 's'}${state.download ? ` · ${sizeText(state.download)} to download` : ''}`;
    const may = !checking && !state.stale && state.count > 0 && !state.blocked?.length && !state.refused && !state.error;
    const names = state.count ? state.packages.map(item => item.name).join(', ') : '';
    arch.innerHTML = `<div class="sa-row"><span class="sa-label">Arch Linux<small${names ? ` title="${escapeHtml(names)}"` : ''}>${escapeHtml(summary)}</small></span>
      <span class="sa-control">${button(checking ? 'Checking…' : 'Check', 'data-updates="check"', { disabled: checking })}${may ? button('Update', 'data-updates="run"') : ''}</span></div>`;
    if (state.error) say(state.error);
    else if (state.blocked?.length) {
      const which = state.blocked.map(item => `${item.package} ${item.version.replace(/-\d+$/, '')}`).join(', ');
      say(`Updating now would break Atmos: ${which} takes away what Atmos’s compositor was built against (${state.blocked.map(item => item.needs).join(', ')}), so pacman will refuse it. Once there’s an Atmos built for it, Atmos’s installer updates both together.`);
    } else if (state.refused) say(`pacman would refuse this update: ${state.refused}`);
    else if (may) say('Update runs sudo pacman -Syu in the Terminal: you see what it does, and type your password there.', false);
    else say('');
  };
  const check = async () => {
    checking = true; draw();
    state = await api.check().catch(error => ({ ...state, error: error.message, checked: Date.now() }));
    checking = false; draw();
  };
  element.addEventListener('click', async event => {
    const target = event.target.closest('[data-updates]');
    if (!target || target.disabled) return;
    if (target.dataset.updates === 'check') { await check(); return; }
    const result = await api.run().catch(error => ({ ok: false, error: error.message }));
    if (result.ok === false) { say(result.error); return; }
    state = result; draw();
  });
  draw();
  // Checked on its own when the page opens and the last check is over an hour old (or never was).
  if (!state.checked || Date.now() - state.checked > 3600000) void check();
}

// ── About this PC ───────────────────────────────────────────────────────────
// What's fitted, not what's left after the system's share: 30.5 GiB reported is 32 GB.
const MEMORY_SIZES = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024];
const memoryText = bytes => { const gib = bytes / 2 ** 30; return MEMORY_SIZES.find(size => size >= gib * 0.97) ?? Math.round(gib); };
const uptimeText = seconds => { const days = Math.floor(seconds / 86400), hours = Math.floor((seconds % 86400) / 3600), minutes = Math.floor((seconds % 3600) / 60); return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes} min` : `${minutes} min`; };
async function aboutSection(host, api) {
  const state = await api.get().catch(() => ({ ok: false }));
  if (state.ok === false) return;
  const { card } = section(host, { title: 'About this PC', keywords: 'about pc computer specs cpu gpu graphics memory ram kernel version system info' });
  const lines = [
    ['Processor', state.cpu ? `${state.cpu}${state.threads ? ` · ${state.threads} threads` : ''}` : null],
    ['Graphics', state.gpus?.length ? state.gpus.join(', ') : null],
    ['Memory', state.memory ? `${memoryText(state.memory)} GB` : null],
    ['System', state.system],
    ['Kernel', state.kernel],
    ['On for', Number.isFinite(state.uptime) ? uptimeText(state.uptime) : null],
  ].filter(([, value]) => value);
  card.innerHTML = lines.map(([label, value]) => `<div class="sa-row ss-info"><span class="sa-label">${label}</span><span class="sa-control ss-value" title="${escapeHtml(value)}">${escapeHtml(value)}</span></div>`).join('');
}

// ── Power: the battery, the brightness, the power mode ──────────────────────
const PROFILE_LABELS = { 'power-saver': 'Power saver', balanced: 'Balanced', performance: 'Performance' };
async function powerSection(host, api, brightnessApi, keep) {
  let [power, light] = await Promise.all([
    api.get().catch(() => ({ batteries: [] })),
    brightnessApi.get().catch(() => ({ available: false })),
  ]);
  const worth = () => power.batteries?.length || light.available || power.profile;
  if (!worth()) return;
  const { element, show, say } = section(host, { title: 'Power', keywords: 'battery power brightness screen dim power mode saver performance charging' });
  const batteryText = battery => {
    const left = battery.minutes ? (battery.status === 'Charging' ? ` · ${minutesText(battery.minutes)} to full` : ` · ${minutesText(battery.minutes)} left`) : '';
    const state = { Charging: 'Charging', Discharging: 'On battery', Full: 'Full', 'Not charging': 'Plugged in, not charging' }[battery.status] || battery.status;
    return `${battery.percent ?? '?'}% · ${state}${left}`;
  };
  const draw = quiet => {
    const rows = [];
    power.batteries?.forEach((battery, index, all) => {
      rows.push(`<div class="sa-row"><span class="sa-label">${all.length > 1 ? `Battery ${index + 1}` : 'Battery'}<small>${escapeHtml(batteryText(battery))}</small></span>
        <span class="sa-control"><span class="ss-battery" aria-hidden="true"><span style="width:${battery.percent ?? 0}%"></span></span></span></div>`);
    });
    if (light.available) {
      rows.push(`<div class="sa-row"><span class="sa-label">Brightness</span><span class="sa-control"><span class="sa-slider"><input type="range" class="crange ss-brightness" min="1" max="100" step="1" value="${light.percent}" aria-label="Screen brightness"><output>${light.percent}%</output></span></span></div>`);
    }
    if (power.profile) {
      rows.push(`<div class="sa-row"><span class="sa-label">Power mode</span><span class="sa-control"><span class="sa-segmented" role="radiogroup" aria-label="Power mode">${power.profile.choices.map(name => `<button type="button" role="radio" data-profile="${name}"${name === power.profile.current ? ' class="active"' : ''} aria-checked="${name === power.profile.current}">${PROFILE_LABELS[name]}</button>`).join('')}</span></span></div>`);
    }
    show(rows.join(''), quiet);
  };
  let sliding = false;
  element.addEventListener('input', event => {
    if (!event.target.classList.contains('ss-brightness')) return;
    sliding = true;
    event.target.nextElementSibling.textContent = `${event.target.value}%`;
    // Seen as it moves (logind is quick); a step at a time, not every pixel.
    clearTimeout(element._brightnessTimer);
    element._brightnessTimer = setTimeout(() => { void brightnessApi.set(Number(event.target.value)); }, 40);
  });
  element.addEventListener('change', async event => {
    if (!event.target.classList.contains('ss-brightness')) return;
    const result = await brightnessApi.set(Number(event.target.value)).catch(error => ({ ok: false, error: error.message }));
    sliding = false;
    if (result.available) light = result;
    say(result.ok === false ? result.error : '');
  });
  element.addEventListener('click', async event => {
    const target = event.target.closest('[data-profile]');
    if (!target || target.classList.contains('active')) return;
    const result = await api.setProfile(target.dataset.profile).catch(error => ({ ok: false, error: error.message }));
    if (result.batteries) power = result;
    say(result.ok === false ? result.error : '');
    draw();
  });
  draw();
  keep(30000, async () => {
    if (sliding) return;
    [power, light] = await Promise.all([api.get().catch(() => power), brightnessApi.get().catch(() => light)]);
    if (!sliding) draw(true);
  });
}

/**
 * The page's sections into `host`. `context.onCleanup(fn)` for what to stop when Settings closes. Returns once
 * they're drawn, having said each (`onSection`); a section whose part isn't here isn't drawn at all, and with none the page says so.
 */
export async function renderSystemPage(host, context, onSection = () => {}) {
  const system = window.atmosCore?.system;
  if (!system) return;
  // Kept current while the page shows: each its own interval, paused while the page or Settings is hidden.
  const keep = (every, refresh) => {
    let going = false; // one at a time: a slow answer isn't asked for again on top
    const timer = setInterval(() => {
      if (going || !host.isConnected || host.closest('.sm-page')?.hidden || host.ownerDocument.visibilityState === 'hidden') return;
      going = true;
      Promise.resolve(refresh()).catch(() => {}).finally(() => { going = false; });
    }, every);
    context.onCleanup(() => clearInterval(timer));
  };
  // Asked all at once, and shown from the top down as each has its answer: nothing shown moves.
  const sections = [
    part => wifiSection(part, system.wifi, keep),
    part => bluetoothSection(part, system.bluetooth, keep),
    part => powerSection(part, system.power, system.brightness, keep),
    part => defaultsSection(part, system.defaults),
    part => storageSection(part, system.storage),
    part => updatesSection(part, system.updates),
    part => aboutSection(part, system.about),
  ].map(draw => {
    const part = document.createDocumentFragment();
    return { part, drawn: Promise.resolve(draw(part)).catch(error => console.warn('[settings]', error?.message || error)) };
  });
  for (const { part, drawn } of sections) { await drawn; host.append(part); onSection(); }
  if (!host.querySelector('.ss-section')) host.innerHTML = '<div class="sm-display-note">Nothing to set here on this computer</div>';
}
