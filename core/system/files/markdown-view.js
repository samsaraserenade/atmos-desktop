/**
 * A Markdown file formatted, in Atmos Files' code view (code-view.js puts it
 * where the file's text is, beside the same outline). markdown.js reads it;
 * every piece is made here as an element with its words put in as text, so
 * nothing in the file runs or styles anything.
 *
 * Writing (a poem, a story: no code, lists or tables) is set as a page: serif, larger, a narrow column.
 *
 * Pictures beside the file are shown by Files' own tokens (api.media). One on
 * the web isn't fetched: looking at a file tells nobody. Its name links to it.
 */
import { languageOf, lexLine } from './code.js';
import { isWriting, markdownOf, slugOf, whereTo, wordsOf } from './markdown.js';

const NAMES = { javascript: 'js', typescript: 'ts', python: 'py', shell: 'sh', console: 'sh', rust: 'rs', golang: 'go', 'c++': 'cpp' };
const MARKS = { strong: 'strong', em: 'em', strike: 's' };

/**
 * The view: { element, show(text), go(line), line (the file's line at its top), keep() (scrolled back to where
 * it was: a hidden box forgets) }. `path` the file's; `openPath(path)` a link to another file, if it may go there.
 */
export function createMarkdownView({ api, path, openPath = null, onScroll = () => {} }) {
  const element = document.createElement('div');
  element.className = 'files-md';
  element.tabIndex = 0;
  const sheet = document.createElement('div');
  sheet.className = 'files-md-sheet';
  element.append(sheet);
  let places = [];         // [element, the line it starts on], down the page
  let anchors = new Map();
  let slugs = new Map();
  let kept = 0;
  const pictures = new Map(); // path → its address (a promise), so a change to the text asks for none again

  const make = (tag, className = '', ...held) => { const made = document.createElement(tag); if (className) made.className = className; made.append(...held); return made; };
  const at = (made, line) => { places.push([made, line]); return made; };

  /** Whether the theme's ink is light: a dark theme. */
  const isDark = () => { const [r, g, b] = getComputedStyle(element).getPropertyValue('--ink-rgb').split(',').map(Number); return r + g + b > 382; };
  function picture({ src: usual, alt, dark, light, width, height }) {
    const src = (isDark() ? dark : light) || usual;
    const to = whereTo(src, path);
    const name = alt || src.split('/').pop() || 'Picture';
    if (to?.web) return link({ href: src, inline: [name] });
    const held = make('span', 'files-md-missing', name);
    if (!to?.path || !api.media) return held;
    if (!pictures.has(to.path)) pictures.set(to.path, api.media(to.path).then(media => (media.kind === 'image' ? media.url : null)).catch(() => null));
    void pictures.get(to.path).then(url => {
      if (!url) return;
      const image = make('img');
      image.alt = alt;
      image.draggable = false;
      if (width) image.style.width = width;
      if (height) image.style.height = height;
      image.addEventListener('error', () => image.replaceWith(held), { once: true });
      image.src = url;
      held.replaceWith(image);
    });
    return held;
  }
  function link({ href, inline }) {
    const to = whereTo(href, path);
    if (!to || (to.path && !openPath)) return make('span', '', ...inside(inline));
    const made = make('a', '', ...inside(inline));
    made.href = to.web || '#';
    made.title = href;
    made.draggable = false;
    made.addEventListener('click', event => {
      event.preventDefault();
      if (to.web) window.open(to.web, '_blank', 'noopener'); // Atmos hands it to your browser
      else if (to.path) openPath(to.path);
      else { const heading = anchors.get(decodeURI(to.anchor).toLowerCase()); if (heading) scrollTo(heading); }
    });
    made.addEventListener('auxclick', event => event.preventDefault());
    return made;
  }
  const inside = inline => inline.map(piece => {
    if (typeof piece === 'string') return piece;
    if (piece.type === 'code') return make('code', '', piece.text);
    if (piece.type === 'break') return make('br');
    if (piece.type === 'image') return picture(piece);
    if (piece.type === 'link') return link(piece);
    return make(MARKS[piece.type], '', ...inside(piece.inline));
  });

  function codeOf({ language: name, text }) {
    const held = make('code');
    const language = name && languageOf(`x.${NAMES[name] || name}`, text);
    if (!language) held.append(text);
    else {
      let open = [];
      for (const line of text.split('\n')) {
        let done = 0;
        const read = lexLine(language, line, open);
        open = read.open;
        for (const [from, to, kind] of read.tokens) { if (from > done) held.append(line.slice(done, from)); held.append(make('span', `files-code-${kind}`, line.slice(from, to))); done = to; }
        held.append(`${line.slice(done)}\n`);
      }
    }
    return make('pre', '', held);
  }
  function draw(block) {
    switch (block.type) {
      case 'heading': {
        const made = at(make(`h${block.level}`, '', ...inside(block.inline)), block.line);
        anchors.set(slugOf(wordsOf(block.inline), slugs), made);
        return made;
      }
      case 'code': return at(codeOf(block), block.line);
      case 'rule': return at(make('hr'), block.line);
      case 'quote': return make('blockquote', '', ...block.blocks.map(draw));
      case 'list': {
        const made = make(block.ordered ? 'ol' : 'ul');
        if (block.start !== 1) made.start = block.start;
        for (const item of block.items) {
          const row = at(make('li'), item.line);
          if (item.done !== null) { row.className = 'files-md-task'; row.append(make('i', item.done ? 'is-done' : '')); }
          // An item of one paragraph is its words, close to the next.
          item.blocks.forEach((held, n) => { if (!n && held.type === 'paragraph') row.append(...inside(held.inline)); else row.append(draw(held)); });
          made.append(row);
        }
        return made;
      }
      case 'table': {
        const row = (tag, cells) => make('tr', '', ...cells.map((cell, n) => { const made = make(tag, '', ...inside(cell)); if (block.align[n]) made.style.textAlign = block.align[n]; return made; }));
        return at(make('div', 'files-md-table', make('table', '', make('thead', '', row('th', block.head)), make('tbody', '', ...block.rows.map(cells => row('td', cells))))), block.line);
      }
      default: return at(make('p', '', ...inside(block.inline)), block.line);
    }
  }

  const topOf = made => made.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
  const scrollTo = made => { element.scrollTop = Math.max(0, topOf(made) - 14); };
  element.addEventListener('scroll', () => { if (!element.clientHeight) return; kept = element.scrollTop; onScroll(); }, { passive: true });

  return {
    element,
    show(text) {
      places = [];
      anchors = new Map();
      slugs = new Map();
      const blocks = markdownOf(text);
      element.classList.toggle('is-writing', isWriting(blocks));
      sheet.replaceChildren(...blocks.map(draw));
    },
    go(line) {
      let found = null;
      for (const [made, from] of places) if (from <= line) found = made; else break;
      if (found && line > 0) scrollTo(found); else element.scrollTop = 0;
    },
    get line() {
      let low = 0, high = places.length;
      if (element.scrollTop <= 0) return 0;
      const edge = element.scrollTop + 16;
      while (low < high) { const middle = (low + high) >> 1; if (topOf(places[middle][0]) <= edge) low = middle + 1; else high = middle; }
      return low ? places[low - 1][1] : 0;
    },
    keep() { element.scrollTop = kept; },
  };
}
