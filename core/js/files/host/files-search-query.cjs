'use strict';
/**
 * Atmos Files' fast search (docs/ATMOS_FILES.md, Phase 1, fast search): what
 * a query says. Pure: no index, no disk, no clock (`now` is given).
 *
 *   photo beach            every word in the name, any case, any order
 *   "summer 2025"          a phrase, as typed (spaces included)
 *   -draft                 a word (or phrase, or glob) the name hasn't
 *   *.png  IMG_????.jpg    a glob: the whole name (* any run, ? one character)
 *   ext:png,jpg            its extension (one of them)
 *   type:image             its kind (from its extension, as the index's facts: image, video,
 *                          audio, document, archive, code, other; folder)
 *   size:>10mb size:<1gb   its size (b, kb, mb, gb, tb: 1024s, as Files shows sizes)
 *   modified:<7d           changed within the last 7 days (h, d, w, mo, y); >7d: longer ago
 *   modified:>2026-01-01   changed after a day (<: before it)
 *   in:Pictures in:~/Music in a folder of that name, or under that path
 *   project:atmos          in a code project of that name (or path under home)
 *   #racing  -#old         tagged racing; not tagged old (files-tags.cjs: the tag
 *                          cleaned the same way; "#open world" quoted: #"open world")
 *
 * No regular expressions. Limits: 200 characters, 16 terms.
 */
const F = require('./files-index-facts.cjs');
const { cleanTag } = require('./files-tags.cjs');

const MAX_QUERY = 200;
const MAX_TERMS = 16;
const FILTERS = Object.freeze(['ext', 'type', 'size', 'modified', 'in', 'project']);
const TYPES = Object.freeze([...F.TYPE_NAMES, 'folder']);
const UNITS = Object.freeze({ b: 1, k: 1024, kb: 1024, m: 1024 ** 2, mb: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3, t: 1024 ** 4, tb: 1024 ** 4 });
const HOUR = 3600e3, DAY = 24 * HOUR;
const SPANS = Object.freeze({ h: HOUR, d: DAY, w: 7 * DAY, mo: 30 * DAY, y: 365 * DAY });
const CONTROL = /[\u0000-\u001f\u007f]/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Its pieces: words, "quoted phrases" (a key's value may be quoted too: in:"My Files"), each perhaps after a '-'. */
function tokens(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && text[i] === ' ') i++;
    if (i >= text.length) break;
    let token = '', quoted = false;
    const opensQuoted = text[i] === '"' || (text[i] === '-' && text[i + 1] === '"');
    while (i < text.length && text[i] !== ' ') {
      if (text[i] === '"') {
        const end = text.indexOf('"', i + 1);
        const stop = end < 0 ? text.length : end;
        token += text.slice(i + 1, stop);
        quoted = true;
        i = stop + 1;
      } else {
        token += text[i++];
      }
    }
    out.push({ token, quoted, opensQuoted });
  }
  return out;
}

/** A glob's matcher (the whole name, lower case): * any run, ? one character; nothing else special. */
function globMatcher(glob) {
  const parts = glob.split('*');
  const piece = (text, at, part) => {
    if (at + part.length > text.length) return false;
    for (let i = 0; i < part.length; i++) if (part[i] !== '?' && part[i] !== text[at + i]) return false;
    return true;
  };
  return text => {
    let at = 0;
    if (parts.length === 1) return text.length === glob.length && piece(text, 0, glob);
    if (!piece(text, 0, parts[0])) return false;
    at = parts[0].length;
    for (let p = 1; p < parts.length - 1; p++) {
      const part = parts[p];
      if (!part) continue;
      let found = -1;
      for (let i = at; i + part.length <= text.length; i++) if (piece(text, i, part)) { found = i; break; }
      if (found < 0) return false;
      at = found + part.length;
    }
    const last = parts.at(-1);
    return text.length - last.length >= at && piece(text, text.length - last.length, last);
  };
}
/** A glob's longest run of plain characters (what the index looks for first), lower case. */
const globLiteral = glob => glob.split(/[*?]/).sort((a, b) => b.length - a.length)[0] || '';

function sizeFilter(value) {
  const match = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)([a-z]*)$/.exec(value);
  if (!match || !(match[3] in UNITS || match[3] === '')) return null;
  return { op: match[1] || '>=', bytes: Number(match[2]) * UNITS[match[3] || 'b'] };
}
function modifiedFilter(value, now) {
  const span = /^(>|<)?(\d+(?:\.\d+)?)(h|d|w|mo|y)$/.exec(value);
  // <7d: changed less than 7 days ago (after now − 7d); >7d: longer ago.
  if (span) { const at = now - Number(span[2]) * SPANS[span[3]]; return (span[1] || '<') === '<' ? { after: at } : { before: at }; }
  const day = /^(>|<)?(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) {
    const at = new Date(Number(day[2]), Number(day[3]) - 1, Number(day[4])).getTime();
    if (!Number.isFinite(at)) return null;
    return (day[1] || '>') === '>' ? { after: at } : { before: at };
  }
  return null;
}

