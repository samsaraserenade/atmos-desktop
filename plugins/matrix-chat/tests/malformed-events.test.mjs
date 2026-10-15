// Matrix Chat 1.2.1 (V11): an event a room member or a homeserver sends that
// isn't what the spec says (a body that's a number or an object, none at
// all, a broken edit) never stops the room or the room list drawing. Each
// row is drawn on its own; one that can't be becomes a plain row saying so.
// The real message-render.js and room-list.js, against a stand-in engine
// (fake-render-engine.mjs) and just enough of a DOM to hold their rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const fakeSdk = new URL('../../../core/js/sdk/testing/sdk.mjs', import.meta.url).href;
const fakeEngine = new URL('./fake-render-engine.mjs', import.meta.url).href;
let painted = null; // what room-list.js last asked reconcileMarkup to show
const fakeReconcile = `data:text/javascript,export function reconcileMarkup(_container, html) { globalThis.__painted(html); }`;
globalThis.__painted = html => { painted = html; };
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'atmos-sdk') return { url: fakeSdk, shortCircuit: true };
  const from = context.parentURL || '';
  if (specifier === './engine.js' && /\/src\/ui\/(message-render|room-list)\.js$/.test(from)) return { url: fakeEngine, shortCircuit: true };
  if (specifier === './reconcile-markup.js' && from.endsWith('/src/ui/room-list.js')) return { url: fakeReconcile, shortCircuit: true };
  return nextResolve(specifier, context);
} });

// ── Just enough DOM: a list whose innerHTML is message rows ──
const attribute = (html, name) => html.match(new RegExp(`^<div[^>]*\\s${name}="([^"]*)"`))?.[1];
class Row {
  constructor(html) {
    this.outerHTML = html;
    this.dataset = { msgId: attribute(html, 'data-msg-id') };
    const classes = (attribute(html, 'class') || '').split(' ');
    this.classList = { contains: name => classes.includes(name) };
    this.isConnected = true;
  }
  querySelectorAll() { return []; }
  remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
  replaceWith(other) { this.parent.children[this.parent.children.indexOf(this)] = other; other.parent = this.parent; }
}
class Element {
  constructor() { this.children = []; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; }
  // Top-level rows start `<div class="mx-msg"` or `<div class="mx-msg ...`; their insides are mx-msg-*.
  set innerHTML(html) { this.children = html.split(/(?=<div class="mx-msg[ "])/).filter(Boolean).map(part => Object.assign(new Row(part), { parent: this })); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children.at(-1) || null; }
  get firstChild() { return this.children[0] || null; }
  insertBefore(row, before) { row.parent = this; this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, row); }
  appendChild(row) { this.insertBefore(row, null); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  addEventListener() {}
}
globalThis.document = { createElement: () => new Element() };

const { installFakeAtmos } = await import('../../../core/js/sdk/testing/fake-atmos.mjs');
installFakeAtmos({ extension: { id: 'matrix-chat', tier: 'first-party' } });
const { world } = await import('./fake-render-engine.mjs');
const render = await import('../src/ui/message-render.js');
const { escapeHtml, linkifyText } = await import('../src/ui/html-sanitizer.js');
const { renderRoomList } = await import('../src/ui/room-list.js');

// ── Events and rooms, as matrix-js-sdk gives them, as far as the views look ──
let clock = Date.UTC(2026, 9, 13, 12, 0);
function event(id, content, { sender = '@ana:example.org', type = 'm.room.message', ts = (clock += 1000) } = {}) {
  return { getId: () => id, getType: () => type, getContent: () => content, getSender: () => sender, getTs: () => ts, isRedacted: () => false };
}
// One the views can't draw however careful they are (here: no sender to be had).
function unreadable(id) {
  return { ...event(id, { msgtype: 'm.text', body: 'never seen' }), getSender: () => { throw new Error('no sender'); } };
}
function room(roomId, events, { name = roomId, members = {} } = {}) {
  return {
    roomId, name,
    getLiveTimeline: () => ({ getEvents: () => events }),
    findEventById: id => events.find(ev => ev.getId() === id),
    getMember: userId => (members[userId] ? { name: members[userId] } : null),
    getMyMembership: () => 'join',
    getJoinedMembers: () => Object.entries(members).map(([userId, memberName]) => ({ userId, name: memberName, getMxcAvatarUrl: () => null })),
    getUnreadNotificationCount: () => 0,
  };
}
const rows = list => list.children.map(row => ({ id: row.dataset.msgId, html: row.outerHTML }));
const unshown = row => /mx-msg-unshown/.test(row.html) && row.html.includes('This message couldn\'t be shown');
const quietly = fn => { const warn = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = warn; } };

test('escapeHtml and linkifyText take anything, not only strings', () => {
  assert.equal(escapeHtml(1), '1');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml({ a: '<b>' }), '[object Object]');
  assert.equal(escapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;', 'strings as before');
  assert.equal(linkifyText(1), '1');
  assert.equal(linkifyText(undefined), '');
});

