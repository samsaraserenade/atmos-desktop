/**
 * A drive in the preview panel (21 Dec 2026): how full it is, and the few
 * things on it nothing would miss (files-clean.cjs), each a row held down
 * to clear it: the hold is the asking, let go and nothing happens. What's
 * cleared drains out of its row and the bar into what's free, in one
 * movement. Under them, your biggest folders, only to open, and on the
 * system's drive what Files shows and indexes of it, and the apps installed.
 *
 *   const cleanup = createCleanup({ api, path, onFolder(path), onApp(app), onAppMenu(app, event), onCleared(), say(text),
 *                                   switches() → [{ label, checked, run(on) }] });
 *   cleanup.element, cleanup.close(), cleanup.drawSwitches() (one of them changed)
 */
import { UI } from './icons.js';
import * as M from './model.js';

const HOLD_MS = { trash: 1100, packages: 700, downloads: 700 }; // the Trash is for good: longer
const DRAIN_MS = 900;
const WATCH_MS = 1500, AWAY_MS = 5 * 60 * 1000;
const ROWS = {
  trash: { title: 'Trash', sub: item => M.countLabel(item.count), hint: 'Hold to empty' },
  packages: { title: 'Old packages', sub: () => 'Asks for your password', hint: 'Hold to clear' },
  downloads: { title: 'Download caches', sub: item => item.names.join(', '), hint: 'Hold to clear' },
};
const seen = new Map(); // a drive's last answer: shown at once the next time, then looked at again

const make = (tag, className, text = '') => { const element = document.createElement(tag); element.className = className; element.textContent = text; return element; };

