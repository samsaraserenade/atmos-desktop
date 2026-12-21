/**
 * Code in Atmos Files' text look (21 December 2026): which language a file is
 * in, a line of it cut into coloured pieces, and its outline (its sections,
 * classes and functions, and how long each is). No page here: code-view.js
 * draws it.
 *
 * It colours, it doesn't parse: one line at a time, with what the line before
 * left open (a comment, a template string) handed on, so a long file is only
 * read as far down as it's looked at. What it can't tell stays plain ink.
 */
import { inlineOf, wordsOf } from './markdown.js';
const words = text => new Set(text.split(' '));
const C_LIKE = { line: ['//'], block: ['/*', '*/'], quotes: '"\'' };
const JS = {
  ...C_LIKE, template: true, regex: true, outline: 'js',
  keywords: words('abstract as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface let new of private protected public readonly return set static super switch this throw try type typeof var void while with yield'),
  constants: words('true false null undefined NaN Infinity'),
};
const LANGUAGES = {
  js: JS,
  python: {
    line: ['#'], quotes: '"\'', triple: true, outline: 'python',
    keywords: words('and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self try while with yield'),
    constants: words('True False None'),
  },
  cpp: {
    ...C_LIKE, preprocessor: true, outline: 'cpp',
    keywords: words('alignas auto bool break case catch char class co_await co_return co_yield concept const constexpr continue decltype default delete do double else enum explicit export extern final float for friend goto if inline int long mutable namespace new noexcept operator override private protected public register requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typename union unsigned using virtual void volatile while'),
    constants: words('true false nullptr NULL'),
  },
  rust: {
    ...C_LIKE, quotes: '"', outline: 'rust',
    keywords: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'),
    constants: words('true false None Some Ok Err'),
  },
  go: {
    ...C_LIKE, raw: true, outline: 'go',
    keywords: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
    constants: words('true false nil iota'),
  },
  gdscript: {
    line: ['#'], quotes: '"\'', triple: true, outline: 'gdscript',
    keywords: words('and as await break class class_name const continue elif else enum extends for func if in is match not or pass return self signal static super var while'),
    constants: words('true false null PI TAU INF'),
  },
  lua: {
    line: ['--'], block: ['--[[', ']]'], quotes: '"\'', outline: 'lua',
    keywords: words('and break do else elseif end for function goto if in local not or repeat return then until while'),
    constants: words('true false nil'),
  },
  shell: {
    line: ['#'], spacedComment: true, quotes: '"\'', variables: true, outline: 'shell',
    keywords: words('break case continue do done elif else esac exit export fi for function if in local readonly return select set shift source then trap until unset while'),
    constants: words('true false'),
  },
  css: { block: ['/*', '*/'], quotes: '"\'', css: true, outline: 'css', keywords: new Set(), constants: new Set() },
  json: { ...C_LIKE, quotes: '"', keys: true, outline: 'json', keywords: new Set(), constants: words('true false null') },
  config: { line: ['#', ';'], spacedComment: true, quotes: '"\'', settings: true, outline: 'config', keywords: new Set(), constants: words('true false yes no on off null') },
  markup: { markup: true, outline: 'markup', keywords: new Set(), constants: new Set() },
  markdown: { markdown: true, outline: 'markdown', keywords: new Set(), constants: new Set() },
};
const BY_EXTENSION = {
  js: 'js', cjs: 'js', mjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
  py: 'python', pyw: 'python',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', frag: 'cpp', vert: 'cpp', glsl: 'cpp',
  rs: 'rust', go: 'go', gd: 'gdscript', lua: 'lua',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  css: 'css', json: 'json', jsonc: 'json', atmosproj: 'json',
  toml: 'config', ini: 'config', conf: 'config', cfg: 'config', yaml: 'config', yml: 'config', desktop: 'config', service: 'config',
  html: 'markup', htm: 'markup', xhtml: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
  md: 'markdown', markdown: 'markdown',
};
const BY_NAME = { PKGBUILD: 'shell', '.bashrc': 'shell', '.zshrc': 'shell', '.bash_profile': 'shell', '.profile': 'shell' };
const LONGEST = 5000; // a line longer than this is a packed file: shown plain and wrapped, as text

