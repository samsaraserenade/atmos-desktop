/**
 * A code file's history in Atmos Files' text look (21 December 2026): a thin
 * timeline, a block for each commit that changed the file, green for what it
 * added and red for what it took out (as much of each as there was, stronger
 * for a bigger change), and a last one for what's changed since.
 *
 *   drag, click, ← →   what that commit changed, in the whole file as it was
 *                      then: old lines in red over the new ones in green; the
 *                      last block: your file against its last commit
 *   the same again, Esc   the file as it was before you looked
 *
 * Only for looking (files-history.cjs reads, and never writes). It's shown in
 * a view of its own, read only: your text, its undo and your place in it stay
 * as they are under it. No timeline for a file that isn't in a repository.
 */
import { openCode } from './code-view.js';
import { mergeOf } from './line-diff.js';
import { t } from './i18n.js';

const NOW = 'now';
const KEPT = 40;        // versions remembered while the file's shown
const NOW_MS = 300;     // the last bar drawn again this long after a change

/** How strong a block is (0 to 1) for `lines` changed: 1 line is seen, 300 is full. */
export const strengthOf = lines => (lines > 0 ? Math.min(1, 0.38 + 0.62 * Math.log10(lines) / 2.5) : 0);
/** How much of a block is for what was added (0 to 1); a little of anything is seen. */
export const shareOf = (added, removed) => (!added ? 0 : !removed ? 1 : Math.min(0.8, Math.max(0.2, added / (added + removed))));

