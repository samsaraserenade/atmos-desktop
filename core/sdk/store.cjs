'use strict';
/**
 * What an extension shows in Settings → Extensions beyond its name and one
 * line (6 Dec 2026, the store): a banner, an icon, up to four screenshots, a
 * longer About and links to its creator. All optional, in extension.json:
 *
 *   "banner":      "store/banner.webp"           shown 3:1, at least 1200 × 400 looks sharp
 *   "icon":        "icon.svg"                    (else its panel's icon)
 *   "screenshots": ["store/1.webp", "store/2.webp"]
 *   "about":       "Paragraphs, split by a blank line."
 *   "links":       { "website": "https://…", "source": "https://…", "x": "https://…",
 *                    "discord": "https://…", "support": "https://…", "docs": "https://…" }
 *
 * The packers (the SDK's pack.cjs, Atmos's pack-extensions.cjs) copy each
 * picture out of the package and put it beside it, named after it
 * (quill-0.8.0.banner.webp), with its size and SHA-256 in the index, so
 * Settings can show an extension before it's installed and check every
 * picture it downloads. Node's own modules only: this file goes into every
 * extension's .atmos-sdk folder.
 */
const crypto = require('node:crypto');
const path = require('node:path');

const IMAGE_TYPES = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' });
// An icon may be an SVG: Settings shows it in an <img>, where it can't run anything.
const ICON_TYPES = Object.freeze({ ...IMAGE_TYPES, '.svg': 'image/svg+xml' });
const LIMITS = Object.freeze({ banner: 1024 * 1024, icon: 256 * 1024, screenshot: 2 * 1024 * 1024, screenshots: 4, about: 4000 });
const LINK_KINDS = Object.freeze(['website', 'source', 'docs', 'support', 'x', 'discord']);
const ROLES = Object.freeze(['banner', 'icon', 'screenshot']);

