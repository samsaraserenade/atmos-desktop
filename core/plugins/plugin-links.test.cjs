'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { externalLink, linkDecision, describeLink, CLICK_MS } = require('./plugin-links.cjs');

test('only http(s) and mailto addresses are links Atmos opens', () => {
  assert.equal(externalLink('https://example.com/a?b#c'), 'https://example.com/a?b#c');
  assert.equal(externalLink('HTTP://Example.com'), 'http://example.com/');
  assert.equal(externalLink('mailto:me@example.com'), 'mailto:me@example.com');
  for (const bad of ['javascript:alert(1)', 'file:///C:/x', 'atmos-ext://plugin-x/', 'data:text/html,x', 'about:blank', 'not a url', '', null, 42, `https://e.com/${'a'.repeat(9000)}`, 'https:']) {
    assert.equal(externalLink(bad), null, String(bad).slice(0, 30));
  }
});

test('official links open; a community one opens after a click in its frame, and asks otherwise', () => {
  const now = 100_000;
  assert.equal(linkDecision({ access: 'full', now }), 'open');
  assert.equal(linkDecision({ access: 'system', now }), 'open');
  assert.equal(linkDecision({ access: 'sandboxed', focused: true, actedAt: now - 300, now }), 'open', 'clicked just now in its frame');
  assert.equal(linkDecision({ access: 'sandboxed', focused: false, actedAt: now - 300, now }), 'ask', 'a click elsewhere in Atmos');
  assert.equal(linkDecision({ access: 'sandboxed', focused: true, actedAt: now - CLICK_MS, now }), 'ask', 'not just now');
  assert.equal(linkDecision({ access: 'sandboxed', focused: true, actedAt: 0, now }), 'ask', 'a tap, or a timer');
  assert.equal(linkDecision({ access: 'sandboxed', now, asking: true }), 'refuse', 'one question at a time');
  assert.equal(linkDecision({ access: 'sandboxed', focused: true, actedAt: now - 300, now, blocked: true }), 'refuse', 'blocked until a restart');
  assert.equal(linkDecision({ access: 'sandboxed', focused: 'yes', actedAt: now - 300, now }), 'ask', 'only a real true counts');
});

test('the question names where a link goes', () => {
  assert.equal(describeLink('https://login.example.com/x'), 'login.example.com');
  assert.equal(describeLink('mailto:me@example.com'), 'an email to me@example.com');
});

test('a mailto: keeps only its address, cc, bcc, subject, body and in-reply-to: no attach= naming a local file', () => {
  const { safeMailto, externalLink } = require('./plugin-links.cjs');
  assert.equal(externalLink('mailto:a@example.com?subject=Hi&attach=/home/u/.ssh/id_rsa&body=x'), 'mailto:a@example.com?subject=Hi&body=x');
  assert.equal(safeMailto('mailto:a@example.com?Attachment=file:///etc/passwd'), 'mailto:a@example.com');
  assert.equal(safeMailto('mailto:a@example.com?%61ttach=/x&CC=b@example.com'), 'mailto:a@example.com?CC=b@example.com');
  assert.equal(safeMailto('mailto:a@example.com?x-mozilla-html=1&bcc=c@d&in-reply-to=%3Cid%3E'), 'mailto:a@example.com?bcc=c@d&in-reply-to=%3Cid%3E');
  // A field name that can't be decoded is dropped; the values are left as written ("+" stays "+").
  assert.equal(safeMailto('mailto:a@b?%E0%A4%A=1&subject=a+b'), 'mailto:a@b?subject=a+b');
  assert.equal(safeMailto('mailto:a@b'), 'mailto:a@b');
  assert.equal(safeMailto('https://example.com/?attach=x'), 'https://example.com/?attach=x', 'only mailto: is touched');
});

test('the question is one line, whatever the address holds', () => {
  const { describeLink } = require('./plugin-links.cjs');
  assert.equal(describeLink('mailto:a@example.com%0Asecond%20line'), 'an email to a@example.com second line');
  assert.equal(describeLink('mailto:%E2%80%AEa@example.com'), 'an email to a@example.com');
  assert.equal(describeLink('mailto:%E0%A4%A'), 'an email to %E0%A4%A', 'not an address anyone can read: as written');
});
