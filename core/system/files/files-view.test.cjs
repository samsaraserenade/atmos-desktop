'use strict';
// Atmos Files' view (core/system/files/view.js) on a stand-in DOM whose scroller
// does what a browser's does: scrollTop is held between 0 and the canvas's
// height less the scroller's, and frames run only when the test says. Show
// in folder (and Up) go from a short list to a long folder and reveal an
// item there in the same task; the canvas grew only in the next frame, so
// the browser held the scroll to the old height and the item stayed out of
// view (the e2e's "Show in folder" failed whenever no frame came between).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function fakeElement(tag) {
  const element = {
    tagName: tag.toUpperCase(), style: { setProperty() {} }, dataset: {}, children: [], attributes: {}, className: '', hidden: false, textContent: '', innerHTML: '', parts: new Map(),
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener() {},
    contains: () => false,
    getContext: () => ({ measureText: text => ({ width: text.length * 7 }) }), // every letter as wide
    // innerHTML's parts (a name cell, an icon): one stand-in each.
    querySelector(selector) { if (!this.parts.has(selector)) this.parts.set(selector, fakeElement('span')); return this.parts.get(selector); },
  };
  return element;
}

/** A stand-in page: `frames` are the requestAnimationFrame callbacks not run yet; `scroller` gets its size from `viewport`. */
function page({ width = 800, height = 600 } = {}) {
  const frames = [];
  let scroller = null;
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.getComputedStyle = () => ({ fontFamily: 'mono', fontSize: '12px', fontWeight: '400' });
  globalThis.document = {
    documentElement: fakeElement('html'),
    createElement(tag) {
      const element = fakeElement(tag);
      // The first div given the scroller's class: a browser's scroller.
      Object.defineProperty(element, 'className', {
        get() { return this._class || ''; },
        set(value) {
          this._class = value;
          if (value === 'files-scroller' && !scroller) {
            scroller = this;
            let top = 0;
            Object.defineProperties(this, {
              clientWidth: { value: width }, clientHeight: { value: height },
              scrollTop: {
                get: () => top,
                // Held to what the content allows, as a browser does (the canvas: its first child).
                set: value => { const content = parseFloat(this.children[0]?.style.height) || 0; top = Math.max(0, Math.min(value, content - height)); },
              },
            });
            this.focus = () => {};
          }
        },
      });
      return element;
    },
    createRange: () => ({ createContextualFragment: () => fakeElement('span') }),
  };
  return { frames, runFrames: () => { while (frames.length) frames.shift()(0); }, get scroller() { return scroller; } };
}

const files = count => Array.from({ length: count }, (_, n) => ({ name: `doc-${String(n).padStart(3, '0')}.txt`, kind: 'file', size: 9, mtime: 0, hidden: false }));

async function view(options) {
  const dom = page(options);
  const { createView } = await import(pathToFileURL(path.join(__dirname, 'view.js')).href);
  const made = createView(fakeElement('div'), {});
  return { dom, made };
}

test('reveal in a long folder right after a short list: scrolled to it, with no frame drawn in between', async () => {
  const { dom, made } = await view();
  // Search results: six, drawn.
  made.setItems(files(6), { keepScroll: false });
  dom.runFrames();
  // Show in folder: the folder's 201 items, and the chosen one (near the end) revealed in the same task.
  made.setItems(files(201), { keepScroll: false });
  made.reveal(199);
  assert.equal(dom.frames.length > 0, true, 'no frame has run since');
  const rowHeight = 30, pad = 4, height = 600;
  const top = pad + 199 * rowHeight;
  assert.ok(dom.scroller.scrollTop <= top && dom.scroller.scrollTop + height >= top + rowHeight, `item 199 in view (scrollTop ${dom.scroller.scrollTop})`);
});

test('Up and Back: a place given back in a longer list, before any frame', async () => {
  const { dom, made } = await view();
  made.setItems(files(3), { keepScroll: false });
  dom.runFrames();
  made.setItems(files(500), { keepScroll: false });
  made.restoreScroll(4000);
  assert.equal(dom.scroller.scrollTop, 4000, 'the place given back, not held to three rows');
});

test('only an item’s icon and name drag it: the row itself isn’t draggable (the rest of it draws a box)', async () => {
  const { dom, made } = await view();
  made.setItems(files(3), { keepScroll: false });
  dom.runFrames();
  const canvas = dom.scroller.children[0];
  const rows = canvas.children.filter(element => element.className === 'files-item');
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.notEqual(row.draggable, true, 'the row isn’t draggable');
    assert.match(row.innerHTML, /<span class="files-grab" draggable="true"><span class="files-icon[^"]*">[\s\S]*<span class="files-name"><\/span><span class="files-sub"><\/span><\/span><\/span>/);
  }
  assert.equal(canvas.children.filter(element => element.className === 'files-box').length, 1, 'the box’s rectangle, there to draw');
});
