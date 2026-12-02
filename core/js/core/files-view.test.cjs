'use strict';
// Atmos Files' view (core/js/files/view.js) on a stand-in DOM whose scroller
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
    tagName: tag.toUpperCase(), style: {}, dataset: {}, children: [], attributes: {}, className: '', hidden: false, textContent: '', innerHTML: '', parts: new Map(),
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener() {},
    contains: () => false,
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
  globalThis.document = {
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
  const { createView } = await import(pathToFileURL(path.join(__dirname, '..', 'files', 'view.js')).href);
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

test('Up and Back: a place given back in a longer list, and a mode changed, before any frame', async () => {
  const { dom, made } = await view();
  made.setItems(files(3), { keepScroll: false });
  dom.runFrames();
  made.setItems(files(500), { keepScroll: false });
  made.restoreScroll(4000);
  assert.equal(dom.scroller.scrollTop, 4000, 'the place given back, not held to three rows');
  // Sections (one, their files: rows, no label): a reveal right after switching scrolls by their places.
  made.setMode('sections');
  made.setSections([{ kind: 'files', start: 0, end: 500, label: 'Files' }]);
  made.reveal(499);
  const top = 6 + 499 * 30;
  assert.ok(dom.scroller.scrollTop <= top && dom.scroller.scrollTop + 600 >= top + 30, `in view in sections (scrollTop ${dom.scroller.scrollTop})`);
});

test('sections: folders as chips, pictures in rows the width, the rest as rows, a label over each; the arrows go by place', async () => {
  const { dom, made } = await view();
  const folders = Array.from({ length: 5 }, (_, n) => ({ name: `folder ${n}`, kind: 'folder', mtime: 0, hidden: false }));
  const pictures = Array.from({ length: 7 }, (_, n) => ({ name: `p${n}.jpg`, kind: 'file', size: 9, mtime: 0, hidden: false }));
  const items = [...folders, ...pictures, ...files(3)];
  made.setMode('sections');
  made.setZoom(2);
  made.setItems(items, { keepScroll: false });
  made.setSections([
    { kind: 'folders', start: 0, end: 5, label: 'Folders' },
    { kind: 'media', start: 5, end: 12, label: 'Pictures and videos' },
    { kind: 'files', start: 12, end: 15, label: 'Files' },
  ]);
  dom.runFrames();
  // 800 wide: chips of 212 + 6, three to a row inside 12 each side; then the pictures (3:2 until their shapes
  // come): rows filling the 776 between, at most the zoom's 176 high; then the files, a row each.
  assert.equal(made.columns() >= 1, true);
  const down = (from, times = 1) => { let at = from; for (let n = 0; n < times; n++) at = made.neighbour(at, 'ArrowDown'); return at; };
  assert.equal(made.neighbour(0, 'ArrowDown'), 3, 'folder 0 down: folder 3 below it');
  assert.equal(made.neighbour(1, 'ArrowRight'), 2);
  assert.equal(made.neighbour(5, 'ArrowLeft'), 4, 'left from the first picture: the last folder');
  assert.ok(down(3) >= 5 && down(3) < 12, 'from the folders\' last row down into the pictures');
  assert.equal(made.neighbour(14, 'ArrowDown'), 14, 'the last stays');
  assert.equal(made.neighbour(-1, 'End'), null, 'End with nothing focused: the model\'s step (the last), not the first');
  assert.equal(made.neighbour(3, 'Home'), null);
  assert.equal(made.neighbour(12, 'ArrowUp') >= 5 && made.neighbour(12, 'ArrowUp') < 12, true, 'up from the files into the pictures');
  // Zoom 0: everything a row, one under the other.
  made.setZoom(0);
  assert.equal(made.neighbour(0, 'ArrowDown'), 1);
  assert.equal(made.neighbour(4, 'ArrowDown'), 5);
  // Details (the list): the model's step does it.
  made.setMode('list');
  assert.equal(made.neighbour(0, 'ArrowDown'), null);
});

test('sections and items set one after the other: never past the items, what the sections leave out as rows', async () => {
  const { dom, made } = await view();
  made.setMode('sections');
  made.setItems(files(20), { keepScroll: false });
  made.setSections([{ kind: 'media', start: 0, end: 20, label: 'Pictures and videos' }]);
  dom.runFrames();
  // A search's first result in: one item while the folder's sections still say twenty.
  assert.doesNotThrow(() => { made.setItems(files(1)); dom.runFrames(); });
  assert.equal(made.neighbour(0, 'ArrowDown'), 0);
  // More items than the sections cover: the rest drawn as rows.
  made.setSections([{ kind: 'folders', start: 0, end: 1, label: 'Folders' }]);
  assert.doesNotThrow(() => { made.setItems(files(5)); dom.runFrames(); });
  assert.equal(made.neighbour(1, 'ArrowDown'), 2);
});
