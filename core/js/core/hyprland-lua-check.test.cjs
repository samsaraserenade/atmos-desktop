'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HYPRLAND_LUA_CONTRACT, fnv1a, readLuaReport, checkLuaReport } = require('./hyprland-lua-check.cjs');

const file = Buffer.from('-- hyprland.lua as it was at login\n');
const sum = fnv1a(file);

test('FNV-1a as hyprland.lua sums its text (32 bits)', () => {
  assert.equal(fnv1a(Buffer.from('')), 2166136261);
  assert.equal(fnv1a(Buffer.from('a')), 0xe40c292c);
  assert.equal(fnv1a(Buffer.from('foobar')), 0xbf9cf968);
});

test('the running config\'s report read from hyprctl eval\'s answer', () => {
  assert.deepEqual(readLuaReport(`error: atmos-lua 1 ${sum} /usr/share/atmos/hyprland.lua`), { contract: 1, sum, path: '/usr/share/atmos/hyprland.lua' });
  assert.deepEqual(readLuaReport(`error: atmos-lua 1 ${sum} /home/a/Atmos Public/linux/hyprland.lua`), { contract: 1, sum, path: '/home/a/Atmos Public/linux/hyprland.lua' }, 'a path with a space');
  assert.deepEqual(readLuaReport('error: atmos-lua 1 - -'), { contract: 1, sum: null, path: null }, 'no checksum (no debug library)');
  assert.deepEqual(readLuaReport('error: [string "local a = atmosLua; error(..."]:1: attempt to index a nil value (local \'a\')'), { contract: 0, sum: null, path: null }, 'a config from before the check');
  assert.equal(readLuaReport('ok'), null, 'a stand-in: can\'t be told');
  assert.equal(readLuaReport(''), null);
  assert.equal(readLuaReport('error: atmos-lua 1 12 /etc/passwd'), null, 'a path that isn\'t a .lua: not taken');
});

test('a match; a config from before the check or with another contract, or changed since login: log out to finish updating', () => {
  const read = path => (path === '/usr/share/atmos/hyprland.lua' ? file : null);
  assert.deepEqual(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT, sum, path: '/usr/share/atmos/hyprland.lua' }, { read }), { ok: true });
  assert.deepEqual(checkLuaReport(null, { read }), { ok: true }, 'nothing to go on: as before');
  assert.match(checkLuaReport({ contract: 0, sum: null, path: null }, { read }).why, /from before this update/);
  // The AppImage updated itself, the package didn't: the rules installed are old too, and logging out wouldn't help.
  const rules = contract => () => Buffer.from(`-- Atmos's rules\natmosLua = { contract = ${contract} }\n`);
  assert.equal(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT - 1, sum, path: '/usr/share/atmos/hyprland.lua' }, { read: rules(HYPRLAND_LUA_CONTRACT - 1) }).package, true);
  assert.equal(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT - 1, sum, path: '/usr/share/atmos/hyprland.lua' }, { read: rules(HYPRLAND_LUA_CONTRACT) }).package, false, 'the package too: log out');
  assert.equal(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT, sum, path: null }, { read: path => require('fs').readFileSync(require('path').join(__dirname, '../../../linux/hyprland.lua')) }).ok, true);
  assert.equal(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT - 1, sum, path: null }, { read: () => require('fs').readFileSync(require('path').join(__dirname, '../../../linux/hyprland.lua')) }).package, false, 'read from the real rules');
  assert.match(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT + 1, sum, path: null }, { read }).why, /newer than this Atmos/);
  assert.match(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT, sum: sum + 1, path: '/usr/share/atmos/hyprland.lua' }, { read }).why, /changed since you logged in/);
  assert.deepEqual(checkLuaReport({ contract: HYPRLAND_LUA_CONTRACT, sum: 5, path: '/gone/hyprland.lua' }, { read }), { ok: true }, 'the file gone: the contract alone');
});
