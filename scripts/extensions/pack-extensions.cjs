#!/usr/bin/env node
'use strict';
/**
 * Build signed .atmos packages.
 *
 *   npm run pack:extensions -- [--key <file>] [--out <dir>] [--from <folder>] [--all] [id ...]
 *
 * For each extension: copy the files a build would bundle (the same
 * filters as package.json "build.extraResources"), sign the copy with the
 * package key (scripts/extensions/extension-keys.cjs), check the signature against
 * core/trusted-keys.json, and zip it to <out>/<id>-<version>.atmos.
 * Then write <out>/index.json listing every .atmos in <out>, signed with the
 * same key: <out> is a source Atmos can install from (a folder, or the same
 * files on a web server). The index also names the Atmos version of the
 * tree it packed ("core": { "version" }, from its package.json), so an
 * older Atmos reading it says "Atmos X is available". (No "installers": an
 * Atmos up to 2.0.26 updated itself with the AppImage named there; without
 * one it says the version is available, and opens the release's page.)
 *
 *   ids      plugin or service ids; default: the released ones in release.json
 *            (none since 28 Oct: the shell is released alone, and index.json
 *            then lists no packages, only Atmos itself).
 *            --all packs every extension except system ones (they are part of Core).
 *   --from   the tree to pack (default: this repo). Point it at an export
 *            (scripts/release/export-release.cjs) to sign exactly what is published.
 *   --out    default: dist/packages. Packages and index.json already there
 *            are cleared first, so the signed index lists only this run's
 *            packages; --keep adds to them instead.
 *   --key    default: $ATMOS_SIGNING_KEY. It must be an official key in
 *            core/trusted-keys.json (--untrusted allows another, for tests).
 *   --previous  a folder or https:// source to compare with (default: the
 *            Atmos's own source in the tree's core/extension-sources.json). An
 *            extension whose files changed while its version didn't, or
 *            whose version went down, stops the run: existing installs would
 *            never see the change. --same-version allows it. Unreachable,
 *            it stops the run before anything is cleared or packed (versions
 *            unchecked could ship a change no install would ever get);
 *            --offline carries on without comparing.
 *
 *   --featured  ids, comma-separated, that Settings → Extensions shows first
 *            (Discover's wide card); ids this index doesn't list are dropped.
 *
 * The Arch package in <out> (scripts/build/build-package.sh, run first) is
 * signed with the same key: SHA256SUMS lists it, SHA256SUMS.sig is that
 * file's Ed25519 signature, and install.sh takes nothing else. A release
 * (--from another folder) needs it, built after --from's last commit
 * (--any-package allows an older one): missing, the run stops before
 * anything is cleared or packed; --no-package goes without it.
 *
 * Extensions with uncommitted changes in --from (a git checkout) are
 * refused, so what is signed is what was pushed; --allow-dirty allows it.
 * A release (--from another folder) is signed only from a clean checkout whose
 * commit GitHub's tests passed for (scripts/release/ci-green.cjs);
 * --any-tests allows it.
 * The index's "core" names --from's commit ("commit"), so a release can be
 * traced to the exact source it was packed from.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadSigningKey, repo } = require('./signing-key.cjs');
const { createHasher, listFiles, IGNORED_NAMES } = require('../../core/plugins/extension-integrity.cjs');
const crypto = require('crypto');
const { signExtension, verifyExtension, loadTrustedKeys, signIndex, SIGNATURE_FILE, keyIdFor } = require('../../core/plugins/extension-signing.cjs');
const { packFolder, readPackage, PACKAGE_EXTENSION } = require('../../core/plugins/extension-package.cjs');
const { MANIFEST_FILES, manifestFile } = require('../../core/plugins/manifest-file.cjs');

const fail = message => { console.error(`pack: ${message}`); process.exit(1); };
const { spawnSync } = require('child_process');
const { compareVersions } = require('../../core/plugins/extension-version.cjs');
const { notReady } = require('../release/ci-green.cjs');
const { storeForIndex } = require('../../core/sdk/store.cjs');
// The pictures buildIndex puts beside each package (store.cjs): "quill-0.8.0.banner.webp".
const STORE_MEDIA = /^[a-z0-9-]+-\d[^/]*\.(banner|icon|screenshot-\d)\.(png|jpe?g|webp|gif|svg)$/;
const FLAGS = { '--all': 'all', '--keep': 'keep', '--untrusted': 'untrusted', '--same-version': 'sameVersion', '--allow-dirty': 'allowDirty', '--no-package': 'noPackage', '--any-package': 'anyPackage', '--any-tests': 'anyTests', '--offline': 'offline' };

/** electron-builder style glob (relative to the kind folder) → RegExp. */
function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i += 1; }
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

