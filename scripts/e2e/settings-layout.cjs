'use strict';
// Settings → System and Desktop as they're laid out: what a section says under its rows, no line under the last one
// showing, drop-downs with room for their text, and Bluetooth set up from a button. The system is a stand-in: no
// real network, device or command.
//   node scripts/e2e/settings-layout.cjs [out]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), net = require('net'), path = require('path');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'settings-layout'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('settings-layout.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-layout-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
fs.mkdirSync(path.join(runtime, 'hypr', 'E2E'), { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
// A cursor theme of yours (XCursor's layout: a cursors/ folder).
fs.mkdirSync(path.join(home, '.local', 'share', 'icons', 'E2E-Cursors', 'cursors'), { recursive: true });
fs.writeFileSync(path.join(home, '.local', 'share', 'icons', 'E2E-Cursors', 'cursors', 'left_ptr'), '');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let failed = 0;
const check = (name, ok, seen) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(seen)}`}`); };
setTimeout(() => { console.log('FAIL stalled'); process.exit(3); }, 60000).unref();

// The stand-in Hyprland: one screen, 3840×2160 at 1.25; evals recorded.
const hypr = { scale: 1.25, evals: [], refuseNext: false, cursors: [] };
const server = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/monitors') {
    socket.end(JSON.stringify([{ name: 'HDMI-A-1', description: 'GIGA-BYTE TECHNOLOGY CO. LTD. M28U', focused: true, width: 3840, height: 2160, refreshRate: 144, scale: hypr.scale, physicalWidth: 630, physicalHeight: 360 }]));
  } else if (request.startsWith('/eval ')) {
    hypr.evals.push(request.slice(6));
    const steps = /scale = (\d+)\/120 \}\)/.exec(request)?.[1];
    if (hypr.refuseNext) { hypr.refuseNext = false; socket.end('error: a refusal for the test'); return; }
    if (steps) hypr.scale = Number(steps) / 120;
    socket.end('ok');
  } else if (request.startsWith('/setcursor ')) {
    hypr.cursors.push(request.slice(11));
    socket.end('ok');
  } else {
    socket.end('unknown request');
  }
}));

