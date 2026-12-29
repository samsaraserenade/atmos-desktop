'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { shareOf, pagesByProcess, processLines } = require('./processes.cjs');

const page = (title, url, pid, frames = []) => {
  const mainFrame = { url, osProcessId: pid };
  mainFrame.framesInSubtree = [mainFrame, ...frames.map(([address, osProcessId]) => ({ url: address, osProcessId }))];
  return { mainFrame, title };
};
const frame = ref => `atmos-ext://plugin-x/__atmos/frame.html?ext=${encodeURIComponent(ref)}&surface=panel`;

test('atmos processes: each by what it is, the most memory first; pages by their window or extension', () => {
  const nameOf = ref => ({ 'plugin:weather': 'Weather', 'plugin:music': 'Music', 'plugin:finance': 'Sable' })[ref] || null;
  const names = pagesByProcess([
    page('ATMOS', 'atmos://app/index.html', 16),
    page('My weather', 'atmos://app/shell.html', 10, [[frame('plugin:weather'), 11], ['about:blank', 11]]),
    page('Atmos Background', 'atmos://app/index.html', 12, [[frame('plugin:music'), 13], [frame('plugin:finance'), 13], [frame('plugin:music'), 13], [frame('service:gone'), 14]]),
    page('Someone’s site', 'https://example.org/', 15),
    page('In Music', 'https://example.com/', 17, [['https://ads.example/', 17], ['https://player.example/', 19]]),
    page('', 'about:blank', 18),
    { get mainFrame() { throw new Error('closed'); } },
  ], { isAppUrl: url => url.startsWith('atmos://app/'), titleOf: page => page.title, nameOf, ownerOf: page => ({ 'My weather': 'plugin:weather', 'In Music': 'plugin:music' })[page.title] || null });
  const memory = { 1: 204800, 2: 225280, 3: 10240, 4: 2048, 10: 20480, 11: 92160, 12: 21504, 13: 122880, 14: 5120, 15: 51200, 16: 30720, 17: 40960, 18: 8192, 19: 7168, 20: 6144 };
  assert.deepEqual(processLines({
    names, nameOf, share: pid => memory[pid] ?? null,
    metrics: [
      { pid: 1, type: 'Browser' }, { pid: 2, type: 'GPU' }, { pid: 3, type: 'Utility', name: 'Network Service', serviceName: 'network.mojom.NetworkService' },
      { pid: 4, type: 'Utility', name: 'Atmos plugin music', serviceName: 'node.mojom.NodeService' }, { pid: 99, type: 'Tab' },
      ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map(pid => ({ pid, type: 'Tab' })),
    ],
  }), [
    'Atmos: 495 MiB in 7 processes',
    '      2    220 MiB  Graphics',
    '      1    200 MiB  Atmos',
    '     16     30 MiB  Desktop',
    '     12     21 MiB  Background (window)',
    '      3     10 MiB  Network',
    '     18      8 MiB  Blank page',
    '     20      6 MiB  Spare page',
    'Extensions: 334 MiB in 8 processes',
    '     13    120 MiB  Music, Sable',
    '     11     90 MiB  Weather',
    '     15     50 MiB  A web page',
    '     17     40 MiB  Music (web page)',
    '     10     20 MiB  Weather (window)',
    '     19      7 MiB  Music (web page)',
    '     14      5 MiB  service:gone',
    '      4      2 MiB  Music (background)',
  ], 'one gone since (99) left out; a site’s name not told');
});

test('its share of the memory, read from Linux; null once it’s gone', () => {
  assert.equal(shareOf(5, file => { assert.equal(file, '/proc/5/smaps_rollup'); return '1000-2000 ---p 00000000 00:00 0 [rollup]\nRss:  900 kB\nPss:                 512 kB\nPss_Dirty: 1 kB\n'; }), 512);
  assert.equal(shareOf(5, () => { throw new Error('ENOENT'); }), null);
  assert.ok(shareOf(process.pid) > 1000);
});
