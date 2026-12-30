'use strict';
/**
 * What must never reach the public repo, and a scan for it.
 *
 * Terms come from this repo at a commit: the id of every extension folder
 * that release.json does not release (and the same id with spaces, and its
 * displayName) unless release.json "export.public" names it (released
 * before, or to be released on its own: its name is no secret; 28 Oct, the
 * shell is released alone); the same for every extension in the folders
 * release.json "export.extensions" names, relative to the repo (since 3 Nov
 * each extension is a repository of its own there: ../atmos-extensions/<repo>,
 * its manifest at the top or under plugins/<id> and services/<id>; a
 * repository's own id is its folder's name less "atmos-"): there, its place
 * ("atmos-weather", "services/charting") and its displayName as it's written
 * ("=Weather": a name is a word too, "weather" a variable's); your own git email
 * when it is not a GitHub no-reply address, anything listed in release.json
 * "export.forbid", and the lines of the gitignored .release-guard.local.
 * Matching is of whole words (a term "part" isn't found in "partial"),
 * case-insensitive but for a term written "=Like this", and on plain text
 * files only.
 *
 * Used by scripts/release/publish-release.cjs before it commits, and written into
 * the public checkout's .git for its pre-push hook (scripts/release/pre-push-guard.cjs).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { MANIFEST_FILES, manifestFile } = require('../../core/plugins/manifest-file.cjs');

const NOREPLY = /@users\.noreply\.github\.com$/i;

function forbiddenTerms(repo, ref = 'HEAD') {
  const git = (...cmd) => execFileSync('git', cmd, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
  const release = JSON.parse(git('show', `${ref}:release.json`));
  const released = new Set([...release.plugins.map(id => `plugins/${id}`), ...release.services.map(id => `services/${id}`)]);
  // Not released with this one, yet no secret (export.public: "plugins/<id>", "services/<id>").
  const known = new Set(Array.isArray(release.export?.public) ? release.export.public : []);
  const terms = new Set();
  const folders = new Set(git('ls-tree', '-r', '--name-only', ref).split('\n')
    .map(file => file.split('/')).filter(parts => (parts[0] === 'plugins' || parts[0] === 'services') && parts.length > 2)
    .map(parts => `${parts[0]}/${parts[1]}`));
  const secret = (id, name) => {
    terms.add(id);
    if (id.includes('-')) terms.add(id.replace(/-/g, ' '));
    if (typeof name === 'string' && name.trim()) terms.add(name.trim());
  };
  for (const folder of folders) {
    if (released.has(folder) || known.has(folder)) continue;
    let name = null;
    for (const file of MANIFEST_FILES) try { name ||= JSON.parse(git('show', `${ref}:${folder}/${file}`)).displayName; } catch { /* no manifest or no displayName */ }
    secret(folder.split('/')[1], name);
  }
  // In repositories of their own: public by id, whichever of plugins/ or services/ export.public says.
  const knownIds = new Set([...known, ...released].map(folder => folder.split('/').pop()));
  for (const dir of Array.isArray(release.export?.extensions) ? release.export.extensions : []) {
    for (const { id, name, place } of extensionsIn(path.resolve(repo, dir))) {
      if (knownIds.has(id)) continue;
      terms.add(place);
      if (typeof name === 'string' && name.trim()) terms.add(`=${name.trim()}`);
    }
  }
  let email = '';
  try { email = git('config', 'user.email').trim(); } catch { /* none set */ }
  if (email && !NOREPLY.test(email)) terms.add(email);
  for (const extra of (release.export && release.export.forbid) || []) if (extra) terms.add(String(extra));
  for (const extra of localTerms(repo)) terms.add(extra);
  return [...terms].filter(term => term.replace(/^=/, '').length >= 3).sort();
}

/**
 * The extensions in `dir`, a folder of their repositories: [{ id, name, place }], each repository's own (plugin.json
 * at its top; its id the folder's name less "atmos-", its place the folder's name) and those under its plugins/<id> and
 * services/<id> (their place "plugins/<id>", "services/<id>"). None when there's no such folder (a checkout without
 * the extensions beside it).
 */
function extensionsIn(dir) {
  const found = [];
  const manifest = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const folders = folder => { try { return fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); } catch { return []; } };
  for (const repoName of folders(dir)) {
    const top = manifest(manifestFile(path.join(dir, repoName)));
    if (top) found.push({ id: repoName.replace(/^atmos-/, ''), name: top.displayName, place: repoName });
    for (const kind of ['plugins', 'services']) {
      for (const id of folders(path.join(dir, repoName, kind))) {
        const inner = manifest(manifestFile(path.join(dir, repoName, kind, id)));
        if (inner) found.push({ id, name: inner.displayName, place: `${kind}/${id}` });
      }
    }
  }
  return found;
}

/**
 * Whether `text` mentions `term`, as a whole word (letters and digits either side make it another): case-insensitive,
 * or as it's written for "=Term".
 */
function mentions(text, term) {
  const exact = term.startsWith('=');
  const escaped = (exact ? term.slice(1) : term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, exact ? 'u' : 'iu').test(text);
}

/**
 * Terms from .release-guard.local in the repo's working tree: one per line,
 * # for comments. Gitignored, so private values (a server address, a local
 * path) can be refused without being written into a published file.
 */
function localTerms(repo) {
  let text = '';
  try { text = fs.readFileSync(path.join(repo, '.release-guard.local'), 'utf8'); } catch { return []; }
  return text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

/** Every file under <dir> (skipping .git, node_modules, dist) that contains a term. */
function scanTree(dir, terms) {
  const hits = [];
  const walk = (folder, rel) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
      const full = path.join(folder, entry.name);
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { walk(full, name); continue; }
      if (!entry.isFile()) continue;
      const bytes = fs.readFileSync(full);
      if (bytes.subarray(0, 8000).includes(0)) continue; // binary
      const lines = bytes.toString('utf8').split('\n');
      lines.forEach((line, index) => {
        for (const term of terms) {
          if (mentions(line, term)) hits.push({ file: name, line: index + 1, term, text: line.trim().slice(0, 120) });
        }
      });
    }
  };
  walk(dir, '');
  return hits;
}

function isNoreply(email) { return NOREPLY.test(email || ''); }

module.exports = { forbiddenTerms, scanTree, isNoreply, extensionsIn, mentions };
