/**
 * Atmos Files' preview panel (10 Dec 2026): what's chosen, shown on the
 * right of the list, as it's chosen. Its edge drags its width; its button
 * (the toolbar's, Alt+P) shows and hides it, and Files remembers which.
 *
 *   text      read and changed in place (text.js, embedded): Ctrl+S saves;
 *             choosing something else with changes asks first
 *   picture   the picture itself, fitted (the viewer's tokens: files-media.cjs)
 *   video     the video, with its controls (muted until you play it)
 *   song      its title, artist, album and length (ffprobe in the sandbox),
 *             and a player (paused until asked; Open plays it when no app does)
 *   folder    what's in it, and its size
 *   anything  its details (what Properties says)
 *   several   how many, and their size together
 *
 * Every name is put in as text, never as markup. What it asked for and no
 * longer shows is dropped (a newer choice wins).
 */
import { UI } from './icons.js';
import * as M from './model.js';
import { openText } from './text.js';

const KEEP_MS = 20000; // a video's token renewed this often while it's shown

/**
 * createPreview({ api, host, ask, onHide, onResize, width }): `host` the list's body (the panel goes in it),
 * `ask` Files' dialog, `onHide()` its close button, `onResize(width)` a drag of its edge, ended, `openPath(path)` a link in it to another file.
 * Returns { show(subject), setOpen(on), get open, get dirty, settle() (resolves whether it may move on), focus() }.
 */
