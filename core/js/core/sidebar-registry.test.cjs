'use strict';
// The sidebar's sections (sidebar-registry.js): a widget's label is its
// extension's to choose, so it's drawn as text, whatever main's checks let by.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** sidebar-registry.js with the real escape-html.js; the sidebar's other modules stood in for, and a page of the least it touches. */
async function loadRegistry(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-sidebar-registry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'core'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const file of ['sidebar-registry.js', 'escape-html.js', 'community-mark.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  const host = { children: [], insertBefore(element) { this.children.push(element); } };
  fs.writeFileSync(path.join(dir, 'core', 'sidebar-document.js'), 'export const sidebarDocument = () => globalThis.__sidebarDocument;');
  fs.writeFileSync(path.join(dir, 'persist.js'), 'export const save = () => {}; export const onStateLoaded = fn => fn();');
  fs.writeFileSync(path.join(dir, 'core', 'lifecycle.js'), 'export const createLifecycleScope = () => ({ context: {}, dispose() {} });');
  fs.writeFileSync(path.join(dir, 'core', 'sidebar-state.js'), 'export const sidebarState = { enabled: {} };');
  fs.writeFileSync(path.join(dir, 'core', 'sidebar-shell.js'), 'export const attachSidebarSection = () => {}; export const restoreSidebarOpenState = () => {}; export const restoreSidebarOrder = () => {};');
  globalThis.__sidebarDocument = { getElementById: id => (id === 'sidebar-scroll-region' ? host : null) };
  globalThis.document = {
    createElement: () => ({ dataset: {}, id: '', className: '', innerHTML: '', querySelector: () => ({}), remove() {} }),
  };
  t.after(() => { delete globalThis.__sidebarDocument; delete globalThis.document; });
  const registry = await import(pathToFileURL(path.join(dir, 'core', 'sidebar-registry.js')).href);
  return { ...registry, host };
}

test('a section\'s label is drawn as text, never as markup', async t => {
  const { registerSection, getRegisteredSections, host } = await loadRegistry(t);
  const label = '<img src=x onerror="alert(1)"> & Co\'s';
  registerSection('widget', { label, mount() {} });
  const [section] = host.children;
  assert.match(section.innerHTML, /<span class="fin-section-name">&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; Co&#39;s<\/span>/);
  assert.doesNotMatch(section.innerHTML, /<img/);
  assert.equal(getRegisteredSections()[0].label, label, 'the label itself is kept as it is');
  registerSection('no-label', { mount() {} });
  assert.match(host.children[1].innerHTML, /<span class="fin-section-name">no-label<\/span>/, 'no label: its id');
});

test('Q22: a community extension\'s widget has Core\'s mark in its header, outside its frame; an official one\'s none', async t => {
  const { registerSection, getRegisteredSections, host } = await loadRegistry(t);
  registerSection('wallet', { label: 'Atmos Wallet <b>', community: true, mount() {} });
  registerSection('tabs', { label: 'Tabs', mount() {} });
  registerSection('odd', { label: 'Odd', community: 'yes', mount() {} });
  const [wallet, tabs, odd] = host.children;
  assert.match(wallet.innerHTML, /<span class="fin-section-name">Atmos Wallet &lt;b&gt;<\/span>\s*<span class="atmos-community-mark" title="[^"]+">Community<\/span>/, 'after the name, which gives way to it');
  assert.doesNotMatch(tabs.innerHTML, /atmos-community-mark/);
  assert.doesNotMatch(odd.innerHTML, /atmos-community-mark/, 'only true marks');
  assert.deepEqual(getRegisteredSections().map(section => [section.id, section.community]), [['wallet', true], ['tabs', false], ['odd', false]], 'for Settings → Sidebar\'s groups');
});
