'use strict';
/**
 * Settings → System's Default apps: which app opens links, music, videos, pictures, text and PDFs, from gio's own
 * lists (`gio mime TYPE`), chosen for every type in the group at once (`gio mime TYPE APP`, ~/.config/mimeapps.list).
 * Only an app gio lists for that group can be chosen, and never one that would run what it opens.
 */

const GIO = '/usr/bin/gio';

const GROUPS = Object.freeze([
  { id: 'web', label: 'Web browser', types: ['x-scheme-handler/https', 'x-scheme-handler/http', 'text/html'] },
  { id: 'music', label: 'Music', types: ['audio/mpeg', 'audio/flac', 'audio/x-vorbis+ogg', 'audio/ogg', 'audio/x-opus+ogg', 'audio/mp4', 'audio/x-wav', 'audio/aac'] },
  { id: 'video', label: 'Videos', types: ['video/mp4', 'video/x-matroska', 'video/webm', 'video/quicktime', 'video/x-msvideo'] },
  { id: 'pictures', label: 'Pictures', types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'] },
  { id: 'text', label: 'Text', types: ['text/plain', 'text/markdown'] },
  { id: 'pdf', label: 'PDFs', types: ['application/pdf'] },
]);

const plain = (value, most = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

/** `gio mime TYPE` → { default, registered: [ids] }. */
function readGioMime(text) {
  const out = { default: null, registered: [] };
  let list = null;
  for (const line of String(text || '').split('\n').slice(0, 200)) {
    const def = /^Default application for .*?:\s*(\S+\.desktop)\s*$/.exec(line);
    if (def) { out.default = def[1]; continue; }
    if (/^Registered applications:/.test(line)) { list = out.registered; continue; }
    if (/^\S/.test(line)) { list = null; continue; }
    const id = /^\s+(\S+\.desktop)\s*$/.exec(line);
    if (id && list && !list.includes(id[1])) list.push(id[1]);
  }
  return out;
}

/**
 * `run(file, args)` → { code, stdout, stderr } (never throws);
 * `entryFor(id)` → { name } for an installed app, or null; `runsIt(id)` → whether that app runs
 * what it opens (files-open.cjs handlerRuns); `listed(id)` → whether it's in the app list (not a NoDisplay helper,
 * like Krita's six krita_png-style entries).
 */
function createDefaultApps({ run, exists, entryFor = () => null, runsIt = () => false, listed = () => true }) {
  // Every type of a group asked at once: the apps any of them lists (most-listed first), and the first type's default.
  const groupState = async group => {
    const found = await Promise.all(group.types.map(type => run(GIO, ['mime', '--', type]).then(result => (result.code === 0 ? readGioMime(result.stdout) : { default: null, registered: [] }))));
    const counts = new Map();
    for (const item of found) for (const id of item.registered.slice(0, 32)) counts.set(id, (counts.get(id) || 0) + 1);
    const set = found.map(item => item.default).find(Boolean) || null;
    // Apps from the app list; what's set now is shown even if it's a hidden helper, so the choice never lies.
    const apps = [...counts.entries()]
      .map(([id, count]) => ({ id, count, entry: entryFor(id) }))
      .filter(item => item.entry && !runsIt(item.id) && (listed(item.id) || item.id === set))
      .sort((a, b) => b.count - a.count || String(a.entry.name).localeCompare(String(b.entry.name)))
      .slice(0, 24)
      .map(item => ({ id: item.id, name: plain(item.entry.name, 60) || item.id }));
    const current = apps.some(app => app.id === set) ? set : null;
    return { id: group.id, label: group.label, apps, current, found };
  };

  return {
    async get() {
      if (!exists(GIO)) return { available: false };
      const groups = (await Promise.all(GROUPS.map(groupState))).map(({ found, ...group }) => group);
      return { available: true, groups };
    },
    async set(groupId, appId) {
      const group = GROUPS.find(item => item.id === groupId);
      if (!group || !exists(GIO)) return { error: 'Not something with a default app' };
      const state = await groupState(group);
      if (!state.apps.some(app => app.id === appId)) return { error: 'That app doesn’t open these' };
      // Every type of the group that lists it (one that doesn't keeps its own).
      for (let index = 0; index < group.types.length; index += 1) {
        if (!state.found[index].registered.includes(appId)) continue;
        const result = await run(GIO, ['mime', '--', group.types[index], appId]);
        if (result.code !== 0) return { error: plain(result.stderr, 160) || 'The default didn’t change' };
      }
      return this.get();
    },
  };
}

module.exports = { GROUPS, readGioMime, createDefaultApps };
