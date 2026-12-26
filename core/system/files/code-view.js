/**
 * Code shown in Atmos Files' text look: its colours, its line numbers and its
 * outline (code.js says what's what; text.js keeps the text, saving and keys).
 *
 * The textarea stays the text: its letters are clear, and the same lines are
 * drawn in colour just under it, so the caret, selecting, undo and pasting are
 * the browser's own. Both lie in one scrolling box, so they can't drift apart.
 * Only the lines in view are drawn. Lines don't wrap here (code is read by
 * its columns).
 *
 * The outline: each section, class and function, a bar for how long it is; a
 * click goes there. Beside the code in a wide panel, over it in a narrow one.
 * A big file's is its sections alone; one clicked opens, with what's in it.
 *
 * Its connections (code-links.js): the one clicked, in the outline or by its
 * name in the code, is lit with what uses it and what it uses, each saying
 * which, and the uses marked in the code; the rest dims. In an outline too
 * long to see at once the rest folds away instead. The same again, or a click
 * elsewhere in the code, puts it back.
 *
 * Markdown opens formatted (markdown-view.js), in place of its text and beside
 * the same outline; Formatted, in the bar, is its text again, to change.
 */
import { languageOf, lexLine, outlineOf } from './code.js';
import { connectionsOf, linksOf } from './code-links.js';
import { createMarkdownView } from './markdown-view.js';
import { t } from './i18n.js';

const SPARE = 24;          // lines drawn past the edges of what's in view
const FOLDS_FROM = 60;     // an outline longer than this shows its sections, closed (if it has a few)
const OUTLINE_MS = 250;    // the outline read again this long after the last change
let outlineShown = true;   // as you last left it, while Files is open
let formatted = true;      // and Markdown, formatted or its text
const FORMATS_TO = 400_000; // characters: a longer file is its text alone

/**
 * The code view round `area` (a textarea already in `look`), or null when
 * `name` isn't code. Returns { refresh() (its text was changed for it), main,
 * toggles (the bar's buttons), focus(), and for its history (history.js): redraw() }. With `diff` (two
 * versions as one text, line-diff.js: the area's value) it's what changed
 * between them: old lines and new ones marked, the outline the new one's;
 * then also show(diff) and reveal() (its first change in view, unless one
 * is), and place(to) (scrolled there).
 */