/** Exclusion patterns per kind, from package.json build.extraResources. */
function bundleFilters(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const filters = {};
  for (const resource of pkg.build?.extraResources || []) {
    const kind = path.basename(resource.from);
    filters[kind] = (resource.filter || []).filter(glob => glob.startsWith('!')).map(glob => globToRegExp(glob.slice(1)));
  }
  return filters;
}

/** Copy the files of <root>/<kind>/<id> a build would bundle into dest. */
function copyBundled(root, kind, id, dest, filters) {
  const src = path.join(root, kind, id);
  const excluded = filters[kind] || [];
  let count = 0;
  for (const rel of listFiles(src)) {
    if (excluded.some(re => re.test(`${id}/${rel}`))) continue;
    const target = path.join(dest, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(src, ...rel.split('/')), target);
    count += 1;
  }
  // Atmos before 2.0.30 reads extension.json: the same bytes under that name (pack.cjs does this too).
  const [now, before] = MANIFEST_FILES.map(name => path.join(dest, name));
  if (fs.existsSync(now) && !fs.existsSync(before)) { fs.copyFileSync(now, before); count += 1; }
  return count;
}

function parseArgs(argv) {
  const args = {
    ids: [], all: false, keep: false, untrusted: false, sameVersion: false, allowDirty: false, noPackage: false, anyPackage: false, anyTests: false, offline: false, previous: null, featured: null,
    key: process.env.ATMOS_SIGNING_KEY || null, out: path.join(repo, 'dist', 'packages'), from: repo,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLAGS[arg]) args[FLAGS[arg]] = true;
    else if (arg === '--featured') {
      if (!argv[i + 1]) fail(`${arg} needs a value`);
      args.featured = argv[i += 1].split(',').map(id => id.trim()).filter(Boolean);
    } else if (['--key', '--out', '--from', '--previous'].includes(arg)) {
      if (!argv[i + 1]) fail(`${arg} needs a value`);
      const value = argv[i += 1];
      args[arg.slice(2)] = /^https:\/\//i.test(value) ? value : path.resolve(value);
    } else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else args.ids.push(arg);
  }
  return args;
}

