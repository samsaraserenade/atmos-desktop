/**
 * What a picture, a video or a song can become, in the preview panel under it (preview.js): a format and a size, as it
 * is to begin with; one of them changed, the new file's name and its button. The files themselves are never touched
 * (files-tools.cjs makes new ones beside them).
 *
 *   convertKind(items)   'image' | 'motion' (GIFs) | 'video' | 'audio', when they're all one, or null
 *   createConvert({ items, kind, onConvert, onEscape }) → { element, setOwn({ width, height }) }
 *                        `onConvert({ format, size, label })`: its button, or Enter
 */
import * as M from './model.js';

// By files-tools.cjs PRESETS' ids: [id, label, its extensions].
const PNG = ['png', 'PNG', ['png']], WEBP = ['webp', 'WebP', ['webp']], GIF = ['gif', 'GIF', ['gif']], MP4 = ['mp4', 'MP4', ['mp4', 'm4v']];
const FORMATS = {
  image: [PNG, ['jpg', 'JPEG', ['jpg', 'jpeg']], WEBP],
  motion: [GIF, MP4, WEBP, PNG],
  video: [MP4, ['webm', 'WebM', ['webm']], GIF, ['audio', 'MP3', ['mp3']]],
  audio: [['mp3', 'MP3', ['mp3']], ['opus', 'Opus', ['opus']], ['flac', 'FLAC', ['flac']], ['wav', 'WAV', ['wav']]],
};
const PARTS = [[null, 'Full', 1], ['half', 'Half', 0.5], ['quarter', 'Quarter', 0.25]];
const NAMED = { half: 'half size', quarter: 'quarter size' };

export function convertKind(items) {
  const kinds = new Set(items.map(item => (M.isFolder(item) || M.extensionOf(item.name) === 'svg' ? null : M.kindOf(item) === 'image' && M.extensionOf(item.name) === 'gif' ? 'motion' : M.kindOf(item))));
  if (kinds.size === 2 && kinds.has('image') && kinds.has('motion')) return 'image';
  const [kind] = kinds;
  return kinds.size === 1 && Object.hasOwn(FORMATS, kind) ? kind : null;
}

/** The sizes for one of `own` ({ width, height }, or null: not known, or several) as `format`: [[id, label, share of its own]]. */
export function sizesFor(kind, format, own) {
  if (kind === 'audio' || format === 'audio') return [];
  const shorter = own ? Math.min(own.width, own.height) : null;
  if (kind !== 'video') {
    return PARTS.filter(([id, , share]) => id === null || !own || shorter * share >= 16)
      .map(([id, label, share]) => [id, own ? `${Math.max(2, Math.trunc(own.width * share / 2) * 2)} × ${Math.max(2, Math.trunc(own.height * share / 2) * 2)}` : label, share])
      .map(size => (size[0] === null && own ? [null, `${own.width} × ${own.height}`, 1] : size));
  }
  // A GIF of a video is never large: 720p at the most.
  const steps = (format === 'gif' ? [720, 480, 360] : [1080, 720, 480]).filter(px => !shorter || px < shorter);
  const whole = format === 'gif' && !(shorter <= 720) ? [] : [[null, !shorter ? 'Full' : shorter === 2160 ? '4K' : `${shorter}p`, 1]];
  return [...whole, ...steps.map(px => [String(px), `${px}p`, shorter ? px / shorter : px / 2160])];
}

/** What it's called: as files-tools.cjs convertedName, before a "(2)" where that's taken. */
export function newName(name, format, size) {
  const shown = M.displayOf(name), end = M.extensionOf(name);
  const stem = end ? shown.slice(0, -end.length - 1) : shown;
  return `${stem}${size ? ` (${NAMED[size] ?? `${size}p`})` : ''}.${format === 'audio' ? 'mp3' : format}`;
}

function choice(name, label, onPick) {
  const element = document.createElement('div');
  element.className = 'files-choice';
  element.setAttribute('role', 'radiogroup');
  element.setAttribute('aria-label', label);
  const says = document.createElement('span');
  says.textContent = label;
  const options = document.createElement('div');
  element.append(says, options);
  return {
    element,
    set(list, picked) {
      element.classList.toggle('is-off', !list.length);
      if (!list.length) return; // (as it was, faint: nothing under it moves)
      options.replaceChildren(...list.map(([id, text]) => {
        const option = document.createElement('label'), radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = name;
        radio.checked = id === picked;
        radio.addEventListener('change', () => onPick(id));
        option.append(radio, text);
        return option;
      }));
    },
    focus() { (options.querySelector(':checked') ?? options.querySelector('input'))?.focus(); },
  };
}

export function createConvert({ items, kind, onConvert, onEscape = () => {} }) {
  const one = items.length === 1 ? items[0] : null;
  const exts = new Set(items.map(item => M.extensionOf(item.name)));
  const ownFormat = exts.size === 1 ? FORMATS[kind].find(([, , ends]) => ends.includes([...exts][0]))?.[0] ?? null : null;
  let own = null, format = ownFormat, size = null;

  const element = document.createElement('form');
  element.className = 'files-convert';
  const formats = choice('files-convert-format', 'Format', id => { format = id; draw(); });
  const sizes = choice('files-convert-size', 'Size', id => { size = id; format ??= FORMATS[kind][0][0]; formats.set(FORMATS[kind], format); draw(); sizes.focus(); });
  const make = document.createElement('div'), to = document.createElement('span'), button = document.createElement('button');
  make.className = 'files-convert-make';
  to.className = 'files-convert-to';
  button.textContent = 'Convert';
  make.append(to, button);
  element.append(formats.element, ...(kind === 'audio' ? [] : [sizes.element]), make);
  formats.set(FORMATS[kind], format);
  draw();

  function draw() {
    const list = sizesFor(kind, format ?? FORMATS[kind][0][0], own);
    if (list.length && !list.some(([id]) => id === size)) size = list[0][0];
    sizes.set(list, size);
    const at = list.length ? size : null;
    // As it is already: nothing to make.
    make.hidden = format === null || (format === ownFormat && at === null);
    if (make.hidden) return null;
    const label = FORMATS[kind].find(([id]) => id === format)[1];
    const text = one ? newName(one.name, format, at) : `${M.countLabel(items.length, 'new file', 'new files')}, ${label}`;
    // Too long, its beginning is cut: the size and the format at its end are what's being chosen.
    const end = one ? /(?: \([^()]*\))?\.[^.]+$/.exec(text).index : text.length;
    to.replaceChildren(...[text.slice(0, end), text.slice(end)].map(part => Object.assign(document.createElement('span'), { textContent: part })));
    to.title = text;
    return { format, size: at, label };
  }
  element.addEventListener('submit', event => { event.preventDefault(); const chosen = draw(); if (chosen) onConvert(chosen); });
  element.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onEscape(); } });
  return {
    element,
    /** Its own width and height, once the picture's read. */
    setOwn(is) { if (one && is.width && is.height) { own = is; draw(); } },
  };
}
