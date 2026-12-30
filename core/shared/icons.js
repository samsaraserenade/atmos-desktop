/**
 * Icons in the shell's windows: only what Core makes, checked again here.
 * A panel's icon is markup (an extension's mask image, or Core's own SVG);
 * an app's is a data: URL of a PNG or SVG image.
 */
export const ICON_DATA = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;
const EXTENSION_ICON = /^<span class="atmos-extension-icon" aria-hidden="true" style="--atmos-extension-icon:url\('atmos-ext:\/\/[^'"()\\\s<>]+'\)"><\/span>$/;
const SVG_ELEMENTS = new Set(['svg', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g']);
const SVG_ATTRIBUTES = new Set(['viewBox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points', 'aria-hidden', 'xmlns', 'class']);

/**
 * An app's icon (a data: URL) as markup: an <img> for an app's own picture
 * (native apps': colour icons), or, `mono`, Atmos's own monochrome icon
 * drawn as a mask in the text colour, so it follows the theme (Audio
 * Player's and Matrix Chat's are drawn in black; as an <img> they stayed so).
 */
export function imageIcon(url, { mono = false, fallback = '' } = {}) {
  if (typeof url !== 'string' || !ICON_DATA.test(url)) return fallback;
  return mono ? `<span class="atmos-extension-icon" aria-hidden="true" style="--atmos-extension-icon:url('${url}')"></span>` : `<img src="${url}" alt="" draggable="false">`;
}

// safeIcon's answers by markup: the taskbar draws every panel's icon on
// every window change, and each check parses the SVG.
const checked = new Map();

/** A panel's icon as markup: an extension's (its mask image) or Core's own SVG, else none. */
export function safeIcon(markup) {
  if (typeof markup !== 'string' || !markup) return '';
  if (checked.has(markup)) return checked.get(markup);
  const safe = checkIcon(markup);
  if (checked.size >= 200) checked.clear();
  checked.set(markup, safe);
  return safe;
}

function checkIcon(markup) {
  if (EXTENSION_ICON.test(markup)) return markup;
  if (!/^\s*<svg[\s>]/.test(markup)) return '';
  // Comments, CDATA and processing instructions aren't elements, so the
  // check below wouldn't see them, and the HTML parser can read them
  // differently from the XML one: refused, as is any text that isn't space.
  if (/<[!?]/.test(markup)) return '';
  const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (svg.nodeName !== 'svg' || svg.querySelector('parsererror')) return '';
  const ok = element => SVG_ELEMENTS.has(element.nodeName) && [...element.attributes].every(attribute => SVG_ATTRIBUTES.has(attribute.name) && !/url\s*\(|javascript:/i.test(attribute.value));
  const plain = node => [...node.childNodes].every(child => (child.nodeType === 1 && plain(child)) || (child.nodeType === 3 && !child.data.trim()));
  return [svg, ...svg.querySelectorAll('*')].every(ok) && plain(svg) ? svg.outerHTML : '';
}