export function createPreview({ api, host, ask, onHide = () => {}, onResize = () => {}, onEscape = () => {}, openPath = null, width = 380 }) {
  const panel = document.createElement('aside');
  panel.className = 'files-preview';
  panel.setAttribute('aria-label', 'Preview');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="files-preview-edge" title="Drag to resize"></div>
    <div class="files-preview-head">
      <span class="files-preview-icon"></span>
      <div class="files-preview-titles"><div class="files-preview-name"></div><div class="files-preview-sub"></div></div>
      <div class="files-preview-tools"></div>
      <button type="button" class="files-preview-close" title="Hide the preview (Alt+P)" aria-label="Hide the preview">${UI.close}</button>
    </div>
    <div class="files-preview-body"></div>`;
  host.append(panel);
  const nameEl = panel.querySelector('.files-preview-name');
  const subEl = panel.querySelector('.files-preview-sub');
  const iconEl = panel.querySelector('.files-preview-icon');
  const body = panel.querySelector('.files-preview-body');
  const tools = panel.querySelector('.files-preview-tools'); // a text file's own: its history, Outline, Save
  panel.querySelector('.files-preview-close').addEventListener('click', () => onHide());

  let open = false;
  let shownKey = null;   // what's shown now (a subject's key)
  let shownBase = null;  // the item it's of (its key, whatever its date and size)
  let turn = 0;          // the newest show(): an older one's answer is dropped
  let text = null;       // the embedded text look while a text file is shown
  let keep = 0;          // a video's token kept alive

  const setWidth = px => { host.style.setProperty('--files-preview-width', `${Math.round(px)}px`); };
  setWidth(width);

  // Its left edge dragged: the panel wider or narrower (the list keeps at least 320 px).
  panel.querySelector('.files-preview-edge').addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const edge = event.currentTarget;
    edge.setPointerCapture(event.pointerId);
    const right = host.getBoundingClientRect().right;
    let now = panel.getBoundingClientRect().width;
    const move = moveEvent => {
      now = Math.max(240, Math.min(right - moveEvent.clientX, host.clientWidth - 320));
      setWidth(now);
    };
    const up = () => { edge.removeEventListener('pointermove', move); edge.removeEventListener('pointerup', up); edge.removeEventListener('pointercancel', up); onResize(Math.round(now)); };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', up);
    edge.addEventListener('pointercancel', up);
  });

  function clear() {
    clearInterval(keep);
    keep = 0;
    for (const element of body.querySelectorAll('video, audio')) { element.pause(); element.removeAttribute('src'); element.load(); }
    text = null;
    body.replaceChildren();
    tools.replaceChildren();
    panel.querySelector('.files-history-caption')?.remove();
    panel.querySelector('.files-preview-titles').classList.remove('is-telling');
    body.className = 'files-preview-body';
  }
  const note = (words, extra = '') => {
    const element = document.createElement('div');
    element.className = `files-preview-note${extra ? ` ${extra}` : ''}`;
    element.textContent = words;
    return element;
  };
  /** Rows of [label, value] as a list (values as text). */
  function facts(rows) {
    const list = document.createElement('dl');
    list.className = 'files-preview-facts';
    for (const [label, value] of rows) {
      if (value === null || value === undefined || value === '') continue;
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = String(value);
      list.append(dt, dd);
    }
    return list;
  }
  function head(subject) {
    nameEl.textContent = subject.title ?? (subject.name ? M.displayOf(subject.name) : '');
    nameEl.title = nameEl.textContent;
    subEl.textContent = subject.sub || '';
    iconEl.innerHTML = subject.icon || '';
    // Its thumbnail where it has one (Files' own token URL), as an element: never markup from outside.
    if (subject.thumb) {
      const at = turn;
      const image = document.createElement('img');
      image.alt = '';
      image.src = subject.thumb;
      image.addEventListener('load', () => { if (at === turn) iconEl.replaceChildren(image); }, { once: true });
    }
  }

  /**
   * What to show: { key, kind: 'none' | 'many' | 'text' | 'image' | 'video' | 'audio' | 'folder' | 'info',
   * name, path, sub, icon, rows (its details), count, bytes }. The same key again does nothing.
   */
  async function show(subject) {
    if (!open) return;
    if (subject.key === shownKey && subject.key !== null) return;
    // The same text file, changed on the disk (or just saved here): kept while it's being changed or has the
    // cursor (its own save asks before writing over another's change); read again otherwise.
    if (text && subject.base && subject.base === shownBase && (text.dirty || panel.contains(document.activeElement))) { shownKey = subject.key; return; }
    if (!await settle()) return;
    const mine = ++turn;
    shownKey = subject.key;
    shownBase = subject.base || null;
    clear();
    head(subject);
    const still = () => mine === turn && open;
    switch (subject.kind) {
      case 'none':
        body.append(note('Choose a file to see it here'));
        return;
      case 'many':
        body.append(note(`${M.countLabel(subject.count)} chosen`, 'files-preview-big'), facts([['Size together', subject.bytes ? M.formatSize(subject.bytes) : null]]));
        return;
      case 'text': {
        let read;
        try { read = await api.readText(subject.path); } catch (error) {
          if (!still()) return;
          // Not text after all (or too big): its details, as any other file.
          if (!subject.program) body.append(note(error.code === 'ETOOBIG' ? 'Too big to show here (2 MB at most)' : error.code === 'ENOTTEXT' ? 'No preview for this kind of file' : M.errorText(error.code)));
          body.append(facts(subject.rows || []));
          return;
        }
        if (!still()) return;
        body.classList.add('files-preview-text');
        text = openText({ api, host: body, path: subject.path, name: subject.name, read, ask, embedded: true, head: tools, focus: false, onEscape, openPath });
        return;
      }
      case 'image':
      case 'video': {
        let media;
        try { media = await api.media(subject.path); } catch (error) {
          if (!still()) return;
          body.append(note(error.code === 'ENOTMEDIA' ? 'No preview for this kind of file' : M.errorText(error.code)), facts(subject.rows || []));
          return;
        }
        if (!still()) return;
        body.classList.add('files-preview-media');
        const element = document.createElement(media.kind === 'video' ? 'video' : 'img');
        element.className = 'files-preview-picture';
        element.src = media.url;
        if (media.kind === 'video') {
          element.controls = true;
          element.muted = true;
          element.preload = 'metadata';
          element.loop = true;
          // Its token kept while it's shown (a film can sit paused a long time).
          const token = media.url.split('/').pop();
          keep = setInterval(() => { api.mediaKeep([token]).catch(() => {}); }, KEEP_MS);
        } else {
          element.alt = '';
          element.draggable = false;
          element.addEventListener('load', () => { if (still()) subEl.textContent = [subject.sub, `${element.naturalWidth} × ${element.naturalHeight}`].filter(Boolean).join(' · '); }, { once: true });
        }
        element.addEventListener('error', () => { if (still()) element.replaceWith(note('It couldn’t be shown')); }, { once: true });
        body.append(element, facts(subject.rows || []));
        return;
      }
      case 'audio': {
        body.append(note('Reading its tags…'));
        const tags = await api.audioInfo(subject.path).catch(() => null);
        if (!still()) return;
        body.replaceChildren();
        if (tags?.title) nameEl.textContent = tags.title;
        const length = Number.isFinite(tags?.duration) ? `${Math.floor(tags.duration / 60)}:${String(Math.round(tags.duration % 60)).padStart(2, '0')}` : null;
        const player = await song(subject.path, still);
        if (!still()) return;
        if (player) body.append(player);
        body.append(facts([['Artist', tags?.artist], ['Album', tags?.album], ['Year', tags?.year], ['Track', tags?.track], ['Length', length], ...(subject.rows || [])]));
        return;
      }
      case 'folder': {
        body.append(note('Counting…'));
        const info = await api.folderInfo(subject.path).catch(() => null);
        if (!still()) return;
        body.replaceChildren();
        body.append(facts([
          ['Contains', info ? `${info.capped ? 'at least ' : ''}${M.countLabel(info.items)}` : null],
          ['Folders inside', info?.folders ? `${info.capped ? 'at least ' : ''}${info.folders.toLocaleString()}` : null],
          ['Size', info ? `${info.capped ? 'at least ' : ''}${M.formatSize(info.bytes)}` : null],
          ...(subject.rows || []),
        ]));
        return;
      }
      default:
        body.append(facts(subject.rows || []));
    }
  }

  /** A song's player (an <audio> with its controls, by Files' token), or null when it can't be played. */
  async function song(path, still) {
    let media;
    try { media = await api.media(path); } catch { return null; }
    if (!still() || media.kind !== 'audio') return null;
    const element = document.createElement('audio');
    element.className = 'files-preview-audio';
    element.controls = true;
    element.preload = 'metadata';
    element.src = media.url;
    // Its token kept while it's shown (an audiobook's chapter can play for an hour).
    const token = media.url.split('/').pop();
    keep = setInterval(() => { api.mediaKeep([token]).catch(() => {}); }, KEEP_MS);
    element.addEventListener('error', () => { if (still()) element.replaceWith(note('It couldn\u2019t be played')); }, { once: true });
    return element;
  }

  /** Plays the song shown: resolves whether it plays. */
  async function play() {
    const element = body.querySelector('audio');
    if (!element) return false;
    try { await element.play(); return true; } catch { return false; }
  }

  /** Whether what's shown may go (a text with changes asks Save / Don't save / Cancel first). */
  async function settle() {
    if (!text) return true;
    if (!text.dirty) return true;
    const look = text;
    await look.close();
    return look.closed;
  }

  function setOpen(on) {
    open = !!on;
    panel.hidden = !open;
    host.classList.toggle('files-previewing', open);
    if (!open) { turn++; shownKey = null; clear(); }
  }

  return {
    show,
    play,
    setOpen,
    settle,
    get open() { return open; },
    get dirty() { return !!text?.dirty; },
    /** Shown again from the disk (it changed): the same subject asked again. */
    forget() { shownKey = null; },
    focus() { (body.querySelector('.files-md:not([hidden])') || body.querySelector('textarea') || panel.querySelector('.files-preview-close')).focus({ preventScroll: true }); },
    get showsText() { return !!text; },
  };
}
