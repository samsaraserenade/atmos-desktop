'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { framePopup, popupBarHtml, inkFor, rgbOf, BAR_HEIGHT, CLOSE_URL } = require('./web-popup-frame.cjs');

test('the bar runs no script, loads nothing, and has one link: its close button', () => {
  const html = popupBarHtml({ title: 'accounts.google.com — Sign in', background: '#050506' });
  assert.match(html, /default-src 'none'; style-src 'unsafe-inline'/);
  assert.doesNotMatch(html, /<script/i);
  assert.equal(html.match(/href=/g).length, 1);
  assert.match(html, new RegExp(`<a id="close" href="${CLOSE_URL}" title="Close" aria-label="Close">`));
  assert.match(html, /<span id="title">accounts\.google\.com — Sign in<\/span>/);
  assert.match(popupBarHtml({ title: '<b>"x"</b> & \'y\'' }), /<span id="title">&lt;b&gt;&quot;x&quot;&lt;\/b&gt; &amp; &#39;y&#39;<\/span>/);
});

test("the bar takes the Atmos window's colour, with ink that reads on it", () => {
  assert.deepEqual(rgbOf('#050506'), [5, 5, 6]);
  assert.deepEqual(rgbOf('#ff050506'), [5, 5, 6], "Electron's #aarrggbb");
  assert.deepEqual(rgbOf('rgb(1,2,3)'), [22, 22, 24], 'anything else: the default surface');
  assert.deepEqual(rgbOf(undefined), [22, 22, 24]);
  assert.equal(inkFor([5, 5, 6]), '255,255,255');
  assert.equal(inkFor([242, 242, 245]), '0,0,0');
  assert.match(popupBarHtml({ background: '#050506' }), /background: rgb\(5,5,6\)/);
  assert.match(popupBarHtml({ background: '#f2f2f5' }), /color: rgba\(0,0,0,\.6\)/);
});

/** Electron's pieces, as far as framePopup uses them. */
function fakes() {
  const made = {};
  const contents = () => Object.assign(new EventEmitter(), {
    destroyed: false, loaded: [],
    isDestroyed() { return this.destroyed; },
    destroy() { this.destroyed = true; this.emit('destroyed'); },
    loadURL(url) { this.loaded.push(url); return Promise.resolve(); },
  });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.destroyed = false; this.title = options.title;
      this.webContents = contents();
      this.contentView = { children: [], addChildView: view => this.contentView.children.push(view) };
      this.size = [options.width, options.height];
      made.window = this;
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.webContents.destroyed = true; }
    getContentSize() { return this.size; }
    setTitle(text) { this.title = text; }
    close() { const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; this.emit('close', event); if (!event.defaultPrevented) this.destroy(); }
  }
  class WebContentsView {
    constructor({ webContents }) { this.webContents = webContents; made.view = this; }
    setBackgroundColor(colour) { this.background = colour; }
    setBounds(bounds) { this.bounds = bounds; }
  }
  const page = contents();
  const closed = [];
  // As web-host.cjs's: the page's last events run, then it's gone.
  const closePage = target => { closed.push(target); return new Promise(resolve => setImmediate(() => { target.destroy(); resolve(); })); };
  return { BrowserWindow, WebContentsView, page, closed, closePage, made, contents };
}

// After the fake closePage (setImmediate) and the .finally after it.
const settled = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
const options = page => ({ webContents: page, width: 500, height: 600, title: 'accounts.google.com', parent: 'atmos', backgroundColor: '#ffffff', webPreferences: { sandbox: true } });

test("the page sits under the bar, in a window of Atmos's with no system frame", () => {
  const { BrowserWindow, WebContentsView, page, closePage, made } = fakes();
  const framed = framePopup({ BrowserWindow, WebContentsView, options: options(page), background: '#050506', closePage });
  assert.equal(framed.contents, page, 'what createWindow returns is the page Electron made');
  assert.equal(made.view.webContents, page);
  assert.equal(made.window.contentView.children[0], made.view);
  const opened = made.window.options;
  assert.equal(opened.frame, false);
  assert.equal(opened.parent, 'atmos');
  assert.equal(opened.height, 600 + BAR_HEIGHT);
  assert.equal(opened.backgroundColor, '#050506');
  assert.equal(opened.webPreferences.javascript, false, "the bar's page runs no script");
  assert.equal(opened.webPreferences.preload, undefined);
  assert.deepEqual(made.view.bounds, { x: 0, y: BAR_HEIGHT, width: 500, height: 600 });
  made.window.size = [700, 400];
  made.window.emit('resize');
  assert.deepEqual(made.view.bounds, { x: 0, y: BAR_HEIGHT, width: 700, height: 400 - BAR_HEIGHT });
  assert.match(decodeURIComponent(made.window.webContents.loaded[0]), /<span id="title">accounts\.google\.com<\/span>/);
});

test("the close button closes the page as a tab closes, then the window; other links go nowhere", async () => {
  const { BrowserWindow, WebContentsView, page, closed, closePage, made } = fakes();
  framePopup({ BrowserWindow, WebContentsView, options: options(page), closePage });
  const navigate = url => { const event = { prevented: false, preventDefault() { this.prevented = true; } }; made.window.webContents.emit('will-navigate', event, url); return event; };
  assert.equal(navigate('https://example.com/').prevented, true);
  assert.equal(closed.length, 0);
  assert.equal(made.window.isDestroyed(), false);
  assert.equal(navigate(CLOSE_URL).prevented, true);
  await settled();
  assert.deepEqual(closed, [page]);
  assert.equal(made.window.isDestroyed(), true);
});

test('closed from outside (Super+Shift+Q, Atmos quitting), the page closes first', async () => {
  const { BrowserWindow, WebContentsView, page, closed, closePage, made } = fakes();
  framePopup({ BrowserWindow, WebContentsView, options: options(page), closePage });
  made.window.close();
  assert.equal(made.window.isDestroyed(), false, 'held while the page closes');
  await settled();
  assert.deepEqual(closed, [page]);
  assert.equal(made.window.isDestroyed(), true);
});

test('the page closing itself (the end of a sign-in) takes the window', () => {
  const { BrowserWindow, WebContentsView, page, closed, closePage, made } = fakes();
  framePopup({ BrowserWindow, WebContentsView, options: options(page), closePage });
  page.destroy();
  assert.equal(made.window.isDestroyed(), true);
  assert.equal(closed.length, 0);
});

test("the window's title is the page's, and the bar shows it", () => {
  const { BrowserWindow, WebContentsView, page, closePage, made } = fakes();
  const framed = framePopup({ BrowserWindow, WebContentsView, options: options(page), closePage });
  const titleEvent = { prevented: false, preventDefault() { this.prevented = true; } };
  made.window.webContents.emit('page-title-updated', titleEvent);
  assert.equal(titleEvent.prevented, true, "the bar's own <title> doesn't name the window");
  framed.setTitle('accounts.google.com — Sign in - Google Accounts');
  assert.equal(made.window.title, 'accounts.google.com — Sign in - Google Accounts');
  assert.equal(made.window.webContents.loaded.length, 2);
  assert.match(decodeURIComponent(made.window.webContents.loaded[1]), /Sign in - Google Accounts<\/span>/);
  framed.setTitle('accounts.google.com — Sign in - Google Accounts');
  assert.equal(made.window.webContents.loaded.length, 2, 'the same title: the bar stays');
});