export function createCleanup({ api, path, onFolder, onApp, onAppMenu, onCleared = () => {}, say = () => {}, switches = () => [] }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const element = make('div', 'files-clean');
  const free = make('span', 'files-clean-free'), of = make('span', 'files-clean-of');
  const figure = make('div', 'files-clean-figure');
  const bar = make('div', 'files-clean-bar'), list = make('div', 'files-clean-rows'), folders = make('div', 'files-clean-folders'), shows = make('div', 'files-clean-switches');
  figure.append(free, of);
  element.append(figure, bar, list, folders, shows);
  const rows = new Map(); // id -> { element, size, part, item, busy }
  let now = null;         // what's shown: { space, items, folders }
  let closed = false, looking = null, lookedAt = 0, moving = false, watching = 0;

  const width = bytes => `${(bytes / now.space.total * 100).toFixed(3)}%`;
  function drawSpace(space) {
    free.textContent = M.formatSize(space.free);
    const clearable = [...rows.values()].reduce((sum, row) => sum + row.left, 0);
    used.style.width = width(Math.max(0, space.total - space.free - clearable));
  }
  const used = make('i', 'files-clean-used');
  bar.append(used);

  function addRow(item) {
    const about = ROWS[item.id];
    const button = make('button', 'files-clean-row');
    button.type = 'button';
    const fill = make('i', 'files-clean-fill'), text = make('span', 'files-clean-text');
    const size = make('span', 'files-clean-size', M.formatSize(item.bytes)), done = make('span', 'files-clean-done');
    done.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    text.append(make('b', '', about.title), make('small', '', about.sub(item)));
    button.append(fill, text, size, make('span', 'files-clean-hint', about.hint), done);
    button.setAttribute('aria-label', `${about.title}, ${M.formatSize(item.bytes)}. ${about.hint}`);
    const part = make('i', 'files-clean-part');
    const row = { element: button, size, part, item, left: item.bytes, busy: false, away: 0 };
    part.style.width = width(item.bytes);
    const light = on => part.classList.toggle('is-lit', on);
    button.addEventListener('pointerenter', () => light(true));
    button.addEventListener('focus', () => light(true));
    button.addEventListener('blur', () => { light(false); letGo(); });

    // Held: the fill crosses the row, and at its end it's done. Let go before: it runs back.
    const hold = fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: HOLD_MS[item.id], fill: 'both' });
    hold.pause();
    let held = false;
    const press = () => { if (row.busy || moving) return; held = true; button.classList.add('is-held'); hold.updatePlaybackRate(1); hold.play(); };
    function letGo() {
      if (!held) return;
      held = false;
      button.classList.remove('is-held');
      if (hold.currentTime > 0) { hold.updatePlaybackRate(-4); hold.play(); }
    }
    hold.addEventListener('finish', () => { if (held && hold.playbackRate > 0) { held = false; button.classList.remove('is-held'); void clear(row); } });
    row.reset = () => { hold.cancel(); hold.pause(); };
    button.addEventListener('pointerdown', event => { if (event.button === 0) { button.setPointerCapture(event.pointerId); press(); } });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, letGo);
    button.addEventListener('pointerleave', () => { light(false); letGo(); });
    button.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) press();
    });
    button.addEventListener('keyup', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); letGo(); } });
    rows.set(item.id, row);
    bar.append(part);
    list.append(button);
  }

  async function clear(row) {
    row.busy = true;
    row.element.classList.add('is-busy');
    let result = null;
    try { result = await api.clean(path, row.item.id); } catch (error) { say(M.errorText(error.code)); }
    if (closed) return;
    if (result?.failed) say('Some of it couldn’t be cleared');
    if (result?.terminal) {
      row.away = Date.now();
      row.element.querySelector('small').textContent = 'In the Terminal';
      row.busy = false;
      row.element.classList.remove('is-busy');
      row.reset();
      clearTimeout(watching);
      watch(row, row.item.bytes);
      return;
    }
    await look(true);
    row.busy = false;
    row.element.classList.remove('is-busy');
    row.reset();
    if (result) onCleared();
  }

  /** A row being cleared in the Terminal: looked at every so often until it's smaller, whichever window is in front. */
  function watch(row, before) {
    watching = setTimeout(async () => {
      await look();
      if (closed || !row.away) return;
      if (rows.get(row.item.id) === row && row.item.bytes >= before && Date.now() - row.away < AWAY_MS) { watch(row, before); return; }
      row.away = 0;
      if (now) draw();
      onCleared();
    }, WATCH_MS);
  }

  /** From what's shown to `next`: what went drains into what's free; its row ticks and folds away. */
  async function settle(next) {
    const gone = [...rows.values()].map(row => ({ row, from: row.left, to: next.items.find(item => item.id === row.item.id)?.bytes ?? 0 })).filter(({ from, to }) => to < from);
    const freeFrom = now.space.free;
    now = next;
    if (gone.length && !calm) {
      moving = true;
      const started = performance.now();
      await new Promise(done => {
        const step = time => {
          const t = Math.min(1, Math.max(0, (time - started) / DRAIN_MS)), eased = 1 - (1 - t) ** 3;
          for (const { row, from, to } of gone) {
            row.left = from + (to - from) * eased;
            row.size.textContent = M.formatSize(Math.round(row.left));
            row.part.style.width = width(row.left);
          }
          drawSpace({ total: next.space.total, free: Math.round(freeFrom + (next.space.free - freeFrom) * eased) });
          if (t < 1 && !closed) requestAnimationFrame(step); else done();
        };
        requestAnimationFrame(step);
      });
      await Promise.all(gone.filter(({ row }) => !next.items.some(item => item.id === row.item.id)).map(async ({ row }) => {
        row.element.classList.add('is-done');
        await new Promise(done => { setTimeout(done, 520); });
        await row.element.animate([{ height: `${row.element.offsetHeight}px`, opacity: 1 }, { height: 0, opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' }).finished.catch(() => {});
      }));
      moving = false;
    }
    draw();
  }

  function draw() {
    if (closed) return;
    of.textContent = `free of ${M.formatSize(now.space.total)}`;
    for (const [id, row] of rows) if (!now.items.some(item => item.id === id)) { row.element.remove(); row.part.remove(); rows.delete(id); }
    for (const item of now.items) {
      const row = rows.get(item.id);
      if (!row) { addRow(item); continue; }
      row.item = item;
      row.left = item.bytes;
      row.size.textContent = M.formatSize(item.bytes);
      row.part.style.width = width(item.bytes);
      if (!row.busy && !row.away) row.element.querySelector('small').textContent = ROWS[item.id].sub(item);
    }
    list.querySelector('.files-clean-none')?.remove();
    if (!rows.size) { const none = make('div', 'files-clean-none'); none.innerHTML = UI.check || ''; none.append('Nothing to clear'); list.append(none); }
    drawSpace(now.space);
    folders.replaceChildren();
    if (!now.folders.length) return;
    folders.append(make('div', 'files-place-heading', 'Biggest folders'));
    for (const folder of now.folders) {
      const button = make('button', 'files-clean-folder');
      button.type = 'button';
      const share = make('i', '');
      share.style.width = `${(folder.total / now.folders[0].total * 100).toFixed(1)}%`;
      button.append(make('span', 'files-clean-name', M.displayOf(folder.name)), make('span', 'files-clean-size', M.formatSize(folder.total)), share);
      button.addEventListener('click', () => onFolder(folder.path));
      folders.append(button);
    }
  }

  /** Hidden files, and the file index with its options (files-app.js driveSwitches). */
  function drawSwitches() {
    if (closed || path !== '/') return;
    const had = shows.contains(document.activeElement) ? document.activeElement.parentElement.textContent : null;
    shows.replaceChildren(make('div', 'files-place-heading', 'Files'), ...switches().map(({ label, checked, run }) => {
      const line = make('label', 'files-clean-switch', label), box = make('input', 'ctx-control-toggle');
      box.type = 'checkbox';
      box.checked = checked;
      box.addEventListener('change', () => run(box.checked));
      line.append(box);
      return line;
    }));
    [...shows.querySelectorAll('label')].find(line => line.textContent === had)?.querySelector('input').focus();
  }

  /** Every app installed (their desktop entries), a click to open. */
  async function drawApps() {
    let apps;
    try { apps = await api.apps(); } catch { return; }
    if (closed || !apps.length) return;
    const section = make('div', 'files-clean-apps'), grid = make('div', 'files-clean-grid');
    for (const app of apps) {
      const button = make('button', 'files-clean-folder files-clean-app');
      button.type = 'button';
      button.title = app.generic ? `${app.name} \u00b7 ${app.generic}` : app.name;
      if (typeof app.icon === 'string' && app.icon.startsWith('data:image/')) button.append(Object.assign(new Image(), { src: app.icon, alt: '', draggable: false }));
      else button.innerHTML = UI.apps;
      button.append(make('span', 'files-clean-name', app.name));
      button.addEventListener('click', () => onApp(app));
      button.addEventListener('contextmenu', event => onAppMenu(app, event));
      grid.append(button);
    }
    section.append(make('div', 'files-place-heading', 'Applications'), grid);
    element.append(section);
  }

  /** Looked at again; `fresh`: not one already on its way (something was just cleared). */
  async function look(fresh = false) {
    if (looking) { await looking; if (!fresh) return; }
    looking = (async () => {
      let next;
      try { next = await api.cleanLook(path); } catch { return; }
      if (closed || !(next?.space?.total > 0)) return;
      lookedAt = Date.now();
      seen.set(M.keyOf(path), next);
      if (now) await settle(next); else { now = next; draw(); }
    })();
    try { await looking; } finally { looking = null; }
  }
  const back = () => { if (Date.now() - lookedAt > 1500 && ![...rows.values()].some(row => row.busy)) void look(); };
  window.addEventListener('focus', back);

  now = seen.get(M.keyOf(path)) || null;
  if (now) draw();
  void look();
  drawSwitches();
  if (path === '/') void drawApps();
  return { element, drawSwitches, close() { closed = true; clearTimeout(watching); window.removeEventListener('focus', back); } };
}
