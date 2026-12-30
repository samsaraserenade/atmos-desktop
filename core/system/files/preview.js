/**
 * Atmos Files' preview panel (10 Dec 2026): what's chosen, shown on the
 * right of the list, as it's chosen. Its edge drags its width; its button
 * (the toolbar's, Alt+P) shows and hides it, and Files remembers which.
 *
 *   text      read and changed in place (text.js): Ctrl+S saves;
 *             choosing something else with changes asks first
 *   picture   the picture itself, fitted (the viewer's tokens: files-media.cjs)
 *   video     the video, with its controls (muted until you play it)
 *   song      its cover (pressed: played or paused, by its row's player,
 *             song.js), title, artist and album, and its waveform
 *             (waveform.js), its scrubber while it's shown here
 *   folder    what's in it, and its size
 *   drive     how full it is and what could be cleared (cleanup.js)
 *   package   an Atmos package (.atmos): what it is, what it asks for, and Install (package.js)
 *   anything  its details (what Properties says)
 *   several   how many, and their size together
 *
 * Under a picture, a video or a song (or several of one kind): what it can become (convert.js).
 *
 * Every name is put in as text, never as markup. What it asked for and no
 * longer shows is dropped (a newer choice wins).
 */
import { UI } from './icons.js';
import * as M from './model.js';
import { openText } from './text.js';
import { createWaveform } from './waveform.js';
import { createCleanup } from './cleanup.js';
import { createConvert } from './convert.js';
import { openPackage } from './package.js';

const KEEP_MS = 20000; // a video's token renewed this often while it's shown

/**
 * createPreview({ api, host, ask, onResize, width }): `host` the list's body (the panel goes in it),
 * `ask` Files' dialog, `onResize(width)` a drag of its edge, ended, `openPath(path)` a link in it to another file.
 * Returns { show(subject), setOpen(on), get open, get dirty, settle() (resolves whether it may move on), focus() }.
 */