(async () => {
  let app;
  try {
    await new Promise(resolve => server.listen(path.join(runtime, 'hypr', 'E2E', '.socket.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      // gsettings (the cursor) against memory and no session bus: your desktop's settings untouched.
      env: { ...Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('XCURSOR_'))), ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', GSETTINGS_BACKEND: 'memory', DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(home, 'no-bus')}` },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });

    await page.setViewportSize({ width: 1500, height: 1500 }).catch(() => {});
    await app.evaluate(({ ipcMain }) => {
      const stand = { asked: 0, bluetooth: { ok: true, available: false, missing: 'bluez' } };
      globalThis.__stand = stand;
      const answer = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn); };
      answer('mouse:get', () => ({ ok: true, speed: 100, accel: false, scroll: 100, natural: false, leftHanded: false, touchpad: false, ranges: { speed: { min: 10, max: 200 }, scroll: { min: 10, max: 300 } } }));
      const audio = { ok: true, available: true, volume: { percent: 90, muted: false } };
      answer('system:wifi:get', () => ({ ok: true, available: true, on: true, networks: [{ ssid: 'Example', signal: 80, secure: true, saved: true, inUse: true }] }));
      answer('system:bluetooth:get', () => stand.bluetooth);
      answer('system:bluetooth:set-up', () => { stand.asked += 1; return { ok: true }; });
      answer('system:speakers:get', () => ({ ...audio, outputs: [{ sink: 'a', label: 'Built-in Audio Analog Stereo', current: true }] }));
      answer('system:mic:get', () => ({ ...audio, volume: { percent: 60, muted: true }, inputs: [{ source: 'a', label: 'Built-in Audio Analog Stereo', current: true }] }));
      answer('system:updates:get', () => ({ ok: true, available: true, checked: Date.now(), count: 1, download: 15e6, packages: [{ name: 'example' }] }));
      answer('system:storage:get', () => ({ ok: true, available: true, drives: [{ target: '/', label: 'System', size: 519e9, used: 315e9, free: 204e9 }] }));
      answer('recording:get', () => ({ ok: true, installed: true, size: 'screen', bitrate: '30', limit: '10' }));
    });
    const layout = () => page.evaluate(() => {
      const shown = element => element.getClientRects().length > 0;
      const sections = [...document.querySelectorAll('#sm-pages .sm-page:not([hidden]) .sa-section')].filter(shown);
      return {
        lined: sections.filter(section => { const rows = [...section.querySelectorAll('.sa-card > *')].filter(shown); return rows.length && getComputedStyle(rows.at(-1)).borderBottomWidth !== '0px'; }).map(section => section.querySelector('.sa-heading').textContent),
        cut: [...document.querySelectorAll('#sm-pages .sm-page:not([hidden]) .sa-pick-button')].filter(button => shown(button) && button.scrollWidth > button.clientWidth).map(button => button.textContent),
        notes: sections.flatMap(section => [...section.querySelectorAll(':scope > .sm-display-note')].filter(shown).map(note => ({ text: note.textContent.slice(0, 30), left: note.getBoundingClientRect().left - section.querySelector('.sa-card').getBoundingClientRect().left, gap: note.getBoundingClientRect().top - section.querySelector('.sa-card').getBoundingClientRect().bottom }))),
        sections: sections.length,
      };
    });
    const open = async name => { await page.evaluate(async to => (await import('atmos-core/settings/settings-menu.js')).openSettingsPage(to), name); await pause(1800); };
    // System is drawn once it's shown or searched, not whenever Settings opens (23 Dec: it ran some 40 programs).
    await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('system:wifi:get'); ipcMain.handle('system:wifi:get', () => { globalThis.__stand.wifi = (globalThis.__stand.wifi || 0) + 1; return { ok: true, available: true, on: true, networks: [{ ssid: 'Example', signal: 80, secure: true, saved: true, inUse: true }] }; }); });
    await open('appearance');
    const unasked = await app.evaluate(() => globalThis.__stand.wifi || 0);
    await page.fill('#sm-search-input', 'bluetooth'); await pause(1200);
    const found = await page.evaluate(() => [...document.querySelectorAll('.ss-section')].filter(section => section.getClientRects().length).map(section => section.querySelector('.sa-heading').textContent));
    check('Appearance: System asked nothing; a search for one of its settings draws it and finds it', unasked === 0 && found.join() === 'Bluetooth' && await app.evaluate(() => globalThis.__stand.wifi) === 1, { unasked, found });
    await open('system');
    const wifiRows = await page.evaluate(() => { const rows = [...document.querySelectorAll('.ss-section')].find(section => section.querySelector('.sa-heading').textContent === 'Wi-Fi').querySelectorAll('.sa-row'); return { top: rows[0].textContent.trim(), refresh: !!rows[0].querySelector('.ss-icon[data-act="scan"]'), buttons: [...rows[1].querySelectorAll('.sa-btn')].map(button => button.textContent).join() }; });
    check('Wi-Fi: the network named once, a refresh icon, and Forget alone', wifiRows.top === 'Wi-Fi' && wifiRows.refresh && wifiRows.buttons === 'Forget', wifiRows);
    let seen = await layout();
    check('System: no line under a section\'s last row', seen.sections >= 4 && !seen.lined.length, seen);
    check('System: Updates\' note under its row, not its title', seen.notes.length === 1 && Math.abs(seen.notes[0].left) < 1 && seen.notes[0].gap >= 0 && seen.notes[0].gap < 20, seen.notes);
    check('System: every drop-down shows its text whole', !seen.cut.length, seen.cut);
    const updates = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.ss-updates .sa-row')];
      return { names: rows.map(row => row.querySelector('.sa-label').firstChild.textContent.trim()), check: !!rows[0]?.querySelector('[data-manager-action="check"]'), foot: document.querySelector('.sm-sidebar').lastElementChild.id };
    });
    check('System: Updates starts with Atmos (its version, a check), then Arch; nothing under the page list', /^Atmos \d/.test(updates.names[0]) && updates.names.at(-1) === 'Arch Linux' && updates.check && updates.foot === 'sm-nav', updates);
    const about = await page.evaluate(() => [...document.querySelectorAll('.ss-info')].map(row => `${row.querySelector('.sa-label').textContent}: ${row.querySelector('.ss-value').textContent}`));
    check('System: the drive is a row of About this PC', about.includes('Storage: 190 GB free of 483 GB'), about);
    const parted = {};
    for (const name of ['appearance', 'desktop', 'devices', 'system']) {
      await open(name);
      parted[name] = await page.evaluate(() => [...document.querySelectorAll('.sm-page-body .sa-section')].filter(section => section.getClientRects().length && !section.parentElement.closest('.sa-section')).map(section => Number(getComputedStyle(section).borderBottomWidth !== '0px')).join(''));
    }
    check('a line between a page\'s sections, none under its last', Object.values(parted).every(lines => /^1*0$/.test(lines)), parted);
    await page.screenshot({ path: path.join(out, 'system.png') });
    await page.evaluate(() => document.querySelector('.ss-info:last-child').scrollIntoView()); await pause(200);
    await page.screenshot({ path: path.join(out, 'system-end.png') });
    await open('devices');
    const devices = await layout();
    const headings = await page.evaluate(() => [...document.querySelectorAll('#sm-pages .sm-page:not([hidden]) .sa-section')].filter(section => section.getClientRects().length).map(section => section.querySelector('.sa-heading').textContent));
    check('Devices: Audio first (Output and Input in one), no line under a last row, every drop-down whole', headings[0] === 'Audio' && !headings.includes('Microphone') && !devices.lined.length && !devices.cut.length && await page.locator('.ss-audio').count() === 2 && await page.locator('[data-mute]').count() === 2, { headings, devices });
    await page.screenshot({ path: path.join(out, 'devices.png') });
    // In every section, the sliders are together and the switches after them.
    const mixed = () => page.evaluate(() => [...document.querySelectorAll('#sm-pages .sm-page:not([hidden]) .sa-section')].filter(section => {
      const kinds = [...section.querySelectorAll('.sa-row')].map(row => (row.querySelector('.sm-toggle') ? 't' : row.querySelector('.sa-slider') ? 's' : 'o')).join('');
      return /s[^s]+s|t[^t]/.test(kinds);
    }).map(section => section.querySelector('.sa-heading').textContent));
    const onDevices = await mixed();
    await open('appearance');
    const onAppearance = await mixed();
    await page.screenshot({ path: path.join(out, 'appearance.png') });
    await open('devices');
    check('Devices and Appearance: a section\'s sliders are together, its switches after them', await page.locator('.sm-mouse .sa-slider').count() === 2 && !onDevices.length && !onAppearance.length, { onDevices, onAppearance });
    check('Audio: mute is a small icon by its slider, crossed out and the slider dimmed once muted', await page.evaluate(() => { const [out, into] = document.querySelectorAll('.ss-icon[data-mute]'); return out.offsetWidth < 32 && out.ariaLabel === 'Mute output' && into.ariaLabel === 'Unmute input' && !document.querySelector('#sm-pages [title], .sm-sidebar [title]') && into.closest('.sa-row').classList.contains('is-muted'); }), null);
    const lefts = () => page.evaluate(() => ['.sa-pick-button', '.sa-slider'].map(what => [...document.querySelectorAll(`#sm-pages .sm-page:not([hidden]) ${what}`)].filter(element => element.getClientRects().length).map(element => Math.round(element.getBoundingClientRect().left))));
    const uneven = [];
    for (const width of [1500, 1250, 900, 640]) {
      await page.setViewportSize({ width, height: 1200 }); await pause(250);
      const [picks, sliders] = await lefts();
      if (!picks.length || !sliders.length || new Set([...picks, ...sliders]).size !== 1) uneven.push({ width, picks, sliders });
    }
    await page.screenshot({ path: path.join(out, 'narrow.png') });
    await page.setViewportSize({ width: 1500, height: 1500 }); await pause(250);
    check('Devices: drop-downs and sliders start on one line, at any width', !uneven.length, uneven);
    await open('system');
    const row = () => page.evaluate(() => [...document.querySelectorAll('.ss-section')].find(section => section.querySelector('.sa-heading').textContent === 'Bluetooth').querySelector('.sa-row').innerText.replace(/\s+/g, ' '));
    const before = await row();
    await page.click('[data-act="set-up"]'); await pause(300);
    const during = await row();
    check('Bluetooth: Set up asks for it once, and says where', /Not set up yet.*Set up/.test(before) && /in the Terminal/.test(during) && await app.evaluate(() => globalThis.__stand.asked) === 1, { before, during });
    await app.evaluate(() => { globalThis.__stand.bluetooth = { ok: true, available: true, on: true, devices: [] }; });
    await pause(6500);
    const after = await row();
    check('…and once it\'s there, Bluetooth is, by itself', /^\s*Bluetooth\s*Add a device/.test(after), after);
    await open('desktop');
    seen = await layout();
    await page.evaluate(() => { document.querySelector('.sm-display-shell-restart').hidden = true; });
    const lined = (await layout()).lined;
    check('Desktop: nor under Hide automatically, with the restart row after it hidden', !lined.length, lined);
    check('Desktop: no line under a section\'s last row', seen.sections >= 3 && !seen.lined.length, seen);
    check('Desktop: every drop-down shows its text whole', !seen.cut.length, seen.cut);
    await page.screenshot({ path: path.join(out, 'desktop.png') });
  } catch (error) { failed += 1; console.log('FAIL', error.stack); }
  finally { await app?.close().catch(() => {}); server.close(); }
  process.exit(failed ? 1 : 0);
})();