/** When, in short: "14:02" today, "3 Nov, 14:02" this year, "3 Nov 2025" before. */
export function whenLabel(when, now = new Date()) {
  const date = new Date(when);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === now.toDateString()) return time;
  const day = `${date.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? `${day}, ${time}` : `${day} ${date.getFullYear()}`;
}

/** The timeline for the code view `code` round `area`: { refresh() (the file was saved, or read again),
 * close() (the look's gone: the window's focus holds it, text and all, until then) }. */
export function openHistory({ api, path, name, look, bar, area, code }) {
  const strip = document.createElement('div');
  strip.className = 'files-history';
  strip.tabIndex = 0;
  strip.hidden = true;
  strip.setAttribute('role', 'slider');
  strip.setAttribute('aria-label', t('History'));
  bar.querySelector('.files-text-state').after(strip);
  const caption = document.createElement('span');
  caption.className = 'files-history-caption';
  const words = document.createElement('span');
  const facts = document.createElement('small');
  const [when, plus, minus] = ['', 'is-plus', 'is-minus'].map(name => { const piece = document.createElement('span'); piece.className = name; facts.append(piece); return piece; });
  caption.append(words, facts);
  // Said where the file's own details are: the panel's line under its name, or beside the name.
  const titles = bar.closest('.files-preview-head')?.querySelector('.files-preview-titles');
  if (titles) titles.append(caption); else bar.querySelector('.files-text-name').after(caption);

  let stops = [];       // the commits, oldest first, then NOW if anything's changed since
  let bars = [];
  let head = null;      // the file at the last commit
  let since = null;     // what's changed since it (mergeOf)
  let chosen = null;    // the stop shown (its id), or null: the file, as ever
  let hovered = null;
  let past = null;      // the older versions' own view: its code view
  let turn = 0, reading = 0, timer = 0;
  const versions = new Map(); // commit → its mergeOf

  const plain = text => text.replace(/\r\n/g, '\n');
  const find = id => stops.find(stop => stop.id === id);

  function draw() {
    strip.hidden = stops.length < 2;
    const atEnd = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 8;
    bars = stops.map(stop => {
      const element = document.createElement('i');
      element.style.setProperty('--share', `${Math.round(shareOf(stop.added, stop.removed) * 100)}%`);
      element.style.setProperty('--strength', strengthOf(stop.added + stop.removed).toFixed(2));
      if (stop.id === NOW) element.className = 'is-now';
      return element;
    });
    strip.replaceChildren(...bars);
    if (atEnd) strip.scrollLeft = strip.scrollWidth;
    say();
  }
  /** The words in the bar, and the bar lit: the stop under the pointer, or the one shown. */
  function say() {
    const stop = find(hovered) || find(chosen);
    words.textContent = !stop ? '' : stop.id === NOW ? t('Since the last commit') : stop.subject;
    when.textContent = stop?.when ? whenLabel(stop.when) : '';
    plus.textContent = stop?.added ? `+${stop.added.toLocaleString()}` : '';
    minus.textContent = stop?.removed ? `−${stop.removed.toLocaleString()}` : '';
    caption.title = words.textContent;
    caption.hidden = !stop;
    titles?.classList.toggle('is-telling', !!stop);
    strip.classList.toggle('is-looking', chosen !== null);
    const at = stops.findIndex(item => item.id === chosen);
    bars.forEach((element, i) => { element.classList.toggle('is-chosen', i === at); element.classList.toggle('is-hovered', stops[i].id === hovered); });
    strip.setAttribute('aria-valuemin', '1');
    strip.setAttribute('aria-valuemax', String(stops.length));
    strip.setAttribute('aria-valuenow', String((at < 0 ? stops.length - 1 : at) + 1));
    strip.setAttribute('aria-valuetext', chosen === null ? t('Now') : [words, when, plus, minus].map(piece => piece.textContent).filter(Boolean).join(', '));
  }

  /** The last bar: what's changed since the last commit, saved or not. */
  function drawNow() {
    since = head === null ? null : mergeOf(head, area.value);
    const changed = since && (since.added || since.removed);
    stops = stops.filter(stop => stop.id !== NOW);
    if (changed) stops.push({ id: NOW, added: since.added, removed: since.removed });
    if (chosen === NOW) { if (changed) past?.show(since); else leave(); }
    draw();
  }

  async function read() {
    const mine = ++reading;
    const [commits, last] = await Promise.all([api.history(path), api.historyAt(path, 'HEAD')]).catch(() => [null, null]);
    if (mine !== reading || !area.isConnected) return;
    stops = (commits || []).reverse();
    head = commits && typeof last?.text === 'string' ? plain(last.text) : null;
    if (chosen !== null && chosen !== NOW && !find(chosen)) leave();
    drawNow();
  }

  async function version(id) {
    if (versions.has(id)) return versions.get(id);
    const found = await api.historyAt(path, id).catch(() => null);
    if (!found) return null;
    const made = mergeOf(plain(found.before), plain(found.text));
    versions.set(id, made);
    if (versions.size > KEPT) versions.delete(versions.keys().next().value);
    return made;
  }

  function showPast(on) {
    code.main.hidden = on;
    for (const button of code.toggles) button.classList.toggle('is-under', on);
    if (!past) return;
    past.main.hidden = !on;
    for (const button of past.toggles) button.classList.toggle('is-under', !on);
  }
  function leave() {
    turn++;
    chosen = null;
    showPast(false);
    code.redraw();
    say();
    strip.scrollLeft = strip.scrollWidth; // back at now
  }
  async function choose(id) {
    if (id === chosen) return;
    const mine = ++turn;
    chosen = id;
    say();
    bars[stops.findIndex(stop => stop.id === id)]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const found = id === NOW ? since : await version(id);
    if (mine !== turn || !look.isConnected) return;
    if (!found) { leave(); return; }
    if (!past) {
      const old = document.createElement('textarea');
      old.className = 'files-text-area';
      old.readOnly = true;
      old.spellcheck = false;
      old.setAttribute('aria-label', t('What changed'));
      old.value = found.text;
      look.append(old);
      past = openCode({ look, area: old, bar, name, like: area.value, diff: found });
      if (!past) { old.remove(); leave(); return; }
      const place = code.scrollTop; // read while it's still shown
      showPast(true);
      past.place(place);
    } else {
      const from = code.main.hidden ? null : code.scrollTop;
      showPast(true);
      past.show(found);
      if (from !== null) past.place(from);
    }
    past.reveal();
  }

  // ── The pointer and the keys ──
  const under = event => {
    let near = null, gap = Infinity;
    bars.forEach((element, i) => { const box = element.getBoundingClientRect(); const away = Math.abs(event.clientX - (box.left + box.right) / 2); if (away < gap) { gap = away; near = stops[i].id; } });
    return near;
  };
  let dragging = false, pressed = null, moved = false;
  strip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    pressed = chosen;
    strip.setPointerCapture(event.pointerId);
    hovered = null;
    void choose(under(event));
  });
  strip.addEventListener('pointermove', event => {
    const id = under(event);
    if (dragging) { if (id !== chosen) { moved = true; void choose(id); } }
    else if (id !== hovered) { hovered = id; say(); }
  });
  const release = event => { if (!dragging) return; dragging = false; if (event.type === 'pointerup' && !moved && pressed !== null && pressed === chosen) leave(); };
  strip.addEventListener('pointerup', release);
  strip.addEventListener('pointercancel', release);
  strip.addEventListener('pointerleave', () => { hovered = null; say(); });
  strip.addEventListener('wheel', event => { if (event.deltaY && !event.deltaX) { event.preventDefault(); strip.scrollLeft += event.deltaY; } }, { passive: false });
  strip.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const at = stops.findIndex(stop => stop.id === chosen);
    const to = { ArrowLeft: at < 0 ? stops.length - 1 : at - 1, ArrowRight: at < 0 ? -1 : at + 1, Home: 0, End: stops.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (stops[to]) void choose(stops[to].id);
    else if (to >= stops.length) leave();
  });
  // Before the look's own Esc, which would close it.
  const onEscape = event => { if (event.key === 'Escape' && chosen !== null) { event.preventDefault(); event.stopPropagation(); leave(); code.focus(); } };
  look.addEventListener('keydown', onEscape, true);
  if (!look.contains(bar)) bar.addEventListener('keydown', onEscape, true);

  area.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { if (area.isConnected) drawNow(); }, NOW_MS); });
  // Committed elsewhere meanwhile (a terminal): read again as you come back.
  const onFocus = () => { if (look.isConnected) void read(); };
  window.addEventListener('focus', onFocus);

  void read();
  return { refresh: () => void read(), close: () => window.removeEventListener('focus', onFocus) };
}
