/**
 * Settings' colours chosen in Atmos's own picker, not Chromium's: a square
 * (across: how strong, up: how bright), a hue bar, the hex to type or paste,
 * and the eyedropper where there is one. The <input type="color"> stays, as
 * what the page's code reads, sets and hears ('input'), as select-picker.js
 * keeps its <select>.
 */

/** '#rrggbb' as { h: 0-360, s: 0-1, v: 0-1 }. */
export function hsvOf(hex) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), range = max - Math.min(r, g, b);
  let h = 0;
  if (range) {
    if (max === r) h = ((g - b) / range + 6) % 6;
    else if (max === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
  }
  return { h: h * 60, s: max ? range / max : 0, v: max };
}

/** { h, s, v } as '#rrggbb'. */
export function hexOf({ h, s, v }) {
  const part = n => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}

/** What was typed or pasted ('fff', '#8B7CF6') as '#rrggbb'; null when it isn't a colour (yet). */
export function hexFrom(text) {
  const digits = String(text).trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(digits)) return `#${digits}`;
  return /^[0-9a-f]{3}$/.test(digits) ? `#${[...digits].map(digit => digit + digit).join('')}` : null;
}

const DROPPER_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8.6 4.6l2.8 2.8M9.7 5.7l-6 6-.9 2 2-.9 6-6M9.3 3.9l1.5-1.5a1.6 1.6 0 0 1 2.8 1.1c0 .4-.2.8-.5 1.1l-1.6 1.5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const clamp = value => Math.max(0, Math.min(1, value));

/** `input` (an <input type="color"> in its .sa-colour) opening Atmos's picker. */
export function mountColourPicker(input, context) {
  const doc = input.ownerDocument;
  const name = input.getAttribute('aria-label') || 'Colour';
  const pop = doc.createElement('div');
  pop.className = 'sa-font-pop sa-colour-pop';
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', name);
  pop.innerHTML = `
    <div class="sa-colour-area" role="slider" tabindex="0" aria-label="Saturation and brightness"><span class="sa-colour-dot"></span></div>
    <input type="range" class="sa-colour-hue" min="0" max="360" step="1" aria-label="Hue">
    <div class="sa-colour-row"><input type="text" class="sa-colour-text" aria-label="Hex" maxlength="9" autocomplete="off" spellcheck="false"><button type="button" class="sa-colour-dropper" title="Pick from the screen" aria-label="Pick from the screen" hidden>${DROPPER_ICON}</button></div>`;
  input.closest('.sa-colour').after(pop);
  input.setAttribute('aria-haspopup', 'dialog');
  const area = pop.querySelector('.sa-colour-area');
  const hue = pop.querySelector('.sa-colour-hue');
  const text = pop.querySelector('.sa-colour-text');
  const dropper = pop.querySelector('.sa-colour-dropper');
  const isOpen = () => pop.matches(':popover-open');
  // Settings' page may be drawn into its own window after this: its window is asked for as it's used.
  const viewNow = () => input.ownerDocument.defaultView || window;

  // Held as hue, strength and brightness: a grey has no hue of its own, and going through one mustn't lose yours.
  let colour = { h: 0, s: 0, v: 1 };
  const draw = () => {
    const hex = hexOf(colour);
    pop.style.setProperty('--hue', String(colour.h));
    pop.style.setProperty('--picked', hex);
    pop.style.setProperty('--x', `${colour.s * 100}%`);
    pop.style.setProperty('--y', `${(1 - colour.v) * 100}%`);
    hue.value = String(Math.round(colour.h));
    if (text.ownerDocument.activeElement !== text) text.value = hex.toUpperCase();
    area.setAttribute('aria-valuenow', String(Math.round(colour.s * 100)));
    area.setAttribute('aria-valuetext', `Saturation ${Math.round(colour.s * 100)}%, brightness ${Math.round(colour.v * 100)}%`);
  };
  // Said at most once a frame: a drag redraws the whole look.
  let queued = 0;
  const say = () => {
    queued = 0;
    const hex = hexOf(colour);
    if (input.value === hex) return;
    input.value = hex;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const change = next => {
    colour = { ...colour, ...next };
    draw();
    if (!queued) queued = viewNow().requestAnimationFrame(say);
  };
  const take = hex => {
    const next = hsvOf(hex);
    if (!next.s) next.h = colour.h;
    change(next);
  };

  const place = () => {
    const view = viewNow(), box = input.getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = pop;
    const below = box.bottom + 8;
    pop.style.left = `${Math.max(8, Math.min(box.right - width, view.innerWidth - width - 8))}px`;
    pop.style.top = `${below + height + 8 <= view.innerHeight ? below : Math.max(8, box.top - height - 8)}px`;
  };
  const close = () => { if (isOpen()) pop.hidePopover(); };
  const open = () => {
    if (input.disabled) return;
    colour = hsvOf(input.value);
    dropper.hidden = !viewNow().EyeDropper;
    pop.showPopover();
    place();
    draw();
    area.focus({ preventScroll: true });
  };

  // A press on the swatch closes an open picker (the popover's own way) before the click: that click mustn't open it again.
  let pressedOpen = false;
  context.listen(input, 'pointerdown', () => { pressedOpen = isOpen(); });
  context.listen(input, 'click', event => {
    event.preventDefault(); // Chromium's own never
    if (pressedOpen) close(); else open();
    pressedOpen = false;
  });

  const dragTo = event => {
    const box = area.getBoundingClientRect();
    change({ s: clamp((event.clientX - box.left) / box.width), v: 1 - clamp((event.clientY - box.top) / box.height) });
  };
  context.listen(area, 'pointerdown', event => {
    if (event.button !== 0) return;
    area.setPointerCapture(event.pointerId);
    dragTo(event);
  });
  context.listen(area, 'pointermove', event => { if (area.hasPointerCapture(event.pointerId)) dragTo(event); });
  context.listen(area, 'keydown', event => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!move) return;
    event.preventDefault();
    change({ s: clamp(colour.s + move[0]), v: clamp(colour.v + move[1]) });
  });
  context.listen(hue, 'input', () => change({ h: Number(hue.value) }));
  context.listen(text, 'input', () => { const hex = hexFrom(text.value); if (hex) take(hex); });
  context.listen(text, 'focus', () => text.select());
  context.listen(text, 'blur', draw);
  context.listen(dropper, 'click', async () => {
    try { take((await new (viewNow().EyeDropper)().open()).sRGBHex); } catch { /* let go without a colour */ }
  });
  context.listen(pop, 'keydown', event => {
    if (event.key !== 'Escape' && !(event.key === 'Enter' && event.target === text)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    input.focus();
  });
  const onResize = () => close();
  let resizing = null;
  context.listen(pop, 'toggle', event => {
    resizing?.removeEventListener('resize', onResize);
    resizing = event.newState === 'open' ? viewNow() : null;
    resizing?.addEventListener('resize', onResize);
  });
  context.onCleanup(() => { resizing?.removeEventListener('resize', onResize); if (queued) viewNow().cancelAnimationFrame(queued); pop.remove(); });
}