/** [{ kind: 'plugins'|'services', id }] to pack. */
function selectExtensions(root, { ids, all }) {
  const manifestOf = (kind, id) => {
    const file = manifestFile(path.join(root, kind, id));
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  };
  const present = kind => (fs.existsSync(path.join(root, kind)) ? fs.readdirSync(path.join(root, kind)) : []).filter(id => manifestOf(kind, id));
  let chosen;
  if (ids.length) {
    chosen = ids.map(id => {
      const kinds = ['plugins', 'services'].filter(kind => present(kind).includes(id));
      if (!kinds.length) fail(`no extension called '${id}' in ${root}`);
      if (kinds.length > 1) fail(`'${id}' is both a plugin and a service; rename one`);
      return { kind: kinds[0], id };
    });
  } else if (all) {
    chosen = ['plugins', 'services'].flatMap(kind => present(kind).map(id => ({ kind, id })));
  } else {
    const release = JSON.parse(fs.readFileSync(path.join(root, 'release.json'), 'utf8'));
    chosen = ['plugins', 'services'].flatMap(kind => (release[kind] || []).map(id => ({ kind, id })));
  }
  return chosen.filter(({ kind, id }) => {
    const manifest = manifestOf(kind, id);
    if (manifest.tier === 'system') {
      if (ids.includes(id)) console.log(`  skipping ${id}: system extensions are part of Core, not packages`);
      return false;
    }
    return true;
  }).map(item => ({ ...item, manifest: manifestOf(item.kind, item.id) }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const selected = selectExtensions(args.from, args);
  // Named or --all and none there: a mistake. Released, none: the shell alone, its index still written.
  if (!selected.length && (args.ids.length || args.all)) fail('nothing to pack');
  if (!selected.length) console.log('  no extensions released (release.json): index.json names Atmos alone');
  for (const { kind, id, manifest } of selected) {
    if (!/^\d+\.\d+\.\d+/.test(manifest.version || '')) fail(`${kind}/${id} has no "version" in plugin.json`);
    if (manifest.publisher !== 'atmos') fail(`${kind}/${id} must have "publisher": "atmos"`);
  }
  if (!args.allowDirty) {
    const dirty = uncommitted(args.from, selected);
    if (dirty.length) fail(`uncommitted changes in ${dirty.join(', ')} (commit them, or --allow-dirty)`);
  }
  // The Arch package, found (or refused) before anything is cleared or packed.
  const core = coreOf(args.from);
  // A release is another folder's (Atmos Public); this repository's own is a try, never published.
  if (args.anyTests || path.resolve(args.from) === path.resolve(repo)) console.log("  not for release: GitHub's tests weren't asked about");
  else {
    const reason = await notReady(args.from);
    if (reason) fail(`not ready to release: ${reason} (--any-tests to pack anyway)`);
  }
  const archPackages = core ? findArchPackages(args, core.version) : [];
  // What the source published last, read (or refused) before anything is cleared.
  const previous = await previousIndex(args);
  const privateKey = await loadSigningKey(args.key);
  const trustedKeys = loadTrustedKeys([path.join(repo, 'core', 'trusted-keys.json')]);
  const keyId = keyIdFor(crypto.createPublicKey(privateKey));
  if (!trustedKeys.get(keyId)?.release && !args.untrusted) {
    fail(`key ${keyId} is not an official key in core/trusted-keys.json, so every Atmos would refuse these packages and their index (--untrusted to pack anyway, for tests)`);
  }
  const filters = bundleFilters(args.from);
  const ignored = ignoredPacked(args.from, selected, filters);
  if (ignored.length) {
    fail(`files git ignores would be packed: ${ignored.slice(0, 10).join(', ')}${ignored.length > 10 ? ` and ${ignored.length - 10} more` : ''} (delete them, or leave them out in package.json build.extraResources)`);
  }
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-pack-'));
  fs.mkdirSync(args.out, { recursive: true });
  if (!args.keep) {
    const old = fs.readdirSync(args.out).filter(file => file.endsWith(PACKAGE_EXTENSION) || ['index.json', 'SHA256SUMS', 'SHA256SUMS.sig'].includes(file) || STORE_MEDIA.test(file));
    for (const file of old) fs.rmSync(path.join(args.out, file));
    if (old.length) console.log(`  cleared ${old.length} file${old.length === 1 ? '' : 's'} from ${path.relative(process.cwd(), args.out) || '.'}`);
  }
  const written = [];
  let untrusted = false;
  try {
    for (const { kind, id, manifest } of selected) {
      const singular = kind === 'plugins' ? 'plugin' : 'service';
      const dir = path.join(staging, kind, id);
      const files = copyBundled(args.from, kind, id, dir, filters);
      const hasher = createHasher(null);
      signExtension(dir, { kind: singular, id, privateKey, hasher });
      const check = verifyExtension(dir, { kind: singular, id, manifest, trustedKeys, hasher });
      if (check.status !== 'verified') untrusted = true;
      const out = path.join(args.out, `${id}-${manifest.version}${PACKAGE_EXTENSION}`);
      const buffer = packFolder(dir, listFiles);
      fs.writeFileSync(out, buffer);
      written.push({ kind: singular, id, version: manifest.version, out, sha256: crypto.createHash('sha256').update(buffer).digest('hex') });
      const size = fs.statSync(out).size;
      console.log(`  ${path.relative(process.cwd(), out)}  ${files} files, ${(size / 1024).toFixed(0)} KB${check.status === 'verified' ? '' : `  (${check.reason})`}`);
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  const problems = compareWithPrevious(previous, written);
  if (problems.length && !args.sameVersion) {
    for (const { out } of written) fs.rmSync(out, { force: true });
    fail(`${problems.join('; ')}. Existing installs only update to a higher version: bump "version" in plugin.json (or --same-version). Nothing was written.`);
  }
  const index = buildIndex(args.out, privateKey, 'Atmos', { core, featured: args.featured });
  console.log(`  ${path.relative(process.cwd(), path.join(args.out, 'index.json'))}  ${index.packages.length} packages, signed`);
  if (archPackages.length) signPackages(args.out, archPackages, privateKey);
  if (untrusted) console.log('pack: packed with --untrusted: Atmos will refuse these packages unless it trusts the key (--trusted-keys, unpackaged).');
}

/** Stops the run if `file` was built before --from's last commit (unless --any-package). */
function checkBuiltAfterCommit(args, file, how) {
  const commit = spawnSync('git', ['log', '-1', '--format=%ct'], { cwd: args.from, encoding: 'utf8' });
  const committedAt = commit.status === 0 ? Number(commit.stdout.trim()) * 1000 : NaN;
  if (!args.anyPackage && Number.isFinite(committedAt) && fs.statSync(file).mtimeMs < committedAt) {
    fail(`${file} is older than the last commit in ${args.from}, so it may not be what was published: build it again (${how} there), or --any-package`);
  }
}

/** The Arch package of `version` in <out>, under both its names; [] without one, which a release can't be. */
function findArchPackages(args, version) {
  if (args.noPackage) return [];
  const newest = 'atmos-desktop-x86_64.pkg.tar.zst';
  const there = fs.existsSync(args.out) ? fs.readdirSync(args.out).filter(file => /^atmos-desktop-.*\.pkg\.tar\.zst$/.test(file)) : [];
  if (!there.length && path.resolve(args.from) === path.resolve(repo)) return [];
  const named = there.filter(file => file !== newest);
  if (named.length !== 1 || !named[0].startsWith(`atmos-desktop-${version}-`) || !there.includes(newest)) {
    fail(`${args.out} needs the Arch package of ${version}, alone and under both its names: scripts/build/build-package.sh ${args.out} first (in ${args.from}), or --no-package`);
  }
  for (const file of there) checkBuiltAfterCommit(args, path.join(args.out, file), 'scripts/build/build-package.sh');
  return [named[0], newest];
}

/** SHA256SUMS for `files` in `dir`, and SHA256SUMS.sig: what install.sh checks a package against. */
function signPackages(dir, files, privateKey) {
  const sums = files.map(file => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'));
  if (new Set(sums).size !== 1) fail(`${files.join(' and ')} aren't the same package: scripts/build/build-package.sh again`);
  const list = Buffer.from(files.map((file, i) => `${sums[i]}  ${file}\n`).join(''));
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), list);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.sig'), crypto.sign(null, list, privateKey));
  console.log(`  ${path.relative(process.cwd(), path.join(dir, 'SHA256SUMS'))}  the Arch package, signed`);
}

/** Selected extensions (as "plugins/<id>") with uncommitted changes in `root`, if it is a git checkout. */
function uncommitted(root, selected) {
  const paths = selected.map(({ kind, id }) => `${kind}/${id}`);
  const status = spawnSync('git', ['status', '--porcelain', '--', ...paths], { cwd: root, encoding: 'utf8' });
  if (status.status !== 0) return []; // not a git checkout
  const changed = status.stdout.split('\n').filter(Boolean).map(line => line.slice(3).replace(/^"|"$/g, ''));
  return paths.filter(prefix => changed.some(file => file === prefix || file.startsWith(`${prefix}/`)));
}

/**
 * Files git ignores under the selected extensions that would still be packed
 * (no build filter leaves them out): a .env, a key, a cache, signed into a
 * public package otherwise. `git status` doesn't list ignored files, so the
 * check above can't see them. Empty if `root` isn't a git checkout.
 */
function ignoredPacked(root, selected, filters) {
  const paths = selected.map(({ kind, id }) => `${kind}/${id}`);
  // No extensions (the shell released alone): nothing of theirs packed. Without
  // paths git would list every ignored file in the checkout (dist/ and all).
  if (!paths.length) return [];
  const listed = spawnSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ...paths], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (listed.status !== 0) return [];
  return listed.stdout.split('\0').filter(Boolean).filter(file => {
    const [kind, id, ...rest] = file.split('/');
    if (rest.some(name => IGNORED_NAMES.has(name))) return false;
    return !(filters[kind] || []).some(re => re.test(`${id}/${rest.join('/')}`));
  });
}

/** The index a source published last; throws if it can't be read. */
async function readPreviousIndex(location) {
  try {
    if (/^https:\/\//i.test(location)) {
      const response = await fetch(new URL('index.json', location.endsWith('/') ? location : `${location}/`), { redirect: 'follow' });
      if (response.status === 404) return { packages: [] };
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    }
    const file = path.join(location, 'index.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { packages: [] };
  } catch (error) {
    throw new Error(`couldn't read the previous index at ${location} (${error.message})`);
  }
}

/**
 * { location, index } of what the previous source published (--previous, or
 * the Atmos's own source in --from's core/extension-sources.json), or null when
 * there is none to compare with. Unreachable, it stops the run, unless
 * --offline.
 */
async function previousIndex(args, { read = readPreviousIndex, stop = fail } = {}) {
  let location = args.previous;
  if (!location) {
    try {
      location = JSON.parse(fs.readFileSync(path.join(args.from, 'core', 'extension-sources.json'), 'utf8')).sources?.[0]?.location || null;
    } catch { location = null; }
  }
  if (!location || (!/^https:\/\//i.test(location) && path.resolve(location) === path.resolve(args.out))) return null;
  try {
    return { location, index: await read(location) };
  } catch (error) {
    if (!args.offline) return stop(`${error.message}, so versions can't be compared with what was published. Nothing was written (--offline to pack without comparing)`);
    console.log(`pack: ${error.message}; versions not compared (--offline)`);
    return null;
  }
}

/**
 * Packages whose version stayed the same while their files changed, or went
 * down, compared with what the previous source published.
 */
function compareWithPrevious(previous, written) {
  if (!previous) return [];
  const problems = [];
  for (const item of written) {
    const before = (previous.index.packages || []).find(pkg => pkg.kind === item.kind && pkg.id === item.id);
    if (!before) continue;
    const order = compareVersions(item.version, before.version);
    if (order < 0) problems.push(`${item.id} ${item.version} is older than the published ${before.version}`);
    else if (order === 0 && before.sha256 && before.sha256 !== item.sha256) problems.push(`${item.id} changed but is still ${item.version}`);
  }
  if (!problems.length) console.log(`  compared with ${previous.location}: versions ok`);
  return problems;
}

/**
 * { version, commit } of the Atmos in `root`: its package.json's version,
 * and the commit it is checked out at (none outside a git checkout), or null.
 */
function coreOf(root) {
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version || '')) return null;
    // Only a checkout of its own: a plain folder inside another repo (an
    // export under .tmp, say) would otherwise be given that repo's commit.
    const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    const top = git(['rev-parse', '--show-toplevel']);
    const ownCheckout = top.status === 0 && fs.realpathSync.native(top.stdout.trim()) === fs.realpathSync.native(root);
    const head = ownCheckout ? git(['rev-parse', 'HEAD']) : null;
    const commit = head?.status === 0 ? head.stdout.trim() : '';
    return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit) ? { version, commit } : { version };
  } catch {
    return null;
  }
}

/**
 * Write <dir>/index.json for the .atmos files in <dir>, signed. `core`
 * ({ version }) is the newest Atmos, for "Atmos X is available"; Atmos 0.12
 * and older ignore it.
 *
 * index.json for every .atmos in `dir`: what the manager needs to choose a
 * package without downloading it (kind, id, version, compatibility,
 * dependencies) and to check it once downloaded (size, SHA-256).
 */
function buildIndex(dir, privateKey, name = 'Atmos', { core = null, featured = null } = {}) {
  const packages = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(PACKAGE_EXTENSION)).sort()) {
    const buffer = fs.readFileSync(path.join(dir, file));
    const entries = new Map(readPackage(buffer).map(entry => [entry.name, entry.data]));
    const manifest = JSON.parse(MANIFEST_FILES.map(name => entries.get(name)).find(Boolean).toString('utf8'));
    const signature = JSON.parse(entries.get(SIGNATURE_FILE).toString('utf8'));
    const item = {
      kind: signature.payload.kind,
      id: signature.payload.id,
      version: manifest.version,
      publisher: manifest.publisher,
      displayName: manifest.displayName || null,
      description: manifest.description || null,
      apiVersion: manifest.apiVersion,
      requires: manifest.requires || {},
      engines: manifest.engines || null,
      dependencies: manifest.dependencies || {},
      // What Settings shows before it's installed (store.cjs): what it asks for, its signer, its pictures beside it.
      permissions: manifest.permissions || null,
      keyId: signature.keyId || null,
      store: storeForIndex(manifest, entries, file.slice(0, -PACKAGE_EXTENSION.length), (name, data) => fs.writeFileSync(path.join(dir, name), data)),
      file,
      size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    };
    for (const key of Object.keys(item)) if (item[key] === null || item[key] === undefined) delete item[key];
    packages.push(item);
  }
  // The extensions Settings → Extensions shows first (Discover's wide card), those this index lists.
  const shown = (featured || []).filter(id => packages.some(item => item.id === id));
  const index = signIndex({ format: 1, name, generated: new Date().toISOString(), ...(core ? { core } : {}), ...(shown.length ? { featured: shown } : {}), packages }, privateKey);
  fs.writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify(index, null, 1)}\n`);
  return index;
}

module.exports = { bundleFilters, copyBundled, buildIndex, coreOf };

if (require.main === module) main().catch(error => fail(error.message));