export function openCode({ look, area, bar, name, like = area.value, diff = null, api = null, path = '', openPath = null }) {
  const language = languageOf(name, like);
  if (!language) return null;

  look.classList.add('files-text-code');
  const main = document.createElement('div');
  main.className = 'files-code-main';
  main.innerHTML = `
    <nav class="files-code-outline" aria-label="${t('Outline')}"></nav>
    <div class="files-code"><div class="files-code-sheet"><div class="files-code-lines" aria-hidden="true"></div></div></div>`;
  area.replaceWith(main);
  const outlineEl = main.querySelector('.files-code-outline');
  const box = main.querySelector('.files-code');
  const linesEl = main.querySelector('.files-code-lines');
  main.querySelector('.files-code-sheet').append(area);
  area.wrap = 'off';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'files-code-toggle';
  toggle.textContent = t('Outline');
  toggle.title = t('Show or hide the outline');
  bar.insertBefore(toggle, bar.querySelector('.files-text-save'));

  // ── Markdown, formatted ──
  let reading = false;
  const reader = language.markdown && !diff && api ? createMarkdownView({ api, path, openPath, onScroll: () => later() }) : null;
  const format = reader && document.createElement('button');
  if (reader) {
    reader.element.hidden = true;
    box.after(reader.element);
    format.type = 'button';
    format.className = 'files-code-toggle';
    format.textContent = t('Formatted');
    format.title = t('Formatted, or its text to change');
    toggle.before(format);
    format.addEventListener('click', () => { formatted = !reading; read(formatted); focus(); });
  }
  const focus = () => (reading ? reader.element : area).focus({ preventScroll: true });
  /** Formatted or not, at the same place in the file. */
  function read(on) {
    format.hidden = area.value.length > FORMATS_TO;
    on = on && !format.hidden;
    format.setAttribute('aria-pressed', String(on));
    if (on === reading) { if (on) reader.show(area.value); return; }
    if (!height) measure();
    const line = reading ? reader.line : Math.max(0, Math.round((kept - top) / height));
    reading = on;
    box.hidden = on;
    reader.element.hidden = !on;
    if (on) { reader.show(area.value); reader.go(line); draw(); } else { box.scrollTop = line ? top + line * height : 0; draw(true); }
  }

  let lines = area.value.split('\n');
  let opens = [[]];   // what's open as each line begins, read as far down as needed
  let entries = [];
  let rows = [];
  let drawn = '';     // the lines drawn now, so a small scroll draws nothing
  let folds = false;  // the outline is its sections, each opened by a click
  let inside = [];    // for each entry, the section it's in (-1: none)
  const opened = new Set(); // the sections open, by name
  let current = -1;
  let picked = -1;    // the entry whose connections are lit
  let links = null;   // what uses what, read once it's asked
  let marks = new Map(); // line → the uses marked on it
  let timer = 0, frame = 0;
  let height = 0, top = 0;
  const pen = document.createElement('canvas').getContext('2d'); // measures text, draws nothing

  function measure() {
    const style = getComputedStyle(area);
    height = parseFloat(style.lineHeight) || 20;
    top = parseFloat(style.paddingTop) || 0;
  }
  const isOld = i => diff?.kinds[i] === -1;
  /** The lines as code: those taken out, blank. */
  const code = () => (diff ? lines.map((line, i) => (isOld(i) ? '' : line)) : lines);
  const numberOf = i => diff?.numbers[i] ?? i + 1;
  /** What was open as line `to` began: every line before it read once. */
  function readTo(to) {
    for (let i = opens.length - 1; i < to; i++) {
      const { open } = lexLine(language, lines[i], opens[i]);
      // Lines taken out open nothing for what follows them: it goes on as from before them.
      let start = i;
      if (isOld(i) && !isOld(i + 1)) { while (isOld(start - 1)) start--; opens.push(opens[start]); } else opens.push(open);
    }
  }

  function drawLine(i) {
    const row = document.createElement('div');
    row.className = 'files-code-line';
    row.dataset.line = numberOf(i);
    if (diff?.kinds[i]) row.classList.add(isOld(i) ? 'is-old' : 'is-new');
    const line = lines[i];
    const lit = marks.get(i) || [];
    const span = (from, to, className) => {
      const piece = document.createElement('span');
      piece.className = className;
      piece.textContent = line.slice(from, to);
      row.append(piece);
    };
    const plain = (from, to) => {
      for (const mark of lit) if (mark.from >= from && mark.to <= to) { if (mark.from > from) row.append(line.slice(from, mark.from)); span(mark.from, mark.to, 'files-code-mark'); from = mark.to; }
      if (to > from) row.append(line.slice(from, to));
    };
    let at = 0;
    for (const [from, to, kind] of lexLine(language, line, opens[i]).tokens) {
      plain(at, from);
      span(from, to, lit.some(mark => mark.from === from) ? `files-code-${kind} files-code-mark` : `files-code-${kind}`);
      at = to;
    }
    plain(at, line.length);
    return row;
  }
  function draw(force = false) {
    if (!area.isConnected || main.hidden) return;
    if (!height || force) measure();
    if (reading) { mark(reader.line); return; }
    const first = Math.max(0, Math.floor((box.scrollTop - top) / height));
    const shown = Math.ceil(box.clientHeight / height) + 1;
    // Drawn in steps, so scrolling a line or two needs nothing new.
    const from = Math.max(0, Math.floor(first / SPARE) * SPARE - SPARE);
    const to = Math.min(lines.length, (Math.ceil((first + shown) / SPARE) + 1) * SPARE);
    const key = `${from}:${to}`;
    if (force || key !== drawn) {
      drawn = key;
      readTo(to);
      linesEl.style.top = `${top + from * height}px`;
      const made = document.createDocumentFragment();
      for (let i = from; i < to; i++) made.append(drawLine(i));
      linesEl.replaceChildren(made);
    }
    mark(first);
  }
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };

  // ── The outline ──
  function drawOutline() {
    const was = entries[picked];
    readTo(lines.length);
    entries = outlineOf(language, code(), opens);
    links = null;
    folds = entries.length > FOLDS_FROM && entries.filter(entry => entry.kind === 'section').length > 2;
    if (folds && entries[0].kind !== 'section') entries.unshift({ name: t('Top of the file'), kind: 'section', line: 0, end: entries.find(entry => entry.kind === 'section').line - 1, depth: 0 });
    let section = -1;
    inside = entries.map((entry, i) => (entry.kind === 'section' ? (section = i) : section));
    // The one lit stays lit as the text changes: the nearest of its name.
    picked = -1;
    if (was) entries.forEach((entry, i) => { if (entry.name === was.name && entry.kind === was.kind && (picked < 0 || Math.abs(entry.line - was.line) < Math.abs(entries[picked].line - was.line))) picked = i; });
    const lengthOf = entry => { let n = 0; for (let i = entry.line; i <= entry.end; i++) if (!isOld(i)) n++; return n; };
    const sectioned = entries.some(entry => entry.kind === 'section');
    const longest = kind => Math.max(1, ...entries.filter(entry => (entry.kind === 'section') === kind).map(lengthOf));
    const longestSection = longest(true), longestOther = longest(false);
    rows = entries.map((entry, i) => {
      const count = lengthOf(entry);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'files-code-entry';
      row.dataset.kind = entry.kind;
      row.tabIndex = -1;
      row.title = `${entry.name}\n${count === 1 ? t('Line {line}, 1 line', { line: numberOf(entry.line).toLocaleString() }) : t('Line {line}, {count} lines', { line: numberOf(entry.line).toLocaleString(), count: count.toLocaleString() })}`;
      row.style.setProperty('--depth', Math.min(entry.depth + (sectioned && entry.kind !== 'section' ? 1 : 0), 5));
      const share = count / (entry.kind === 'section' ? longestSection : longestOther);
      row.style.setProperty('--size', share < 0.04 ? 0 : share.toFixed(3)); // a speck says nothing
      const label = document.createElement('span');
      label.textContent = entry.name;
      const size = document.createElement('small');
      size.textContent = count.toLocaleString();
      row.append(label, size);
      row.addEventListener('click', () => {
        if (entry.kind !== 'section') { const off = i === picked; light(off ? -1 : i); if (!off) go(entry.line); return; }
        // A section: what's in it, not what it's connected to.
        const closes = folds && picked < 0 && opened.has(entry.name);
        if (closes) opened.delete(entry.name); else opened.add(entry.name);
        light(-1);
        if (!closes) go(entry.line);
      });
      return row;
    });
    outlineEl.replaceChildren(...rows);
    current = -1;
    showOutline();
    light(picked);
  }
  const linksNow = () => (links ??= linksOf(language, code(), opens, entries));
  /** The connections of entry `i` lit, in the outline and in the code; -1: none, as it was. */
  function light(i) {
    const { users, used, marks: found } = i < 0 ? { users: new Set(), used: new Set(), marks: [] } : connectionsOf(entries, linksNow(), i);
    const any = users.size + used.size > 0;
    const anchor = rows[i] || rows[picked];
    const y = anchor ? anchor.offsetTop - outlineEl.scrollTop : 0;
    picked = i;
    if (inside[i] >= 0) opened.add(entries[inside[i]].name); // still in view once it's let go
    marks = new Map();
    for (const mark of found) { if (marks.has(mark.line)) marks.get(mark.line).push(mark); else marks.set(mark.line, [mark]); }
    outlineEl.classList.remove('is-gathered');
    outlineEl.classList.toggle('is-lit', any);
    outlineEl.classList.toggle('is-folded', folds && !any);
    if (folds) rows.forEach((row, at) => {
      const open = inside[at] < 0 || opened.has(entries[inside[at]].name);
      row.classList.toggle('is-shut', !open);
      if (entries[at].kind === 'section') row.setAttribute('aria-expanded', String(open));
    });
    let section = null; // kept as a heading over what's lit in it
    rows.forEach((row, at) => {
      if (entries[at].kind === 'section') section = row;
      const uses = users.has(at), isUsed = used.has(at);
      row.classList.toggle('is-picked', at === i);
      row.classList.toggle('is-linked', uses || isUsed);
      row.classList.toggle('is-user', uses);
      row.classList.remove('has-lit');
      if (section && (uses || isUsed || at === i)) section.classList.add('has-lit');
      const says = uses && isUsed ? 'both ways' : uses ? 'uses it' : isUsed ? 'used' : '';
      const size = row.lastElementChild;
      if (says) size.dataset.says = says; else delete size.dataset.says;
    });
    if (any && outlineEl.scrollHeight > outlineEl.clientHeight) outlineEl.classList.add('is-gathered');
    if (anchor) outlineEl.scrollTop = anchor.offsetTop - y;
    draw(true);
  }
  function showOutline() {
    toggle.hidden = !entries.length;
    toggle.setAttribute('aria-pressed', String(outlineShown));
    outlineEl.hidden = !entries.length || !outlineShown;
  }
  toggle.addEventListener('click', () => { outlineShown = !outlineShown; showOutline(); draw(); });

  /** The entry the line at the top is in, marked in the outline and kept in its view. */
  function mark(line) {
    let found = -1;
    for (let i = 0; i < entries.length && entries[i].line <= line + 1; i++) if (entries[i].end >= line) found = i;
    if (outlineEl.classList.contains('is-folded') && rows[found]?.classList.contains('is-shut')) found = inside[found];
    if (found === current) return;
    rows[current]?.removeAttribute('aria-current');
    current = found;
    const row = rows[found];
    if (!row) return;
    row.setAttribute('aria-current', 'true');
    if (!row.offsetHeight) return; // folded away
    if (row.offsetTop < outlineEl.scrollTop || row.offsetTop + row.offsetHeight > outlineEl.scrollTop + outlineEl.clientHeight) {
      outlineEl.scrollTop = row.offsetTop - outlineEl.clientHeight / 3;
    }
  }

  const startOf = line => { let at = 0; for (let i = 0; i < line; i++) at += lines[i].length + 1; return at; };
  function go(line) {
    if (reading) { reader.go(line); return; }
    const at = startOf(line);
    area.setSelectionRange(at, at);
    area.focus({ preventScroll: true });
    box.scrollTo({ left: 0, top: line * height });
  }

  /** The caret kept in view: the textarea never scrolls itself (it's as tall as the file), so the box does. */
  function follow() {
    if (!area.isConnected || !height) return;
    const at = area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd;
    const start = area.value.lastIndexOf('\n', at - 1) + 1;
    let line = 0;
    for (let i = area.value.indexOf('\n'); i >= 0 && i < at; i = area.value.indexOf('\n', i + 1)) line++;
    const y = top + line * height;
    if (y < box.scrollTop + height) box.scrollTop = y - height;
    else if (y + height * 2 > box.scrollTop + box.clientHeight) box.scrollTop = y + height * 2 - box.clientHeight;
    // Across: how wide the text before it is, in the font it's drawn in (a tab to its next stop).
    const style = getComputedStyle(area);
    pen.font = `${style.fontSize} ${style.fontFamily}`; // (style.font is empty: its ligatures are off)
    const letter = pen.measureText('0').width;
    let columns = 0, before = '';
    for (const char of area.value.slice(start, at)) { if (char === '\t') { columns += pen.measureText(before).width / letter; before = ''; columns = (Math.floor(columns / 4) + 1) * 4; } else before += char; }
    const x = columns * letter + pen.measureText(before).width;
    const gutter = parseFloat(style.paddingLeft) || 0;
    if (x < box.scrollLeft) box.scrollLeft = Math.max(0, x - letter * 4);
    else if (gutter + x + letter * 4 > box.scrollLeft + box.clientWidth) box.scrollLeft = gutter + x + letter * 4 - box.clientWidth;
  }
  const followSoon = () => requestAnimationFrame(follow);

  /** The text changed: read again from the first line that did. */
  function refresh() {
    const now = area.value.split('\n');
    let same = 0;
    while (same < now.length && same < lines.length && now[same] === lines[same]) same++;
    lines = now;
    if (reading) read(true);
    opens.length = Math.max(1, Math.min(opens.length, same + 1));
    draw(true);
    clearTimeout(timer);
    timer = setTimeout(() => { if (area.isConnected) drawOutline(); }, OUTLINE_MS);
  }

  // A name clicked in the code: its connections, without going anywhere; anything else puts them away.
  area.addEventListener('click', () => {
    const at = area.selectionStart;
    if (at !== area.selectionEnd || outlineEl.hidden) return;
    const start = area.value.lastIndexOf('\n', at - 1) + 1;
    let line = 0;
    for (let i = area.value.indexOf('\n'); i >= 0 && i < at; i = area.value.indexOf('\n', i + 1)) line++;
    const column = at - start;
    const declared = entries.findIndex(entry => entry.line === line && entry.kind !== 'section' && (from => from >= 0 && column >= from && column <= from + entry.name.length)(lines[line].indexOf(entry.name)));
    const hit = declared >= 0 ? declared : linksNow().find(link => link.line === line && column >= link.from && column <= link.to)?.entry ?? -1;
    if (hit !== picked) light(hit);
  });
  area.addEventListener('input', () => { refresh(); followSoon(); });
  let kept = 0; // where it's scrolled to, kept while it's hidden (a hidden box forgets)
  box.addEventListener('scroll', () => { if (box.clientHeight) kept = box.scrollTop; later(); }, { passive: true });
  // The panel dragged wider or taller, or the text size changed; gone with the look.
  new ResizeObserver(() => { height = 0; drawn = ''; later(); }).observe(box);

  area.addEventListener('keydown', event => {
    const ctrl = event.ctrlKey || event.metaKey || event.altKey;
    if (/^(Arrow|Home$|End$)/.test(event.key)) followSoon();
    // The textarea is as tall as the file, so a page would be all of it: a page of what's in view instead.
    if ((event.key === 'PageDown' || event.key === 'PageUp') && !ctrl) {
      event.preventDefault();
      const back = area.selectionDirection === 'backward';
      const focusAt = back ? area.selectionStart : area.selectionEnd;
      const anchor = back ? area.selectionEnd : area.selectionStart;
      const before = area.value.slice(0, focusAt).split('\n');
      const page = Math.max(1, Math.floor(box.clientHeight / height) - 2);
      const line = Math.max(0, Math.min(lines.length - 1, before.length - 1 + (event.key === 'PageDown' ? page : -page)));
      const at = startOf(line) + Math.min(before[before.length - 1].length, lines[line].length);
      if (event.shiftKey) area.setSelectionRange(Math.min(anchor, at), Math.max(anchor, at), at < anchor ? 'backward' : 'forward');
      else area.setSelectionRange(at, at);
      box.scrollTop += (line - (before.length - 1)) * height;
      return;
    }
    // Enter: the new line starts as far in as this one.
    if (event.key === 'Enter' && !ctrl && !event.shiftKey && !event.isComposing && !area.readOnly) {
      const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
      const indent = /^[ \t]*/.exec(area.value.slice(start, area.selectionStart))[0];
      if (indent) { event.preventDefault(); document.execCommand('insertText', false, `\n${indent}`); }
    }
  });

  drawOutline();
  if (reader) read(formatted);
  return {
    refresh, main, focus, toggles: [toggle, format].filter(Boolean),
    show(next) {
      diff = next;
      area.value = next.text;
      lines = area.value.split('\n');
      opens = [[]];
      draw(true);
      clearTimeout(timer);
      timer = setTimeout(() => { if (area.isConnected) drawOutline(); }, OUTLINE_MS);
    },
    reveal() {
      const y = line => top + line * height;
      const seen = (kind, line) => kind && y(line) >= box.scrollTop && y(line + 1) <= box.scrollTop + box.clientHeight;
      const first = diff.kinds.findIndex(Boolean);
      if (first < 0 || diff.kinds.some(seen)) return;
      box.scrollTo({ left: 0, top: Math.max(0, y(first) - box.clientHeight / 4) });
      draw();
    },
    place(to) { box.scrollTop = to; box.scrollLeft = 0; draw(true); },
    redraw() { if (reading) reader.keep(); else box.scrollTop = kept; draw(true); showOutline(); },
    get scrollTop() { return reading ? reader.line * height : kept; },
  };
}
