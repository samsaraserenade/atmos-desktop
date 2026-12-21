/**
 * What uses what in a file of code (21 December 2026): which of its outline's
 * functions and classes each one names. No page here: code-view.js lights them.
 *
 * It goes by names, not by running or type-checking anything, so it says only
 * what it can stand behind: a name in a comment or a string isn't a use, nor
 * is another object's `x.save()`, a key, or a parameter or variable of the
 * same name. One it can't tell is left out.
 */
import { lexLine } from './code.js';

const LINKED = new Set(['js', 'python', 'cpp', 'rust', 'go', 'gdscript', 'lua', 'shell']);
const NAME = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
const SHELL_NAME = /[\w:-]+/g;
const OWN = /(?:\b(?:this|self|cls)\s*(?:\?\.|\.|->)|\bSelf::)\s*#?$/;
const COMMAND = /(?:^|[;|&({!`]|\b(?:then|do|else|elif|if|while|until|time|trap))\s*$/;

/** The part of an entry's name others call it by: "CA::run" → "run", "M:open" → "open". */
const shortOf = (language, name) => (language.outline === 'shell' ? name : name.split(/::|[.:]/).pop().replace(/^[~#]/, ''));

/**
 * The uses in `lines`, in order: [{ line, from, to, by, entry }]: at `line`, columns `from` to `to`, the entry `by`
 * (its index in `entries`, the innermost there; -1 outside them all) names `entry`. `entries` and `opens` as
 * code.js outlineOf has them.
 */
export function linksOf(language, lines, opens, entries) {
  if (!LINKED.has(language.outline)) return [];
  const kind = language.outline;
  const byName = new Map();
  const parents = entries.map(() => -1);
  const inside = lines.map(() => -1); // the innermost entry each line is in
  entries.forEach((entry, i) => {
    if (entry.kind === 'section') return;
    parents[i] = inside[entry.line];
    for (let line = entry.line; line <= entry.end; line++) inside[line] = i;
    const name = shortOf(language, entry.name);
    if (byName.has(name)) byName.get(name).push(i); else byName.set(name, [i]);
  });
  if (!byName.size) return [];

  const ownerOf = i => entries[i].name.split('::').slice(0, -1).join('::'); // C++'s "CA" of "CA::run"
  const within = (i, line) => i < 0 || (entries[i].line <= line && entries[i].end >= line);
  /** The entry `name` means at `line`, after the text `before` it; -1 when that can't be told. */
  function meant(name, line, before, after) {
    const found = byName.get(name);
    const by = inside[line];
    const own = OWN.test(before);
    const member = !own && /(?:[^.]|^)\.\s*#?$|->\s*$/.test(before);
    const scope = /([\w$]+)\s*(?:::|\.|:)\s*$/.exec(before)?.[1]; // "Store" of Store.open
    let best = -1;
    for (const i of found) {
      const parent = parents[i];
      const inClass = parent >= 0 && entries[parent].kind === 'class';
      let fits;
      if (kind === 'lua' && /[.:]/.test(entries[i].name)) fits = before.endsWith(entries[i].name.slice(0, -name.length)) || (own && within(parent, line));
      else if (own) fits = inClass ? within(parent, line) : kind === 'gdscript' ? parent < 0 : kind === 'cpp' && by >= 0 && ownerOf(i) !== '' && ownerOf(i) === ownerOf(by);
      else if (scope && inClass && entries[parent].name.split(/[\s<]/)[0] === scope) fits = true;
      else if (/::\s*$/.test(before)) fits = kind === 'cpp' && ownerOf(i).split('::').pop() === scope;
      else if (member) fits = kind === 'go' && found.length === 1 && /^\s*\(/.test(after);
      else if (entries[i].method) fits = false;
      else if (inClass) fits = (kind === 'cpp' || kind === 'gdscript') && within(parent, line);
      else if (kind === 'cpp' && ownerOf(i)) fits = by >= 0 && ownerOf(i) === ownerOf(by);
      else fits = within(parent, line);
      if (fits && (best < 0 || (entries[i].kind === entries[best].kind ? parents[i] > parents[best] : entries[i].kind === 'class'))) best = i;
    }
    return best;
  }

  const links = [];
  const hidden = new Set(); // "by name": a parameter or variable there, not the entry
  const shell = kind === 'shell';
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line];
    if (!text || text.length > 5000) continue;
    const by = inside[line];
    const starts = by >= 0 && entries[by].line === line ? by : -1; // the line it's declared on
    const quiet = lexLine(language, text, opens[line]).tokens.filter(([, , is]) => is === 'comment' || is === 'string');
    let named = false;
    let at = 0;
    for (const hit of text.matchAll(shell ? SHELL_NAME : NAME)) {
      const name = hit[0], from = hit.index, to = from + name.length;
      while (at < quiet.length && quiet[at][1] <= from) at++;
      if (at < quiet.length && quiet[at][0] <= from) continue;
      if (!byName.has(name)) continue;
      const before = text.slice(0, from), after = text.slice(to);
      if (starts >= 0) {
        // Its own name, where it's declared; then its parameters, which hide what else has theirs.
        if (!named && name === shortOf(language, entries[starts].name)) { named = true; continue; }
        const args = named || entries[starts].kind !== 'function' ? before.replace(/^.*?\(/, '(') : '';
        if (args.startsWith('(') && !args.includes(')') && !/[=:]\s*$/.test(args)) { hidden.add(`${by} ${name}`); continue; }
      }
      if (entries.some((entry, i) => entry.line === line && i !== starts && shortOf(language, entry.name) === name)) continue;
      if (kind === 'js' && /^\s*:(?!:)/.test(after) && !before.includes('?')) continue;               // a key
      if (kind === 'python' && /^\s*=(?!=)/.test(after) && /[(,]\s*$/.test(before)) continue;          // a keyword argument
      if (shell && (!COMMAND.test(before) || /^\s*(?:=|\(\))/.test(after))) continue;                  // a word, not a command
      if (/\b(?:const|let|var|local|mut)\s+(?:[{[][^=]*)?$/.test(before)) { hidden.add(`${by} ${name}`); continue; }
      const entry = meant(name, line, before, after);
      if (entry >= 0 && entry !== by) links.push({ line, from, to, by, entry, name });
    }
  }
  /** Whether a function round the use has a parameter or variable of that name (nearer than the entry). */
  const isHidden = link => {
    for (let i = link.by; i >= 0 && i !== parents[link.entry]; i = parents[i]) if (hidden.has(`${i} ${link.name}`)) return true;
    return false;
  };
  return links.filter(link => !isHidden(link)).map(({ name, ...link }) => link);
}

/**
 * What to light for `entries[picked]`: { users, used } (sets of entries that use it, or anything in it; and that
 * it uses, outside itself) and `marks`, the uses themselves.
 */
export function connectionsOf(entries, links, picked) {
  const { line, end } = entries[picked];
  const has = at => at >= line && at <= end;
  const isIn = i => i === picked || (entries[i].kind !== 'section' && has(entries[i].line));
  const group = entries[picked].kind !== 'function';
  const users = new Set(), used = new Set(), marks = [];
  for (const link of links) {
    const from = has(link.line);
    const to = group ? isIn(link.entry) : link.entry === picked;
    if (from === to) continue; // neither side, or all inside it
    marks.push(link);
    if (from) used.add(link.entry); else if (link.by >= 0) users.add(link.by);
  }
  return { users, used, marks };
}