/** The language `name` is in (its first line asked when the name doesn't say), or null: plain text. */
export function languageOf(name, text = '') {
  const base = String(name).split('/').pop();
  const extension = /\.([^.]+)$/.exec(base)?.[1].toLowerCase();
  let id = BY_NAME[base] || (extension && Object.hasOwn(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : null);
  if (!id) {
    const first = /^#!.*?\b(node|python|bash|zsh|sh|lua)[\d.]*\b/.exec(text.slice(0, 200))?.[1];
    if (first) id = { node: 'js', python: 'python', lua: 'lua' }[first] || 'shell';
  }
  if (!id) return null;
  for (let at = 0; at <= text.length;) {
    const next = text.indexOf('\n', at);
    if ((next < 0 ? text.length : next) - at > LONGEST) return null;
    if (next < 0) break;
    at = next + 1;
  }
  return LANGUAGES[id];
}

const WORD = /[A-Za-z_$][\w$]*/y;
const NUMBER = /(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[A-Za-z%]*/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*/y;
const VARIABLE = /\$(?:\{[^}]*\}|\w+|[@*#?$!-])/y;
const CSS_WORD = /@?-{0,2}[A-Za-z_][\w-]*/y;
const HEX = /#[\da-fA-F]{3,8}\b/y;
const match = (pattern, line, at) => { pattern.lastIndex = at; return pattern.exec(line)?.[0] || ''; };
const REGEX_AFTER = words('return typeof case in of delete void throw new else do yield await');

/**
 * One line in pieces: { tokens: [[from, to, kind]], open }. `open` is what the line before left open (a list,
 * innermost last; [] for nothing) and what this one leaves. Kinds: comment, string, keyword, number, call, heading.
 */
export function lexLine(language, line, open = []) {
  const tokens = [];
  const add = (from, to, kind) => { if (to > from) tokens.push([from, to, kind]); };
  if (language.markdown) return markdownLine(line, open, add, tokens);
  if (language.markup) return markupLine(line, open, add, tokens);
  let at = 0;
  let before = ''; // the last thing that wasn't a space: tells a regex from a division
  while (at < line.length) {
    const top = open[open.length - 1];
    if (top?.end) { // in a comment or a string over several lines
      const end = line.indexOf(top.end, at);
      const to = end < 0 ? line.length : end + top.end.length;
      add(at, to, top.kind);
      at = to;
      if (end >= 0) { open = open.slice(0, -1); before = top.kind === 'comment' ? before : 'x'; }
      continue;
    }
    if (top?.template) {
      let to = at;
      while (to < line.length && line[to] !== '`' && !line.startsWith('${', to)) to += line[to] === '\\' ? 2 : 1;
      to = Math.min(to, line.length);
      if (line[to] === '`') { add(at, to + 1, 'string'); at = to + 1; open = open.slice(0, -1); before = 'x'; }
      else if (to < line.length) { add(at, to, 'string'); at = to + 2; open = [...open, { braces: 0 }]; before = '{'; }
      else { add(at, to, 'string'); at = to; }
      continue;
    }
    const char = line[at];
    if (char === ' ' || char === '\t') { at++; continue; }
    if (language.block && line.startsWith(language.block[0], at)) {
      const from = at;
      const end = line.indexOf(language.block[1], at + language.block[0].length);
      at = end < 0 ? line.length : end + language.block[1].length;
      add(from, at, 'comment');
      if (end < 0) open = [...open, { end: language.block[1], kind: 'comment' }];
      continue;
    }
    if (language.line?.some(mark => line.startsWith(mark, at)) && (!language.spacedComment || at === 0 || /\s/.test(line[at - 1]))) {
      add(at, line.length, 'comment');
      break;
    }
    if (language.triple && (line.startsWith('"""', at) || line.startsWith("'''", at))) {
      const mark = line.slice(at, at + 3);
      const end = line.indexOf(mark, at + 3);
      const to = end < 0 ? line.length : end + 3;
      add(at, to, 'string');
      at = to;
      if (end < 0) open = [...open, { end: mark, kind: 'string' }];
      before = 'x';
      continue;
    }
    if (char === '`' && language.template) { add(at, at + 1, 'string'); at++; open = [...open, { template: true }]; continue; }
    if (char === '`' && language.raw) {
      const end = line.indexOf('`', at + 1);
      add(at, end < 0 ? line.length : end + 1, 'string');
      if (end < 0) { open = [...open, { end: '`', kind: 'string' }]; break; }
      at = end + 1;
      continue;
    }
    if (language.quotes?.includes(char)) {
      let to = at + 1;
      while (to < line.length && line[to] !== char) to += line[to] === '\\' ? 2 : 1;
      to = Math.min(to + 1, line.length);
      const key = language.keys && /^\s*:/.test(line.slice(to));
      add(at, to, key ? 'call' : 'string');
      at = to;
      before = 'x';
      continue;
    }
    if (language.regex && char === '/' && (!before || '(,=:[!&|?{};+-*%~^<>'.includes(before) || REGEX_AFTER.has(before))) {
      const found = match(REGEX, line, at);
      if (found) { add(at, at + found.length, 'string'); at += found.length; before = 'x'; continue; }
    }
    if (language.preprocessor && char === '#' && !line.slice(0, at).trim()) {
      const found = /^#\s*\w+/.exec(line.slice(at))?.[0] || '#';
      add(at, at + found.length, 'keyword');
      at += found.length;
      continue;
    }
    if (language.variables && char === '$') {
      const found = match(VARIABLE, line, at);
      if (found) { add(at, at + found.length, 'number'); at += found.length; continue; }
    }
    if (language.css) {
      const hex = char === '#' ? match(HEX, line, at) : '';
      if (hex && /:[^{]*$/.test(line.slice(0, at))) { add(at, at + hex.length, 'number'); at += hex.length; continue; }
      const word = match(CSS_WORD, line, at);
      if (word) {
        const start = !before || before === '{' || before === ';';
        if (word[0] === '@') add(at, at + word.length, 'keyword');
        else if (start && /^\s*:(?!:)/.test(line.slice(at + word.length)) && !/^[^;}]*\{/.test(line.slice(at + word.length))) add(at, at + word.length, 'call');
        at += word.length;
        before = 'x';
        continue;
      }
    }
    if (language.settings && !before) {
      const section = /^\[+[^\]]*\]+/.exec(line.slice(at))?.[0];
      const key = section ? '' : /^(?:-\s+)?[\w."'/-]+(?=\s*[=:])/.exec(line.slice(at))?.[0];
      if (section || key) { const long = (section || key).length; add(at, at + long, section ? 'keyword' : 'call'); at += long; before = 'x'; continue; }
    }
    if (char >= '0' && char <= '9') {
      const found = match(NUMBER, line, at);
      add(at, at + found.length, 'number');
      at += found.length;
      before = 'x';
      continue;
    }
    const word = match(WORD, line, at);
    if (word) {
      const member = before === '.'; // x.default, x.of: a name there, not the keyword
      const kind = member ? null : language.keywords.has(word) ? 'keyword' : language.constants.has(word) ? 'number' : null;
      if (kind) add(at, at + word.length, kind);
      else if (line[at + word.length] === '(') add(at, at + word.length, 'call');
      at += word.length;
      before = kind === 'keyword' ? word : 'x';
      continue;
    }
    // The end of a ${…} in a template string: its own braces counted, back to the string at the last.
    if (top && 'braces' in top) {
      if (char === '{') open = [...open.slice(0, -1), { braces: top.braces + 1 }];
      else if (char === '}') open = top.braces ? [...open.slice(0, -1), { braces: top.braces - 1 }] : open.slice(0, -1);
    }
    before = char === ')' || char === ']' ? 'x' : char;
    at++;
  }
  return { tokens, open };
}

const TAG = /<\/?[A-Za-z][\w:.-]*/y;
const DECLARED = /<[!?][\w-]+/y; // <!DOCTYPE, <?xml
const ATTRIBUTE = /[^\s=>"'/]+/y;
const UNQUOTED = /[^\s"'>]+/y;
const ENTITY = /&#?\w+;/y;
/** What a <script> or <style> holds: its `type` or `lang` says; null for one that isn't code (a template). */
const heldBy = (tag, type) => (tag === 'style' ? LANGUAGES.css : /json|importmap/i.test(type) ? LANGUAGES.json : !type || /javascript|ecmascript|module|babel|^[jt]sx?$|typescript/i.test(type) ? JS : null);

/**
 * HTML and XML: tags, their attributes and values, comments; and the code in a <script> or a <style> as its own
 * language, `inner` being what that one left open.
 */
function markupLine(line, open, add, tokens) {
  let at = 0;
  const swap = entry => { open = [...open.slice(0, -1), ...(entry ? [entry] : [])]; };
  while (at < line.length) {
    const top = open[open.length - 1];
    if (top?.end) { // a comment, or a value over several lines
      const end = line.indexOf(top.end, at);
      const to = end < 0 ? line.length : end + top.end.length;
      add(at, to, top.kind);
      at = to;
      if (end >= 0) swap(null);
      continue;
    }
    if (top?.held) {
      const end = line.toLowerCase().indexOf(`</${top.held}`, at);
      const to = end < 0 ? line.length : end;
      if (top.language) {
        const { tokens: inside, open: inner } = lexLine(top.language, line.slice(at, to), top.inner);
        for (const [from, until, kind] of inside) add(at + from, at + until, kind);
        if (end < 0) swap({ ...top, inner });
      }
      if (end >= 0) swap(null);
      at = to;
      continue;
    }
    const char = line[at];
    if (top?.tag) {
      if (char === '>') {
        const holds = (top.tag === 'script' || top.tag === 'style') && line[at - 1] !== '/';
        swap(holds ? { held: top.tag, language: heldBy(top.tag, top.type), inner: [] } : null);
        at++;
      } else if (char === '"' || char === "'") {
        const end = line.indexOf(char, at + 1);
        const to = end < 0 ? line.length : end + 1;
        add(at, to, 'string');
        if (top.attribute === 'type' || top.attribute === 'lang') swap({ ...top, type: line.slice(at + 1, to - 1) });
        if (end < 0) open = [...open, { end: char, kind: 'string' }];
        at = to;
      } else if (char === '=') {
        at++;
        while (line[at] === ' ') at++;
        const value = match(UNQUOTED, line, at);
        add(at, at + value.length, 'string');
        at += value.length;
      } else {
        const name = match(ATTRIBUTE, line, at);
        if (name && char !== ' ' && char !== '?') { add(at, at + name.length, 'call'); swap({ ...top, attribute: name.toLowerCase() }); }
        at += name.length || 1;
      }
      continue;
    }
    if (line.startsWith('<!--', at)) { open = [...open, { end: '-->', kind: 'comment' }]; continue; }
    if (line.startsWith('<![CDATA[', at)) { open = [...open, { end: ']]>', kind: 'string' }]; continue; }
    const tag = match(TAG, line, at) || match(DECLARED, line, at);
    if (tag) {
      add(at, at + tag.length, 'keyword');
      at += tag.length;
      open = [...open, { tag: tag.slice(1).toLowerCase() }];
      continue;
    }
    const entity = char === '&' ? match(ENTITY, line, at) : '';
    if (entity) { add(at, at + entity.length, 'number'); at += entity.length; continue; }
    const next = line.slice(at + 1).search(/[<&]/);
    at = next < 0 ? line.length : at + 1 + next;
  }
  return { tokens, open };
}

function markdownLine(line, open, add, tokens) {
  const fence = /^\s*(```|~~~)/.exec(line)?.[1];
  if (open.length) {
    add(0, line.length, 'string');
    return { tokens, open: fence === open[0].fence ? [] : open };
  }
  if (fence) { add(0, line.length, 'string'); return { tokens, open: [{ fence }] }; }
  if (/^#{1,6}\s/.test(line)) add(0, line.length, 'heading');
  else if (/^\s*>/.test(line)) add(0, line.length, 'comment');
  else for (const found of line.matchAll(/`[^`]+`|\]\([^)]*\)/g)) add(found.index, found.index + found[0].length, 'string');
  return { tokens, open };
}

// ── The outline ──────────────────────────────────────────────────────────────
const SECTION = /^\s*(?:\/\/|\/\*+|#|--)\s*(?:─{2,}|={2,}|-{2,}|—{2,})\s+(.*?[\p{L}\d].*?)\s*[─=—-]*\s*(?:\*\/)?\s*$/u;
const NOT_NAMES = words('if for while switch catch return function else do with super constructor_ sizeof defined');
const OUTLINES = {
  js: [
    ['function', /^(\s*)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/],
    ['class', /^(\s*)(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface)\s+([\w$]+)/],
    ['function', /^(\s*)(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/],
    ['function', /^(\s+)(?:(?:static|async|get|set|public|private|protected|override)\s+)*\*?(#?[\w$]+)\s*\([^;]*\)\s*(?::[^{;]+)?\{\s*(?:\/\/.*)?$/],
  ],
  python: [['function', /^(\s*)(?:async\s+)?def\s+(\w+)/], ['class', /^(\s*)class\s+(\w+)/]],
  cpp: [
    ['class', /^(\s*)(?:typedef\s+)?(?:template\s*<[^>]*>\s*)?(?:class|struct|union|enum(?:\s+class)?|namespace)\s+([\w:]+)[^;()]*$/],
    ['function', /^()(?!#|using\b|typedef\b)(?:[\w:<>,*&\s[\]]+[\s*&])?(~?[\w:~]+)\s*\([^;]*$/],
  ],
  rust: [['function', /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:const\s+|async\s+|unsafe\s+)*fn\s+(\w+)/], ['class', /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod|impl(?:<[^>]*>)?)\s+([^{;]+?)\s*[{;(]?$/]],
  go: [['function', /^()func\s+(?:\([^)]*\)\s*)?(\w+)/], ['class', /^()type\s+(\w+)/]],
  gdscript: [['function', /^(\s*)(?:static\s+)?func\s+(\w+)/], ['class', /^(\s*)class(?:_name)?\s+(\w+)/]],
  lua: [['function', /^(\s*)(?:local\s+)?function\s+([\w.:]+)/]],
  shell: [['function', /^(\s*)(?:function\s+)?([\w:-]+)\s*\(\)/]],
  css: [['class', /^()(@(?:media|container|supports|keyframes|layer)[^{]*?)\s*\{/]],
  json: [['class', /^( {1,2}|\t)"([^"]+)"\s*:/]],
  config: [
    ['class', /^()\[+([^\]]+)\]+\s*(?:[#;].*)?$/],                                   // [section]
    ['class', /^(\s*)([\w.:-]+(?:[ \t]+[^\s{}=#;]+)*)\s*=?\s*\{\s*(?:#.*)?$/],        // block {
    ['class', /^( {0,2})([\w.-]+):\s*(?:#.*)?$/],                                    // key: with more under it
  ],
};
// A page: its landmarks, its scripts and styles, and what has an id (named "tag #id").
const LANDMARK = /^\s*<(head|body|header|nav|main|section|article|aside|footer|form|dialog|template|script|style)(?=[\s>])/i;
const WITH_ID = /^\s*<([a-z][\w:-]*)\b[^>]*?\sid\s*=\s*["']?([^\s"'>]+)/i;
OUTLINES.config[0][1].heads = true; // it holds what follows, to the next one
OUTLINES.js[3][1].method = true; // go() { } in a class or an object: not a name of its own
const MOST = 3000; // entries at most

/**
 * The outline of `lines`: [{ name, kind: 'section' | 'class' | 'function', line, end, depth, method? }], in order; `line`
 * and `end` count from 0, both within it. `opens[i]`, what was open as line i began (lexLine), so nothing
 * inside a comment or a string is taken for code.
 */
export function outlineOf(language, lines, opens) {
  const found = [];
  let closes = null; // a page's tags: where each ends (closeOf)
  // In a page, a <script>'s or a <style>'s lines are read as what they hold.
  const heldAt = i => { const top = opens[i]?.[opens[i].length - 1]; return top?.held ? top : null; };
  const inCode = i => { const held = heldAt(i), open = held ? held.inner : opens[i], top = open?.[open.length - 1]; return held?.language === null ? false : !top || 'braces' in top; };
  const indentOf = line => { let n = 0; for (const char of line) { if (char === ' ') n++; else if (char === '\t') n += 4; else break; } return n; };
  if (language.markdown) {
    lines.forEach((line, i) => {
      const heading = inCode(i) && /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
      if (heading && found.length < MOST) found.push({ name: wordsOf(inlineOf(heading[2])).trim() || heading[2], kind: heading[1].length === 1 ? 'section' : 'class', line: i, end: lines.length - 1, depth: Math.max(0, heading[1].length - 2), level: heading[1].length });
    });
    found.forEach((entry, i) => { const next = found.slice(i + 1).find(other => other.level <= entry.level); if (next) entry.end = next.line - 1; });
    return found.map(({ level, ...entry }) => entry);
  }
  for (let i = 0; i < lines.length && found.length < MOST; i++) {
    if (!inCode(i)) continue;
    const line = lines[i];
    if (line.length > 400) continue;
    const here = heldAt(i)?.language || language;
    if (here.markup) {
      const id = WITH_ID.exec(line), tag = id?.[1] || LANDMARK.exec(line)?.[1];
      if (tag) found.push({ name: id ? `${tag} #${id[2]}` : tag.toLowerCase(), kind: 'class', line: i, end: closeOf(i, tag), depth: 0 });
      continue;
    }
    const patterns = OUTLINES[here.outline] || [];
    const section = SECTION.exec(line);
    if (section) { found.push({ name: section[1].replace(/\s*[─=—]+$/u, ''), kind: 'section', line: i, end: lines.length - 1, depth: 0 }); continue; }
    if (/^\s*(?:\/\/|\/\*|\*|#(?!!)|--)/.test(line)) continue;
    for (const [kind, pattern] of patterns) {
      const hit = pattern.exec(line);
      if (!hit || NOT_NAMES.has(hit[2])) continue;
      found.push({ name: hit[2].trim(), kind, line: i, end: pattern.heads ? headEnd(i, pattern) : endOf(i), depth: 0, ...(pattern.method ? { method: true } : {}) });
      break;
    }
  }
  // A tag ends at its own closing one: every tag of the page paired once, those in comments and scripts passed over.
  function closeOf(start, tag) {
    if (!closes) {
      closes = new Map();
      const waiting = [];
      lines.forEach((line, i) => {
        if (!line.includes('<')) return;
        for (const [from, to, kind] of lexLine(language, line, opens[i]).tokens) {
          if (kind !== 'keyword' || line[from] !== '<') continue;
          const name = line.slice(from, to).toLowerCase();
          if (name[1] !== '/') { waiting.push({ name: name.slice(1), line: i }); continue; }
          const at = waiting.findLastIndex(open => open.name === name.slice(2));
          if (at < 0) continue;
          const key = `${waiting[at].line} ${waiting[at].name}`;
          closes.set(key, Math.max(i, closes.get(key) ?? 0));
          waiting.length = at;
        }
      });
    }
    return closes.get(`${start} ${tag.toLowerCase()}`) ?? start;
  }
  function headEnd(start, pattern) {
    let last = start;
    for (let i = start + 1; i < lines.length; i++) {
      if (inCode(i) && pattern.test(lines[i])) break;
      if (lines[i].trim() && !/^\s*[#;]/.test(lines[i])) last = i; // a comment over the next one is the next one's
    }
    return last;
  }
  // A block ends where a line stands as far left as its first one again (its closing bracket's line included).
  function endOf(start) {
    const own = indentOf(lines[start]);
    let last = start;
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (!inCode(i)) { last = i; continue; }
      if (indentOf(line) > own || /^\s*(?:\{|[)\]].*\{\s*$)/.test(line)) { last = i; continue; }
      return /^\s*(?:[})\]]|end\b)/.test(line) ? i : last;
    }
    return last;
  }
  const around = [];
  let section = null;
  for (const entry of found) {
    if (entry.kind === 'section') { if (section) section.end = entry.line - 1; section = entry; continue; }
    while (around.length && around[around.length - 1].end < entry.line) around.pop();
    entry.depth = around.length;
    around.push(entry);
  }
  return found;
}