test('a number body, an object body, no body and a number file name: the room still draws, each row as text or nothing', () => {
  const events = [
    event('$ok1', { msgtype: 'm.text', body: 'before' }),
    event('$number', { msgtype: 'm.text', body: 1 }),
    event('$object', { msgtype: 'm.text', body: { html: '<b>x</b>' } }),
    event('$missing', { msgtype: 'm.text' }),
    event('$notice', { msgtype: 'm.notice', body: ['a'], format: 'org.matrix.custom.html', formatted_body: 7 }),
    event('$file', { msgtype: 'm.file', body: 42, url: 'mxc://example.org/abc' }),
    event('$image', { msgtype: 'm.image', body: { x: 1 }, filename: 3, url: 'mxc://example.org/abc' }),
    event('$reply', { msgtype: 'm.text', body: 5, 'm.relates_to': { 'm.in_reply_to': { event_id: '$number' } } }),
    event('$ok2', { msgtype: 'm.text', body: 'after <b>' }),
  ];
  const r = room('!r:example.org', events);
  const list = new Element();
  render.renderTimeline(list, r);
  const drawn = rows(list);
  assert.deepEqual(drawn.map(row => row.id), events.map(ev => ev.getId()), 'every message has its row, in order');
  assert.equal(drawn.filter(unshown).length, 0, 'none needed the placeholder');
  assert.match(drawn[0].html, /<span class="mx-msg-body">before<\/span>/);
  for (const index of [1, 2, 3, 4]) assert.match(drawn[index].html, /<span class="mx-msg-body"><\/span>/, `${drawn[index].id}: no text`);
  assert.match(drawn[5].html, /data-filename="file">file<\/a>/, 'a file named by a number: "file", as with none');
  assert.match(drawn[6].html, /alt="file"/);
  assert.match(drawn[7].html, /mx-msg-reply-text"><\/span>/, 'the quoted original\'s number body: no text');
  assert.match(drawn[8].html, /after &lt;b&gt;/, 'strings as before');
  assert.equal(render.previewText({ msgtype: 'm.text', body: 1 }), '');
  assert.equal(render.previewText({ msgtype: 'm.file', body: {} }), '📎 File');
});

test('a malformed edit: the message still draws, edited', () => {
  const original = event('$orig', { msgtype: 'm.text', body: 'hello' });
  const numberEdit = event('$edit1', { msgtype: 'm.text', body: '* 1', 'm.new_content': { msgtype: 'm.text', body: 1 }, 'm.relates_to': { rel_type: 'm.replace', event_id: '$orig' } });
  const second = event('$orig2', { msgtype: 'm.text', body: 'there' });
  const primitiveEdit = event('$edit2', { msgtype: 'm.text', body: '* x', 'm.new_content': 'x', 'm.relates_to': { rel_type: 'm.replace', event_id: '$orig2' } });
  const r = room('!r:example.org', [original, numberEdit, second, primitiveEdit]);
  const list = new Element();
  render.renderTimeline(list, r);
  const drawn = rows(list);
  assert.deepEqual(drawn.map(row => row.id), ['$orig', '$orig2'], 'edits change rows, they aren\'t rows');
  assert.equal(drawn.filter(unshown).length, 0);
  for (const row of drawn) {
    assert.match(row.html, /<span class="mx-msg-body"><\/span>/);
    assert.match(row.html, /\(edited\)/);
  }
  // Drawn again in place when the edit lands (room-view.js's rerenderMessage).
  assert.match(render.renderMessageRowHtml(original, r), /data-msg-id="\$orig"[\s\S]*\(edited\)/);
});

test('an event that can\'t be drawn at all is a plain row of its own: the rest of the room shows, and the next starts a new group', () => {
  const events = [
    event('$a', { msgtype: 'm.text', body: 'one' }, { sender: '@ana:example.org' }),
    unreadable('$broken'),
    event('$b', { msgtype: 'm.text', body: 'two' }, { sender: '@ana:example.org' }),
    event('$c', { msgtype: 'm.text', body: 'three' }, { sender: '@ana:example.org' }),
  ];
  const r = room('!r:example.org', events, { members: { '@ana:example.org': 'Ana' } });
  const list = new Element();
  quietly(() => render.renderTimeline(list, r));
  const drawn = rows(list);
  assert.deepEqual(drawn.map(row => row.id), ['$a', '$broken', '$b', '$c']);
  assert.deepEqual(drawn.map(unshown), [false, true, false, false]);
  assert.match(drawn[2].html, /mx-msg-sender">Ana</, 'after the plain row, a header again');
  assert.match(drawn[3].html, /^<div class="mx-msg mx-msg-grouped"/, 'and grouping as before after that');
  assert.match(quietly(() => render.renderMessageRowHtml(unreadable('$x'), r)), /^<div class="mx-msg mx-msg-unshown" data-msg-id="\$x">/);
});

test('live messages (appendEvents) and older ones (prependOlderEvents) are drawn one by one too', () => {
  const older = [
    event('$o1', { msgtype: 'm.text', body: 'old one' }),
    unreadable('$o2'),
    event('$o3', { msgtype: 'm.text', body: { not: 'text' } }),
  ];
  const shown = [event('$s1', { msgtype: 'm.text', body: 'shown' }, { sender: '@bo:example.org' })];
  const events = [...older, ...shown];
  const r = room('!r:example.org', events);
  const list = new Element();
  render.renderTimeline(list, r, { windowSize: 1 });
  assert.deepEqual(rows(list).map(row => row.id), ['$s1']);

  const live = [unreadable('$l1'), event('$l2', { msgtype: 'm.text', body: 1 }), unreadable('$l3')];
  events.push(...live);
  quietly(() => render.appendEvents(list, r, live));
  assert.deepEqual(rows(list).map(row => row.id), ['$s1', '$l1', '$l2', '$l3']);
  assert.deepEqual(rows(list).map(unshown), [false, true, false, true]);
  // The last row is a plain one: the next message isn't grouped under it.
  const next = event('$l4', { msgtype: 'm.text', body: 'next' }, { sender: '@ana:example.org' });
  events.push(next);
  render.appendEvents(list, r, [next]);
  assert.match(rows(list).at(-1).html, /^<div class="mx-msg" data-msg-id="\$l4"/);

  // (Only which rows, not their order: that's prependOlderEvents' own business.)
  quietly(() => render.prependOlderEvents(list, r, list.children.length + older.length));
  const byId = Object.fromEntries(rows(list).map(row => [row.id, unshown(row)]));
  assert.deepEqual(byId, { $o1: false, $o2: true, $o3: false, $s1: false, $l1: true, $l2: false, $l3: true, $l4: false });
  assert.deepEqual(rows(list).slice(3).map(row => row.id), ['$s1', '$l1', '$l2', '$l3', '$l4'], 'the rows already shown are left as they were');
});

test('the room list: a latest message or an avatar that isn\'t text doesn\'t stop it, and a room that can\'t be drawn is a plain row', () => {
  const brokenRoom = { ...room('!broken:example.org', []), getLiveTimeline: () => { throw new Error('no timeline'); } };
  const dm = room('!dm:example.org', [event('$d', { msgtype: 'm.text', body: { evil: true } })], { name: 'Rin', members: { '@me:example.org': 'Me', '@rin:example.org': 'Rin' } });
  dm.getJoinedMembers = () => [{ userId: '@me:example.org', name: 'Me' }, { userId: '@rin:example.org', name: 'Rin', getMxcAvatarUrl: () => ({ url: 'mxc://x/y' }) }];
  Object.assign(world, {
    rooms: [
      room('!number:example.org', [event('$n', { msgtype: 'm.text', body: 1 })], { name: 'Numbers' }),
      brokenRoom,
      dm,
      room('!fine:example.org', [event('$f', { msgtype: 'm.text', body: 'hi <there>' })], { name: 'Fine' }),
    ],
    direct: new Set(['!dm:example.org']),
    invites: [
      { roomId: '!invite:example.org', name: 5, isSpace: false, inviterName: { who: 1 } },
      { roomId: '!bad-invite:example.org', get name() { throw new Error('no name'); } },
    ],
  });
  painted = null;
  const contentEl = { querySelectorAll: () => [], querySelector: () => null };
  const stop = quietly(() => renderRoomList(contentEl, { onSelectRoom: () => {} }));
  assert.ok(painted, 'the list painted');
  const row = id => painted.match(new RegExp(`<div class="mx-room-row[^"]*" data-room-id="${id}"[\\s\\S]*?</div>\\s*</div>`))?.[0] || '';
  assert.match(row('!number:example.org'), /mx-room-name">Numbers<[\s\S]*mx-room-preview"><\/div>/, 'a number body: no preview');
  assert.match(row('!dm:example.org'), /mx-room-name">Rin</, 'an avatar that isn\'t text, a body that isn\'t text: drawn');
  assert.match(row('!fine:example.org'), /mx-room-preview">hi &lt;there&gt;<\/div>/, 'strings as before');
  assert.match(painted, /<div class="mx-room-row mx-room-row-unshown" data-room-id="!broken:example.org">[\s\S]*?This room couldn't be shown/, 'a room it can\'t draw: a plain row that still opens it');
  assert.match(painted, /data-invite-id="!invite:example.org"[\s\S]*?mx-room-name">5</, 'an invite named by a number');
  assert.match(painted, /<div class="mx-room-row mx-room-row-unshown" data-id="invite:!bad-invite:example.org">/, 'an invite it can\'t draw');
  stop();
});
