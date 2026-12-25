/**
 * The SDK contract: one script of SDK calls, run against the fake Atmos in
 * Node (scripts/extensions/sdk-contract.test.mjs) and against a real Atmos from a
 * developer folder (scripts/e2e/contract.cjs). Both compare what it reports
 * with expected.json beside this file, so the test kit (and the typings,
 * written from the same calls) can't drift from what Atmos does: an audio
 * state without `id`, a call the fake allows and Atmos refuses.
 *
 * It records shapes (key → type) and the values that matter, never timing.
 * `declared` says which extension it runs as:
 *   'all'   declares service:wallpaper, service:location,
 *           "notifications" and "midi"
 *   'none'  declares nothing
 * Neither declares a network host, another extension or a library.
 *
 * Plain JavaScript with no imports, so a frame can load it as it is.
 */

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A value's shape: its type, or for an object each key's type (sorted). */
function shape(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value !== 'object') return typeof value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key] === null ? 'null' : Array.isArray(value[key]) ? 'array' : typeof value[key]]));
}

/** Functions (and other members) a namespace has, sorted. */
const members = value => Object.keys(value || {}).sort();

/** What a call gave: its shape, or the error's name and whether it names what to declare. */
async function outcome(run) {
  try {
    return { ok: shape(await run()) };
  } catch (error) {
    return { error: error?.name || 'Error', saysWhatToDeclare: /declare it in extension\.json/.test(String(error?.message)) };
  }
}

/** A tiny silent WAV (a tenth of a second, 8 kHz mono). */
/** A 1×1 PNG. */
function pixelPng() {
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  return new Blob([Uint8Array.from(atob(base64), character => character.charCodeAt(0))], { type: 'image/png' });
}

export async function runContract(atmos, { declared }) {
  const all = declared === 'all';
  const report = { declared };

  // What the SDK has.
  report.sdkVersion = atmos.SDK_VERSION;
  report.api = members(atmos).filter(name => name !== 'fake');
  report.members = Object.fromEntries(['wallpaper', 'location', 'state', 'events', 'lifecycle', 'notifications', 'appearance', 'contextMenu', 'clipboard', 'panel', 'commands', 'shortcuts', 'files', 'folders', 'midi', 'nowPlaying']
    .map(name => [name, members(atmos[name])]));
  report.extension = members(atmos.extension);
  report.surface = members(atmos.surface).filter(name => typeof atmos.surface[name] !== 'function');

  // State and events: the extension's own, always allowed.
  await atmos.state.set({ a: 1 });
  await atmos.state.update({ b: 2 });
  report.state = await atmos.state.get();
  const heardEvents = [];
  const offEvent = atmos.events.on('contract-ping', payload => heardEvents.push(payload));
  await wait(150);
  await atmos.events.emit('contract-ping', { n: 1 });
  await wait(250);
  offEvent();
  report.ownEvent = heardEvents.length ? heardEvents[0] : null;
  report.emitWithPrefix = await outcome(() => atmos.events.emit('other:thing', {}));

  // Wallpaper: set, then put back what it replaced.
  // (The thumbnail is null while there is no image, as in the fake.)
  const wallpaperGet = await outcome(() => atmos.wallpaper.get());
  if (wallpaperGet.ok?.thumbnail) wallpaperGet.ok.thumbnail = 'string or null';
  report.wallpaper = { get: wallpaperGet };
  if (all) {
    report.wallpaper.setText = await outcome(() => atmos.wallpaper.set(new Blob(['<p>no</p>'], { type: 'text/html' })));
    await atmos.wallpaper.set(pixelPng());
    report.wallpaper.afterSet = (await atmos.wallpaper.get())?.canRestore;
    report.wallpaper.restore = await atmos.wallpaper.restore();
    report.wallpaper.afterRestore = (await atmos.wallpaper.get())?.canRestore;
    report.wallpaper.restoreAgain = await atmos.wallpaper.restore();
  } else {
    report.wallpaper.set = await outcome(() => atmos.wallpaper.set(pixelPng()));
    report.wallpaper.restore = await outcome(() => atmos.wallpaper.restore());
  }

  // Location: read-only; null until the user sets one.
  report.location = await outcome(() => atmos.location.get());

  // Shortcuts (1.8): read only, copies, nothing asked. What they are is
  // Atmos's own table (the fake has none unless given some).
  report.shortcuts = await outcome(() => {
    const listed = atmos.shortcuts.list();
    listed.push({ group: 'mine' });
    // (The report keeps shapes only: a wrong answer here throws, so it shows.)
    if (atmos.shortcuts.list().some(section => section?.group === 'mine')) throw new Error('not a copy');
    if (atmos.shortcuts.list('no-such-group').length !== 0) throw new Error('a group nobody has');
    return atmos.shortcuts.list('no-such-group');
  });
  report.shortcutsBadGroup = await outcome(() => atmos.shortcuts.list(42));
  // SDK 1.10: a save dialog only just after a click or key in the frame (none here), whatever is declared.
  report.filesSaveNoClick = await outcome(() => atmos.files.save({ name: 'contract.txt', type: 'text/plain', data: 'contract' }));
  report.filesSaveBad = await outcome(() => atmos.files.save({ name: 42 }));
  // SDK 1.20: an open dialog only just after a click or key, as a save; folders only for an extension declaring "folders" (neither does here).
  report.filesOpenNoClick = await outcome(() => atmos.files.open({ types: ['image/*'] }));
  report.foldersUndeclared = await outcome(() => atmos.folders.list());
  // SDK 1.11: the clipboard only just after a click or key in the frame, or a choice in its menu (none here).
  report.clipboardNoClick = await outcome(() => atmos.clipboard.writeText('contract'));
  // SDK 1.10: MIDI devices, for an extension declaring "midi" (none plugged in here); a frame has no Web MIDI of its own.
  report.midiInputs = await outcome(() => atmos.midi.inputs());
  report.midiOnMessage = await outcome(() => { const stop = atmos.midi.onMessage(() => {}); const kind = typeof stop; stop(); return kind; });

  // Notifications: whether one was shown depends on the system, not the SDK.
  report.notifications = await outcome(() => atmos.notifications.show({ title: 'Contract', silent: true }));

  // What it didn't declare: a host, another extension, a library.
  report.fetchUndeclared = await outcome(() => atmos.fetch('https://undeclared.example/'));
  report.fetchHttp = await outcome(() => atmos.fetch('http://undeclared.example/'));
  report.invokeUndeclared = await outcome(() => atmos.invoke('service:somebody', 'thing'));
  report.callUndeclared = await outcome(() => atmos.call('service:somebody', 'thing'));
  report.libraryUndeclared = await outcome(() => atmos.library('service:somebody', 'index.js'));
  // Full access (SDK 1.2): web pages are for extensions with full access declaring "web".
  report.webRefused = await outcome(() => atmos.web.open('contract', { url: 'https://example.com/' }));

  return report;
}
