/**
 * Atmos Files' text look (3 December 2026): a text file shown in Files'
 * window, under its title bar, to read and to change a little. Writing at
 * length is an editor's job; checking what's in a file, or fixing a line of
 * it, shouldn't need another app.
 *
 *   opening   Space on a file (any but a picture, video or song), or opening
 *             one no app opens; what isn't text (files-text.cjs) says so
 *   changing  type; Tab puts a tab in; Ctrl+S saves (in place, files-text.cjs);
 *             its line endings (CRLF or LF) and BOM kept as they were
 *   leaving   Esc or the close button; changes not saved: Save, Discard or
 *             stay. Changed on the disk since it was read: asked before it's
 *             written over (or read again)
 *
 * Code (code.js knows its language) has its colours, line numbers and an
 * outline (code-view.js), and its git history over it (history.js); Markdown
 * opens formatted (markdown-view.js); any other text is plain, and wraps.
 *
 * Every key is the look's while it's open (Files under it gets none).
 *
 * Embedded (10 Dec 2026: the preview panel, preview.js): in the panel, not
 * over the window; no close button of its own (the panel's), Esc gives the
 * keys back to the list (onEscape), and it doesn't take the focus as it opens.
 * What its bar says goes in the panel's header (`head`): one row, not two.
 */
import { UI } from './icons.js';
import { displayOf, errorText } from './model.js';
import { openCode } from './code-view.js';
import { openHistory } from './history.js';

/** The textarea's value as the file's text: its own line endings (CRLF) put back. */
export const fileText = (value, crlf) => (crlf ? value.replace(/\r?\n/g, '\r\n') : value);

/** What the bar says: read only, changed, saved a moment ago, or nothing. */
export function stateLabel({ writable, dirty, saved }) {
  if (!writable) return 'Read only';
  if (dirty) return 'Edited';
  return saved ? 'Saved' : '';
}

/**
 * Opens the look over `host` for `path` (named `name`), its content already
 * read (`read`: files:read-text's answer). `ask(options)` is Files' dialog
 * (resolves a button's id or null); `onClose()` once it's gone.
 * Returns { close (asks first if there are changes), get dirty, get closed }.
 */
export function openText({ api, host, path, name, read, ask, onClose = () => {}, embedded = false, head = null, focus = true, onEscape = () => {}, openPath = null }) {
  const look = document.createElement('div');
  look.className = embedded ? 'files-text files-text-embedded' : 'files-text';
  look.setAttribute('role', 'dialog');
  look.setAttribute('aria-label', displayOf(name));
  look.innerHTML = `
    <div class="files-text-bar">
      <span class="files-text-name"></span>
      <span class="files-text-state"></span>
      <button type="button" class="files-text-save" title="Save (Ctrl+S)" hidden>Save</button>
      <button type="button" class="files-text-close" title="Close (Esc)" aria-label="Close">${UI.close}</button>
    </div>
    <textarea class="files-text-area" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Text"></textarea>`;
  host.append(look);
  const area = look.querySelector('.files-text-area');
  const stateEl = look.querySelector('.files-text-state');
  const saveButton = look.querySelector('.files-text-save');
  look.querySelector('.files-text-name').textContent = displayOf(name);

  const crlf = read.text.includes('\r\n');
  let original = read.text.replace(/\r\n/g, '\n'); // as the textarea holds it
  let seen = { size: read.size, mtime: read.mtime };
  let writable = !!read.writable;
  let saved = false, savedTimer = 0, closed = false, busy = false;
  area.value = original;
  area.readOnly = !writable;
  area.setSelectionRange(0, 0);

  const dirty = () => writable && area.value !== original;
  function draw() {
    stateEl.textContent = stateLabel({ writable, dirty: dirty(), saved });
    saveButton.hidden = !dirty();
    look.classList.toggle('files-text-dirty', dirty());
  }
  area.addEventListener('input', () => { saved = false; draw(); });
  const bar = look.querySelector('.files-text-bar');
  const code = openCode({ look, area, bar, name, api, path, openPath });
  if (head) head.append(bar);
  const history = code && openHistory({ api, path, name, look, bar, area, code });
  // Back to the text without moving it (code's textarea is as tall as the file: a plain focus could scroll it).
  const focusText = () => { if (code) code.focus(); else area.focus({ preventScroll: true }); };

  // Read again from the disk: what's there now replaces what's shown (changes here dropped).
  async function reload() {
    let fresh;
    try { fresh = await api.readText(path); } catch (error) { stateEl.textContent = errorText(error.code); return false; }
    original = fresh.text.replace(/\r\n/g, '\n');
    seen = { size: fresh.size, mtime: fresh.mtime };
    writable = !!fresh.writable;
    area.readOnly = !writable;
    area.value = original;
    code?.refresh();
    history?.refresh();
    saved = false;
    draw();
    return true;
  }

  /** Saved: resolves whether it was (asked, if the file changed on the disk meanwhile). */
  async function save({ force = false } = {}) {
    if (!dirty() || busy) return !dirty();
    busy = true;
    const value = area.value;
    try {
      const answer = await api.writeText(path, fileText(value, crlf), { seen, bom: !!read.bom, force });
      seen = { size: answer.size, mtime: answer.mtime };
      original = value;
      saved = true;
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { saved = false; if (!closed) draw(); }, 2000);
      draw();
      return true;
    } catch (error) {
      if (error.code === 'ECHANGED') {
        busy = false;
        const choice = await ask({
          title: `“${displayOf(name)}” changed on the disk`,
          text: 'Something else changed it since it was opened here. Save over that, or read it again (your changes here go)?',
          buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'reload', label: 'Read it again' }, { id: 'over', label: 'Save over it', primary: true }],
        });
        focusText();
        if (choice === 'over') return save({ force: true });
        if (choice === 'reload') await reload();
        return false;
      }
      stateEl.textContent = `Not saved: ${errorText(error.code)}`;
      return false;
    } finally { busy = false; }
  }

  async function close() {
    if (closed) return;
    if (dirty()) {
      const choice = await ask({
        title: `Save the changes to “${displayOf(name)}”?`,
        buttons: [{ id: 'discard', label: 'Don’t save', danger: true }, { id: 'stay', label: 'Cancel' }, { id: 'save', label: 'Save', primary: true }],
      });
      if (choice === 'save') { if (!await save()) { focusText(); return; } }
      else if (choice !== 'discard') { focusText(); return; }
    }
    if (closed) return;
    closed = true;
    clearTimeout(savedTimer);
    look.remove();
    bar.remove();
    onClose();
  }

  bar.querySelector('.files-text-close').addEventListener('click', () => void close());
  saveButton.addEventListener('click', () => { void save().then(focusText); });
  const onKey = event => {
    event.stopPropagation();
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape') { event.preventDefault(); if (embedded) onEscape(); else void close(); return; }
    if (ctrl && !event.altKey && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); return; }
    if (ctrl && !event.altKey && event.key.toLowerCase() === 'w' && !embedded) { event.preventDefault(); void close(); return; }
    // Tab: a tab in the text (the browser's own insert, so Ctrl+Z takes it back), not the next button.
    if (event.key === 'Tab' && !ctrl && !event.altKey && !event.shiftKey && event.target === area && writable) {
      event.preventDefault();
      document.execCommand('insertText', false, '\t');
    }
  };
  look.addEventListener('keydown', onKey);
  if (head) bar.addEventListener('keydown', onKey);

  if (embedded) bar.querySelector('.files-text-close').hidden = true;
  draw();
  if (focus) focusText();
  return { close, get dirty() { return dirty(); }, get closed() { return closed; } };
}
