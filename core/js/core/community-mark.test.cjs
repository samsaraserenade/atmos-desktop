'use strict';
// The mark Core draws beside a community extension's name (community-mark.js;
// decision Q22): its words are Core's, the name only ever beside them as
// text; and every place that marks asks Core's record of the extension (its
// tier: sdk/extension-tiers.mjs isCommunity, or main.js's panel window spec),
// never anything the extension or its frame says.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the mark\'s words are Core\'s, the same every time; a name only ever goes beside them as text', async () => {
  const mark = await import('./community-mark.js');
  assert.equal(mark.COMMUNITY_MARK, 'Community');
  assert.match(mark.COMMUNITY_MARK_TITLE, /someone other than Atmos/);
  assert.equal(mark.communityMarkHtml(), mark.communityMarkHtml(), 'nothing of an extension\'s goes into it');
  assert.match(mark.communityMarkHtml(), /^<span class="atmos-community-mark" title="[^"<>&]+">Community<\/span>$/);
  assert.equal(mark.markedName('Wallet', true), 'Wallet · Community');
  assert.equal(mark.markedName('Wallet', false), 'Wallet');
  assert.equal(mark.markedName('Wallet', 'true'), 'Wallet', 'only true marks');
  assert.equal(mark.markedTitle('Wallet', true), 'Wallet\nCommunity: made by someone other than Atmos', 'on a line of its own: a long name can\'t push it away');
  assert.equal(mark.markedTitle('Finance', undefined), 'Finance');
  // As an element: the same class, title and word.
  const made = [];
  const doc = { createElement: tag => { const element = { tag }; made.push(element); return element; } };
  const element = mark.communityMarkElement(doc);
  assert.deepEqual({ ...element }, { tag: 'span', className: 'atmos-community-mark', title: mark.COMMUNITY_MARK_TITLE, textContent: 'Community' });
});

test('every place that marks asks Core\'s record of the extension, never its manifest or frame', () => {
  const host = read('js/core/extension-frame-host.js');
  // Its panel, its widgets, its settings section and its commands: each from its tier, as the main process found it.
  assert.equal(host.match(/community: isCommunity\(extension\.tier\)/g)?.length, 4, 'panel, sidebar widget, settings section, command source');
  assert.match(host, /import \{ isCommunity \} from '\.\.\/sdk\/extension-tiers\.mjs';/);
  assert.doesNotMatch(host, /manifest\??\.community|surface\??\.community/, 'never what the extension declares');
  // The command bar's label is the name alone; the mark is drawn beside it, not written into it.
  assert.doesNotMatch(host, /· community/);
  // A panel's window: its title bar marks from what the main process says of it (its spec), set by main.js from the tier.
  assert.match(read('js/panel/panel-window.js'), /if \(info\.community === true\)/);
  const main = read('main.js');
  assert.match(main, /const community = framed\.filter\(entry => entry\.tier === 'third-party'\);/);
  assert.match(main, /community: true, panel: panel\.id \}\);/, 'set only for the community extensions\' specs');
  assert.match(main, /community: spec\?\.community === true \}/, 'the window model\'s panel windows, for the taskbar and Alt+Tab');
  // The command bar hands its view the flag with each row (its list's state picks fields: one it left out was never drawn).
  assert.match(read('js/core/command-bar.js'), /community: row\.community === true,/);
  // The shell's windows draw it from the data they're given, and nothing else of an extension's reaches them.
  for (const file of ['js/shell/taskbar.js', 'js/shell/switcher.js', 'js/shell/flyout.js', 'js/core/command-bar-view.js']) {
    assert.match(read(file), /from '(\.\.\/core\/|\.\/)community-mark\.js'/, file);
  }
});
