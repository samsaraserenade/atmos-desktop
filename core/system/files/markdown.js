/**
 * Markdown read into pieces, for Atmos Files' formatted view of it
 * (markdown-view.js draws them). It says what's there and nothing more: a
 * page's tags are never kept, only their words and pictures.
 *
 * A block: { type, line, ... }, `line` where it starts in the file.
 *   heading    level, inline           code   language, text
 *   paragraph  inline                  quote  blocks
 *   list       ordered, start, items: [{ line, done (true, false, null: no box), blocks }]
 *   table      align: ['', 'left', 'center', 'right'], head: [inline], rows: [[inline]]
 *   rule
 * An inline: a string, or { type, ... }: strong, em, strike, link (href) with
 * `inline`; code with `text`; image (src, alt, and `dark` or `light`: the one a
 * <picture> has for that theme); break.
 */
const DEEPEST = 12; // quotes and lists inside each other, and marks inside marks

const FENCE = /^( *)(`{3,}|~{3,})\s*([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const DEFINITION = /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+["'(].*["')])?\s*$/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const MARKUP = /^ {0,3}<(?:!--|\/?[a-z][\w-]*[\s/>]|\/?[a-z][\w-]*$)/i;
const blank = line => !line.trim();
const indentOf = line => line.length - line.trimStart().length;

/** A table's row in cells; `\|` is a bar in one. */
function cellsOf(line) {
  const cells = [''];
  const text = line.trim().replace(/^\|/, '');
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '|') { cells[cells.length - 1] += '|'; i++; } else if (text[i] === '|') cells.push(''); else cells[cells.length - 1] += text[i];
  }
  if (cells.length > 1 && blank(cells[cells.length - 1])) cells.pop();
  return cells.map(cell => cell.trim());
}
const tableAt = (lines, i) => lines[i].includes('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && cellsOf(lines[i]).length === cellsOf(lines[i + 1]).length;

/** Whether line `i` ends the paragraph before it. */
const breaks = (lines, i) => {
  const line = lines[i], item = ITEM.exec(line);
  return blank(line) || HEADING.test(line) || FENCE.test(line) || RULE.test(line) || QUOTE.test(line) || MARKUP.test(line) || tableAt(lines, i)
    || (item && item[4] && (!/\d/.test(item[2]) || /^1[.)]/.test(item[2])));
};

/** The file `text` as blocks. */
export function markdownOf(text) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const links = new Map();
  let fence = null;
  lines.forEach((line, i) => {
    const mark = FENCE.exec(line)?.[2];
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; return; }
    if (mark) { fence = mark; return; }
    const found = DEFINITION.exec(line);
    if (found && !found[1].startsWith('^')) { if (!links.has(found[1].toLowerCase())) links.set(found[1].toLowerCase(), found[2]); lines[i] = ''; }
  });
  let from = 0;
  // The facts some files start with (between two ---): shown as they're written.
  const front = [];
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 1 && lines.slice(1, end).some(line => /^[\w-]+:/.test(line))) { front.push({ type: 'code', line: 0, language: 'yaml', text: lines.slice(1, end).join('\n') }); from = end + 1; }
  }
  return [...front, ...blocksOf(lines.slice(from), from, links, 0)];
}

function blocksOf(lines, base, links, depth) {
  const blocks = [];
  const inline = words => inlineOf(words, links);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], at = i;
    const add = block => blocks.push({ line: base + at, ...block });
    if (blank(line)) { i++; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const held = [];
      for (i++; i < lines.length; i++) {
        const end = /^ *(`{3,}|~{3,}) *$/.exec(lines[i])?.[1];
        if (end && end[0] === fence[2][0] && end.length >= fence[2].length) break;
        held.push(lines[i].slice(Math.min(fence[1].length, indentOf(lines[i]))));
      }
      i++;
      add({ type: 'code', language: fence[3].trim().split(/[\s{,]/)[0].toLowerCase(), text: held.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { add({ type: 'heading', level: heading[1].length, inline: inline(heading[2] || '') }); i++; continue; }
    if (RULE.test(line)) { add({ type: 'rule' }); i++; continue; }

    if (depth < DEEPEST && QUOTE.test(line)) {
      const held = [];
      while (i < lines.length && (QUOTE.test(lines[i]) || (held.length && !breaks(lines, i)))) held.push(lines[i++].replace(QUOTE, ''));
      add({ type: 'quote', blocks: blocksOf(held, base + at, links, depth + 1) });
      continue;
    }
    if (depth < DEEPEST && ITEM.test(line)) {
      const first = ITEM.exec(line), ordered = /\d/.test(first[2]), sign = first[2].slice(-1);
      const items = [];
      while (i < lines.length) {
        const item = ITEM.exec(lines[i]);
        if (!item || RULE.test(lines[i]) || item[2].slice(-1) !== sign || /\d/.test(item[2]) !== ordered || item[1].length > first[1].length + 3) break;
        const start = i, inset = item[1].length + item[2].length + (item[3].length > 4 ? 1 : item[3].length || 1);
        const box = /^\[([ xX])\] +/.exec(item[4]);
        const held = [box ? item[4].slice(box[0].length) : item[4]];
        for (i++; i < lines.length; i++) {
          if (blank(lines[i])) {
            const next = lines.slice(i + 1, i + 20).find(other => !blank(other));
            if (next === undefined || indentOf(next) < inset) break;
            held.push('');
          } else if (indentOf(lines[i]) >= inset) held.push(lines[i].slice(inset));
          else if (indentOf(lines[i]) > item[1].length && ITEM.test(lines[i])) held.push(lines[i].trimStart()); // nested, but not as far in as it should be
          else if (!breaks(lines, i) && !ITEM.test(lines[i]) && !blank(held[held.length - 1])) held.push(lines[i].trimStart());
          else break;
        }
        items.push({ line: base + start, done: box ? box[1] !== ' ' : null, blocks: blocksOf(held, base + start, links, depth + 1) });
        let next = i;
        while (next < lines.length && blank(lines[next])) next++;
        if (next < lines.length && ITEM.test(lines[next])) i = next;
      }
      add({ type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items });
      continue;
    }
    if (tableAt(lines, i)) {
      const head = cellsOf(line);
      const align = cellsOf(lines[i + 1]).map(cell => (cell.startsWith(':') ? (cell.endsWith(':') ? 'center' : 'left') : cell.endsWith(':') ? 'right' : ''));
      const rows = [];
      for (i += 2; i < lines.length && !blank(lines[i]) && lines[i].includes('|'); i++) { const cells = cellsOf(lines[i]); rows.push(head.map((_, n) => inline(cells[n] || ''))); }
      add({ type: 'table', align, head: head.map(inline), rows });
      continue;
    }
    if (/^ {4}/.test(line)) {
      const held = [];
      while (i < lines.length && (/^ {4}/.test(lines[i]) || blank(lines[i]))) held.push(lines[i++].slice(4));
      add({ type: 'code', language: '', text: held.join('\n').trimEnd() });
      continue;
    }
    // A paragraph, or a page's tags up to an empty line (a comment, to its end).
    const held = [line];
    const markup = MARKUP.test(line);
    let level = 0;
    if (/^ {0,3}<!--/.test(line)) { while (i < lines.length && !lines[i].includes('-->')) held.push(lines[++i] ?? ''); i++; }
    else for (i++; i < lines.length && !blank(lines[i]); i++) {
      if (!markup && /^ {0,3}(=+|-+) *$/.test(lines[i])) { level = lines[i].trim()[0] === '=' ? 1 : 2; i++; break; }
      if (!markup && breaks(lines, i)) break;
      held.push(lines[i]);
    }
    const words = inline(held.map(other => other.trimStart()).join('\n').trimEnd());
    if (words.some(piece => typeof piece !== 'string' || piece.trim())) add(level ? { type: 'heading', level, inline: words } : { type: 'paragraph', inline: words });
  }
  return blocks;
}

// ── Inside a line ────────────────────────────────────────────────────────────
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', larr: '←', rarr: '→', middot: '·', bull: '•', times: '×' };
const TAG = /<!--[\s\S]*?-->|<\/?[a-z][\w-]*(?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/iy;
const ADDRESS = /(?:https?:\/\/)[^\s<>`]*[^\s<>`.,;:!?'")\]*_]/iy;
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/iy;
const at = (pattern, text, i) => { pattern.lastIndex = i; return pattern.exec(text); };
const attribute = (tag, name) => { const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag); return found ? found[1] ?? found[2] ?? found[3] : ''; };
const wordly = char => !!char && /[\p{L}\p{N}]/u.test(char);

/** Where the bracket opened at `i` closes, or -1. */
function closing(text, i, open, close) {
  let depth = 0;
  for (let n = i; n < text.length && n < i + 4000; n++) {
    if (text[n] === '\\') n++;
    else if (text[n] === open) depth++;
    else if (text[n] === close && !--depth) return n;
  }
  return -1;
}

/** The size a tag gives its picture: { width, height }, each in pixels ("48px") or a share of the page ("50%"), as it has them. */
function sizeOf(tag) {
  const size = {};
  for (const side of ['width', 'height']) {
    const said = /^(\d{1,4})(px|%)?$/.exec(attribute(tag, side).trim());
    if (said && Number(said[1]) && !(side === 'height' && said[2] === '%')) size[side] = said[1] + (said[2] || 'px');
  }
  return size;
}

export function inlineOf(text, links = new Map(), depth = 0) {
  const pieces = [];
  let plain = '';
  const flush = () => { if (plain) pieces.push(plain); plain = ''; };
  const add = piece => { flush(); pieces.push(piece); };
  let themed = {}; // a <picture>'s sources, for the <img> after them
  const missing = new Set(); // marks looked for and not found from here on: not looked for again
  for (let i = 0; i < text.length;) {
    const char = text[i];
    if (char === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] || '')) { plain += text[i + 1]; i += 2; continue; }
    if (char === '\n' || (char === '\\' && text[i + 1] === '\n')) {
      const hard = char === '\\' || / {2,}$/.test(plain);
      plain = plain.trimEnd();
      if (hard) add({ type: 'break' }); else plain += ' ';
      i += char === '\\' ? 2 : 1;
      continue;
    }
    if (char === '`') {
      const ticks = /^`+/.exec(text.slice(i, i + 40))[0];
      let end = missing.has(ticks) ? -1 : text.indexOf(ticks, i + ticks.length);
      while (end >= 0 && text[end + ticks.length] === '`') { while (text[end] === '`') end++; end = text.indexOf(ticks, end); }
      if (end < 0) { missing.add(ticks); plain += ticks; i += ticks.length; continue; }
      const held = text.slice(i + ticks.length, end).replace(/\n/g, ' ');
      add({ type: 'code', text: /^ .*[^ ].* $/.test(held) ? held.slice(1, -1) : held });
      i = end + ticks.length;
      continue;
    }
    const image = char === '!' && text[i + 1] === '[';
    if ((image || char === '[') && depth < DEEPEST) {
      const start = image ? i + 1 : i, end = closing(text, start, '[', ']');
      if (end > 0) {
        const label = text.slice(start + 1, end);
        let to = null, after = end + 1;
        if (text[after] === '(') {
          const close = closing(text, after, '(', ')');
          if (close > 0) { to = text.slice(after + 1, close).trim().replace(/\s+(?:"[\s\S]*"|'[\s\S]*')$/, '').replace(/^<(.*)>$/, '$1'); after = close + 1; }
        } else {
          const named = /^\[([^\]]*)\]/.exec(text.slice(after, after + 200));
          to = links.get((named?.[1] || label).toLowerCase()) ?? null;
          if (to !== null && named) after += named[0].length;
        }
        if (to !== null) {
          add(image ? { type: 'image', src: to, alt: label } : { type: 'link', href: to, inline: inlineOf(label, links, depth + 1) });
          i = after;
          continue;
        }
      }
    }
    if (char === '<') {
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(text.slice(i, i + 2000));
      if (auto) { add({ type: 'link', href: auto[1], inline: [auto[1].replace(/^mailto:/i, '')] }); i += auto[0].length; continue; }
      const tag = at(TAG, text, i)?.[0];
      if (tag) {
        if (/^<img\b/i.test(tag)) add({ type: 'image', src: attribute(tag, 'src'), alt: attribute(tag, 'alt'), ...themed, ...sizeOf(tag) });
        else if (/^<source\b/i.test(tag)) { const theme = /prefers-color-scheme:\s*(dark|light)/i.exec(attribute(tag, 'media'))?.[1].toLowerCase(), src = attribute(tag, 'srcset').trim().split(/[\s,]/)[0]; if (theme && src) themed[theme] = src; }
        else if (/^<\/picture\b/i.test(tag)) themed = {};
        else if (/^<br\b/i.test(tag)) add({ type: 'break' });
        i += tag.length;
        continue;
      }
    }
    if (char === '&') {
      const found = at(ENTITY, text, i);
      const code = found && (found[1] ? Number(found[1]) : found[2] ? parseInt(found[2], 16) : 0);
      const word = !found ? null : code ? (code <= 0x10ffff ? String.fromCodePoint(code) : null) : Object.hasOwn(ENTITIES, found[3] || '') ? ENTITIES[found[3]] : null;
      if (word) { plain += word; i += found[0].length; continue; }
    }
    if (char === 'h' && !wordly(text[i - 1])) {
      const address = at(ADDRESS, text, i)?.[0];
      if (address) { add({ type: 'link', href: address, inline: [address] }); i += address.length; continue; }
    }
    if ((char === '*' || char === '_' || (char === '~' && text[i + 1] === '~')) && depth < DEEPEST) {
      const run = text[i + 1] === char ? char + char : char;
      const opens = text[i + run.length] && !/\s/.test(text[i + run.length]) && !(char === '_' && wordly(text[i - 1]));
      let end = -1;
      if (opens && !missing.has(run)) {
        for (end = text.indexOf(run, i + run.length + 1); end >= 0; end = text.indexOf(run, end + 1)) {
          if (/[\s\\]/.test(text[end - 1])) continue;
          if (char === '_' && wordly(text[end + run.length])) continue;
          if (run.length === 1 && text[end + 1] === char) { end++; continue; } // the inner of two
          if (run.length === 2 && text[end + 2] === char) end++; // ***both***: the outer two
          break;
        }
        if (end < 0) missing.add(run);
      }
      if (end > 0) {
        add({ type: char === '~' ? 'strike' : run.length === 2 ? 'strong' : 'em', inline: inlineOf(text.slice(i + run.length, end), links, depth + 1) });
        i = end + run.length;
      } else { plain += run; i += run.length; }
      continue;
    }
    plain += char;
    i++;
  }
  flush();
  return pieces;
}

/** The words of an inline, without its marks. */
export const wordsOf = inline => inline.map(piece => (typeof piece === 'string' ? piece : piece.type === 'code' ? piece.text : piece.type === 'image' ? piece.alt : piece.inline ? wordsOf(piece.inline) : ' ')).join('');
/** What `#…` a heading answers to, as GitHub names them; `used` counts those named already. */
export function slugOf(words, used = new Map()) {
  const slug = words.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ /g, '-');
  const n = used.get(slug) || 0;
  used.set(slug, n + 1);
  return n ? `${slug}-${n}` : slug;
}
/** Where a file's link goes from the file at `from`: { web }, { anchor }, { path } or null (nowhere it may go). */
export function whereTo(href, from) {
  if (/^(?:https?:\/\/|mailto:)/i.test(href)) return { web: href };
  if (href.startsWith('#')) return { anchor: href.slice(1) };
  if (!href || /^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith('//')) return null;
  let path;
  try { path = decodeURIComponent(href.replace(/[?#].*$/, '')); } catch { return null; }
  if (!path || path.includes('\0')) return null;
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of path.split('/')) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); }
  return { path: `/${parts.filter(Boolean).join('/')}` };
}

/** Whether a file is writing (a poem, a story, an essay), not notes or docs: words, pictures and quotes, no code, lists or tables. */
export function isWriting(blocks) {
  const plain = inline => inline.every(piece => typeof piece === 'string' || (piece.type !== 'code' && (!piece.inline || plain(piece.inline))));
  const words = block => (block.type === 'quote' ? block.blocks.every(words) : block.type === 'rule' || (!!block.inline && plain(block.inline)));
  return blocks.some(block => block.type === 'paragraph' || block.type === 'quote') && blocks.every(words);
}