/**
 * What a query asks: { terms: [{ text, glob, phrase }], excludes: [{ text,
 * glob }], filters: { ext, type, size, modified, in, project }, tags:
 * { include, exclude } (cleaned tags), problems:
 * [what wasn't understood], text } (every text lower case). Throws EINVAL
 * for a query too long, with control characters, or of too many terms.
 */
function parseQuery(query, { now = Date.now() } = {}) {
  if (typeof query !== 'string' || query.length > MAX_QUERY || CONTROL.test(query) || !query.isWellFormed()) throw fail('EINVAL', 'Not a search');
  const parts = tokens(query.trim());
  if (parts.length > MAX_TERMS) throw fail('EINVAL', 'Too many words');
  const out = { terms: [], excludes: [], filters: {}, tags: { include: [], exclude: [] }, problems: [], text: '' };
  for (const { token: raw, quoted, opensQuoted } of parts) {
    if (!raw) continue;
    const negative = raw.startsWith('-') && raw.length > 1;
    const token = negative ? raw.slice(1) : raw;
    // A tag: #racing, -#old, #"open world" (a quoted "#name" alone is a name).
    if (token.startsWith('#') && token.length > 1 && !opensQuoted) {
      const tag = cleanTag(token.slice(1));
      const list = negative ? out.tags.exclude : out.tags.include;
      if (!tag) out.problems.push(raw);
      else if (!list.includes(tag)) list.push(tag);
      continue;
    }
    const colon = token.indexOf(':');
    const key = colon > 0 ? token.slice(0, colon).toLowerCase() : null;
    if (key && FILTERS.includes(key) && !negative) {
      const value = token.slice(colon + 1).trim();
      const lower = value.toLowerCase();
      let filter = null;
      if (key === 'ext') filter = lower ? lower.split(',').map(each => each.replace(/^\./, '')).filter(Boolean) : null;
      else if (key === 'type') { const type = lower.replace(/s$/, ''); filter = TYPES.includes(type) ? type : null; }
      else if (key === 'size') filter = sizeFilter(lower);
      else if (key === 'modified') filter = modifiedFilter(lower, now);
      else if (key === 'in' || key === 'project') filter = lower ? lower.replace(/\/+$/, '') || '/' : null;
      if (filter === null || (Array.isArray(filter) && !filter.length)) out.problems.push(raw);
      else if (key === 'size' || key === 'modified') (out.filters[key] ??= []).push(filter);
      else out.filters[key] = filter;
      continue;
    }
    const lower = token.toLowerCase();
    const term = { text: lower, glob: !quoted && /[*?]/.test(lower), phrase: quoted };
    (negative ? out.excludes : out.terms).push(term);
  }
  out.text = out.terms.map(term => term.text).join(' ');
  return out;
}

const SEPARATORS = new Set([' ', '.', '_', '-', '(', ')', '[', ']', '{', '}', ',', '+', '&', '\'', '"', '#', '@', '~']);
/** Whether `at` in `name` begins a word (its start, after a separator, or a lower-to-upper case change in `original`). */
function wordStart(name, at, original = null) {
  if (at === 0) return true;
  if (SEPARATORS.has(name[at - 1])) return true;
  if (original && original.length === name.length) {
    const before = original[at - 1], here = original[at];
    if (before !== before.toUpperCase() && here !== here.toLowerCase()) return true;
  }
  return false;
}

/**
 * How a name (lower case; `original` its own case) matches the query's
 * terms: -1 if it doesn't; else its tier, 0 best: the whole query is the
 * whole name; 1 the name starts with the first term; 2 every term begins a
 * word; 3 a part of the name. Excludes are checked here too.
 */
function tierOf(spec, name, original = null) {
  for (const term of spec.excludes) if (term.glob ? (term.matcher ??= globMatcher(term.text))(name) : name.includes(term.text)) return -1;
  if (!spec.terms.length) return 3;
  let allWordStarts = true;
  for (const term of spec.terms) {
    if (term.glob) { if (!(term.matcher ??= globMatcher(term.text))(name)) return -1; continue; }
    let at = name.indexOf(term.text);
    if (at < 0) return -1;
    let starts = false;
    while (at >= 0 && !starts) { starts = wordStart(name, at, original); if (!starts) at = name.indexOf(term.text, at + 1); }
    if (!starts) allWordStarts = false;
  }
  if (name === spec.text) return 0;
  const first = spec.terms[0];
  if (first.glob ? spec.terms.length === 1 : name.startsWith(first.text)) return 1;
  return allWordStarts ? 2 : 3;
}

/** Where the terms are in a name (lower case): [[start, end], …], merged, at most 16 (globs aren't marked). */
function rangesOf(spec, name) {
  const found = [];
  for (const term of spec.terms) {
    if (term.glob || !term.text) continue;
    const at = name.indexOf(term.text);
    if (at >= 0) found.push([at, at + term.text.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]); else merged.push([...range]);
  }
  return merged.slice(0, 16);
}

/** What the index looks for first: the longest plain run among the terms (lower case), or '' (look at every name). */
function anchorOf(spec) {
  let best = '';
  for (const term of spec.terms) {
    const literal = term.glob ? globLiteral(term.text) : term.text;
    if (literal.length > best.length) best = literal;
  }
  return best;
}

module.exports = { TYPES, parseQuery, tierOf, rangesOf, anchorOf, globMatcher };