/** A path inside the extension: relative, forward slashes, no "..". */
function isInsidePath(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    && /^[A-Za-z0-9._/-]+$/.test(value) && !value.startsWith('/')
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

function typeOf(file, role) {
  const types = role === 'icon' ? ICON_TYPES : IMAGE_TYPES;
  return types[path.posix.extname(file).toLowerCase()] || null;
}

/** An https address, or null. */
function readLink(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * extension.json's store fields: { banner, icon, screenshots, about, links }
 * (pictures as paths inside the extension) and what's wrong with them, as
 * sentences. A packer stops on a problem; Atmos leaves that field out.
 */
function readStoreManifest(manifest) {
  const problems = [];
  const picture = (value, role, label) => {
    if (value === undefined || value === null) return null;
    if (!isInsidePath(value)) { problems.push(`"${label}" must be a path inside the extension`); return null; }
    if (!typeOf(value, role)) { problems.push(`"${label}" must be ${role === 'icon' ? 'a PNG, JPEG, WebP, GIF or SVG' : 'a PNG, JPEG, WebP or GIF'} file`); return null; }
    return value;
  };
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const banner = picture(m.banner, 'banner', 'banner');
  const panelIcon = m.contributes?.panel?.icon;
  const icon = m.icon !== undefined ? picture(m.icon, 'icon', 'icon')
    : (isInsidePath(panelIcon) && typeOf(panelIcon, 'icon') ? panelIcon : null);
  let screenshots = [];
  if (m.screenshots !== undefined) {
    if (!Array.isArray(m.screenshots)) problems.push('"screenshots" must be a list of pictures');
    else {
      if (m.screenshots.length > LIMITS.screenshots) problems.push(`"screenshots" may list ${LIMITS.screenshots} pictures at most`);
      screenshots = m.screenshots.slice(0, LIMITS.screenshots).map((item, n) => picture(item, 'screenshot', `screenshots[${n}]`)).filter(Boolean);
    }
  }
  let about = null;
  if (m.about !== undefined) {
    if (typeof m.about !== 'string') problems.push('"about" must be text');
    else if (m.about.length > LIMITS.about) problems.push(`"about" is longer than ${LIMITS.about} characters`);
    else about = m.about.trim() || null;
  }
  const links = {};
  if (m.links !== undefined) {
    if (!m.links || typeof m.links !== 'object' || Array.isArray(m.links)) problems.push('"links" must be an object, as { "website": "https://…" }');
    else {
      for (const [kind, value] of Object.entries(m.links)) {
        if (!LINK_KINDS.includes(kind)) { problems.push(`"links" has "${kind}"; it may have ${LINK_KINDS.join(', ')}`); continue; }
        const url = readLink(value);
        if (!url) { problems.push(`"links.${kind}" must be an https:// address`); continue; }
        links[kind] = url;
      }
    }
  }
  return { fields: { banner, icon, screenshots, about, links }, problems };
}

/** Whether there's anything to show beyond the name and line. */
function hasStore(fields) {
  return !!(fields && (fields.banner || fields.icon || fields.screenshots?.length || fields.about || Object.keys(fields.links || {}).length));
}

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

/**
 * For a packer: an index entry's "store" block, or null when the extension
 * has none. `files` maps each file's name in the package to its bytes;
 * `stem` names the package without .atmos ("quill-0.8.0"); `write(name,
 * data)` puts a picture beside the package. Throws on a problem (a field
 * that's wrong, a picture missing or too large).
 */
function storeForIndex(manifest, files, stem, write) {
  const { fields, problems } = readStoreManifest(manifest);
  if (problems.length) throw new Error(`extension.json: ${problems.join('; ')}`);
  if (!hasStore(fields)) return null;
  const media = (file, role, suffix) => {
    const data = files.get(file);
    if (!data) throw new Error(`extension.json names ${file}, which isn't in the package`);
    const limit = LIMITS[role];
    if (data.length > limit) throw new Error(`${file} is ${Math.ceil(data.length / 1024)} KB; a ${role} may be ${limit / 1024} KB at most`);
    const name = `${stem}.${suffix}${path.posix.extname(file).toLowerCase()}`;
    write(name, data);
    return { file: name, size: data.length, sha256: sha256(data) };
  };
  const store = {};
  if (fields.banner) store.banner = media(fields.banner, 'banner', 'banner');
  if (fields.icon) store.icon = media(fields.icon, 'icon', 'icon');
  if (fields.screenshots.length) store.screenshots = fields.screenshots.map((file, n) => media(file, 'screenshot', `screenshot-${n + 1}`));
  if (fields.about) store.about = fields.about;
  if (Object.keys(fields.links).length) store.links = fields.links;
  return store;
}

/** For Atmos: an index entry's "store" block, checked; what's wrong is left out. Null when nothing's left. */
function readIndexStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return null;
  const media = (item, role) => {
    if (!item || typeof item !== 'object') return null;
    const { file, size, sha256: hash } = item;
    if (typeof file !== 'string' || !/^[A-Za-z0-9._-]+$/.test(file) || file.startsWith('.') || !typeOf(file, role)) return null;
    if (!Number.isInteger(size) || size <= 0 || size > LIMITS[role] || !/^[0-9a-f]{64}$/.test(hash || '')) return null;
    return { file, size, sha256: hash };
  };
  const out = {};
  const banner = media(store.banner, 'banner');
  if (banner) out.banner = banner;
  const icon = media(store.icon, 'icon');
  if (icon) out.icon = icon;
  const screenshots = Array.isArray(store.screenshots) ? store.screenshots.slice(0, LIMITS.screenshots).map(item => media(item, 'screenshot')).filter(Boolean) : [];
  if (screenshots.length) out.screenshots = screenshots;
  if (typeof store.about === 'string' && store.about.trim() && store.about.length <= LIMITS.about) out.about = store.about.trim();
  if (store.links && typeof store.links === 'object' && !Array.isArray(store.links)) {
    const links = {};
    for (const kind of LINK_KINDS) {
      const url = readLink(store.links[kind]);
      if (url) links[kind] = url;
    }
    if (Object.keys(links).length) out.links = links;
  }
  return Object.keys(out).length ? out : null;
}

/** A picture's MIME type, by its name; null for one Settings doesn't show. */
function mediaType(file, role) {
  return ROLES.includes(role) ? typeOf(file, role) : null;
}

module.exports = { readStoreManifest, storeForIndex, readIndexStore, mediaType, hasStore, isInsidePath, LIMITS, LINK_KINDS, ROLES };