export function createPreview({ api, host, ask, onResize = () => {}, onEscape = () => {}, openPath = null, song = null, drive = {}, width = 380 }) {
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
    </div>
    <div class="files-preview-body"></div>`;
  host.append(panel);
  const nameEl = panel.querySelector('.files-preview-name');
  const subEl = panel.querySelector('.files-preview-sub');
  const iconEl = panel.querySelector('.files-preview-icon');
  const body = panel.querySelector('.files-preview-body');
  const tools = panel.querySelector('.files-preview-tools'); // a text file's own: its history, Outline, Save

  let open = false;
  let shownKey = null;   // what's shown now (a subject's key)
  let shownBase = null;  // the item it's of (its key, whatever its date and size)
  let turn = 0;          // the newest show(): an older one's answer is dropped
  let text = null;       // the text look while a text file is shown
  let keep = 0;          // a video's token kept alive
  let sung = null;       // the song shown: songLook's
  let cleanup = null;    // the drive shown: cleanup.js
  let convert = null;    // what's shown, into something else: convert.js

  const setWidth = px => { host.closest('.files-main').style.setProperty('--files-preview-width', `${Math.round(px)}px`); };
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
    const had = sung;
    sung = null;
    if (had) { had.close(); song?.onShown(); }
    cleanup?.close();
    cleanup = null;
    convert = null;
    for (const element of body.querySelectorAll('video')) { element.pause(); element.removeAttribute('src'); element.load(); }
    text?.gone();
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
   * What to show: { key, kind: 'none' | 'drive' | 'many' | 'text' | 'image' | 'video' | 'audio' | 'folder' | 'info',
   * name, path, sub, icon, rows (its details), count, size, folderInfo }. The same key again does nothing.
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
    // From one song to another: the one shown stays until the next is ready.
    if (!(subject.kind === 'audio' && sung)) clear();
    head(subject);
    const still = () => mine === turn && open;
    const conversion = () => (subject.convert ? [(convert = createConvert({ ...subject.convert, onEscape })).element] : []);
    switch (subject.kind) {
      case 'none':
        tools.append(note('Choose a file to see it here'));
        return;
      case 'drive':
        cleanup = createCleanup({ api, path: subject.path, ...drive });
        body.append(cleanup.element);
        return;
      case 'many': {
        const pending = note('Counting…');
        body.append(note(`${M.countLabel(subject.count)} chosen`, 'files-preview-big'), pending, ...conversion());
        const size = await subject.size();
        if (still() && size) pending.replaceWith(facts([['Size together', size]]));
        return;
      }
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
        text = openText({ api, host: body, path: subject.path, name: subject.name, read, ask, head: tools, onEscape, openPath });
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
        const sized = (width, height) => { if (width && height) subEl.textContent = [subject.sub, `${width} × ${height}`].filter(Boolean).join(' · '); convert?.setOwn({ width, height }); };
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
          element.addEventListener('loadedmetadata', () => { if (still()) sized(element.videoWidth, element.videoHeight); }, { once: true });
        } else {
          element.alt = '';
          element.draggable = false;
          element.addEventListener('load', () => { if (still()) sized(element.naturalWidth, element.naturalHeight); }, { once: true });
        }
        element.addEventListener('error', () => { if (still()) element.replaceWith(note('It couldn’t be shown')); }, { once: true });
        body.append(element, ...conversion(), facts(subject.rows || []));
        return;
      }
      case 'audio': {
        const cover = api.audioCover(subject.path).catch(() => null);
        const shape = api.audioShape(subject.path).catch(() => null);
        const tags = await api.audioInfo(subject.path).catch(() => null);
        if (sung) await Promise.race([Promise.all([cover, shape]), new Promise(done => { setTimeout(done, 600); })]);
        if (!still()) return;
        clear();
        sung = songLook(subject, tags, cover, shape);
        body.append(sung.element, ...conversion());
        song?.onShown();
        return;
      }
      case 'folder': {
        body.append(note('Counting…'));
        const info = await subject.folderInfo;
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
      case 'package':
        body.append(openPackage({ api, path: subject.path }));
        return;
      default:
        body.append(facts(subject.rows || []));
    }
  }

  /** A song: its cover (pressed: played or paused), what it is, and its waveform (pressed: played from there). */
  function songLook(subject, tags, cover, shape) {
    const look = document.createElement('div');
    look.className = 'files-song-look';
    look.innerHTML = `
      <button type="button" class="files-song-cover" aria-label="Play or pause"><span class="files-song-blank">${subject.icon || ''}</span><span class="files-song-press">${UI.play}${UI.pause}</span></button>
      <div class="files-song-side"><div class="files-song-title"></div><div class="files-song-artist"></div><div class="files-song-album"></div></div>
      <div class="files-song-seek"><div class="files-song-time"></div></div>`;
    const [title, artist, album] = ['title', 'artist', 'album'].map(part => look.querySelector(`.files-song-${part}`));
    title.textContent = tags?.title || M.displayOf(subject.name).replace(/\.[^.]+$/, '');
    artist.textContent = tags?.artist || '';
    album.textContent = [tags?.album, tags?.year].filter(Boolean).join(' \u00b7 ');
    look.querySelector('.files-song-cover').addEventListener('click', () => song?.play(subject));
    let url = null, closed = false;
    cover.then(bytes => {
      if (!bytes || closed) return;
      url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      image.src = url;
      look.querySelector('.files-song-blank').replaceWith(image);
    });
    const timeEl = look.querySelector('.files-song-time');
    const mine = () => { const now = song?.now; return now && M.samePath(now.path, subject.path) ? now : null; };
    const lengthOf = () => mine()?.length || tags?.duration || 0;
    const wave = createWaveform({ onSeek: share => song?.playFrom(subject, share * lengthOf()) });
    timeEl.before(wave.element);
    shape.then(bytes => { if (!closed) wave.setShape(bytes); });
    const tick = () => {
      const now = mine(), length = lengthOf();
      look.classList.toggle('is-playing', !!now?.playing);
      wave.setAt(now && length ? now.at / length : null);
      timeEl.textContent = now ? M.clockOf(now.at) : '';
    };
    tick();
    return { element: look, path: subject.path, tick, close() { closed = true; wave.close(); if (url) URL.revokeObjectURL(url); } };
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
    setOpen,
    settle,
    get open() { return open; },
    get dirty() { return !!text?.dirty; },
    /** The song playing moved on, started or stopped (files-app.js): the one shown says so. */
    tick() { sung?.tick(); },
    /** Whether the song at `path` is the one shown, its waveform with it. */
    showsSong: path => !!sung && M.samePath(sung.path, path),
    /** Shown again from the disk (it changed): the same subject asked again. */
    forget() { shownKey = null; },
    /** The drive's switches again: one of them changed. */
    drawSwitches() { cleanup?.drawSwitches(); },
    focus() { (body.querySelector('.files-md:not([hidden])') || body.querySelector('textarea'))?.focus({ preventScroll: true }); },
  };
}
