'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createExtensionPreferences } = require('./extension-preferences.cjs');

test('extensions default enabled and explicit disablement survives reload', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-extension-preferences-'));
  try {
    const file = path.join(root, 'preferences.json');
    const preferences = createExtensionPreferences(file);
    assert.equal(preferences.isEnabled('plugin', 'example'), true);
    preferences.setEnabled('plugin', 'example', false);
    assert.equal(createExtensionPreferences(file).isEnabled('plugin', 'example'), false);
    assert.deepEqual([...preferences.disabledIds('plugin')], ['example']);
    preferences.setEnabled('plugin', 'example', true);
    assert.equal(preferences.isEnabled('plugin', 'example'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extension enablement rejects invalid kinds and ids', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-extension-preferences-'));
  try {
    const preferences = createExtensionPreferences(path.join(root, 'preferences.json'));
    assert.throws(() => preferences.setEnabled('plugin', '../escape', false), /Invalid/);
    assert.throws(() => preferences.setEnabled('unknown', 'example', false), /Invalid/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('developer stand-ins: kept beside enablement, absolute folders only, cleared in one call', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-extension-preferences-'));
  try {
    const file = path.join(root, 'preferences.json');
    const preferences = createExtensionPreferences(file);
    assert.deepEqual(preferences.standIns(), {});
    preferences.setEnabled('plugin', 'clock', false);
    const folder = path.join(root, 'dev', 'finance');
    assert.equal(preferences.setStandIn('finance', `${folder}${path.sep}`), folder);
    assert.deepEqual(createExtensionPreferences(file).standIns(), { finance: folder });
    // Its own key: never read as a kind, and enablement keeps working beside it.
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).developerStandIns, { finance: folder });
    assert.deepEqual([...preferences.disabledIds('plugin')], ['clock']);
    assert.deepEqual([...preferences.disabledIds('developerStandIns')], []);
    assert.throws(() => preferences.setStandIn('finance', 'relative/finance'), /Invalid/);
    assert.throws(() => preferences.setStandIn('../escape', folder), /Invalid/);
    assert.throws(() => preferences.setStandIn('finance', null), /Invalid/);
    assert.equal(preferences.clearStandIn('finance'), true);
    assert.equal(preferences.clearStandIn('finance'), false);
    assert.deepEqual(preferences.standIns(), {});
    assert.equal('developerStandIns' in JSON.parse(fs.readFileSync(file, 'utf8')), false);
    assert.equal(preferences.isEnabled('plugin', 'clock'), false);
    // What a hand-edited file holds is checked when read: relative paths and bad ids are dropped.
    fs.writeFileSync(file, JSON.stringify({ developerStandIns: { finance: 'dev/finance', 'Bad Id': folder, ok: folder } }));
    assert.deepEqual(preferences.standIns(), { ok: folder });
    fs.writeFileSync(file, JSON.stringify({ developerStandIns: [folder] }));
    assert.deepEqual(preferences.standIns(), {});
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a notification\'s sound is off by default, and on stays on across reloads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-extension-preferences-'));
  try {
    const file = path.join(root, 'preferences.json');
    const preferences = createExtensionPreferences(file);
    assert.equal(preferences.notificationSound(), false);
    assert.equal(preferences.setNotificationSound(true), true);
    assert.equal(createExtensionPreferences(file).notificationSound(), true);
    assert.equal(createExtensionPreferences(file).notificationsEnabled(), true, 'the switch beside it left alone');
    assert.equal(preferences.setNotificationSound(false), false);
    assert.equal('notificationSound' in JSON.parse(fs.readFileSync(file, 'utf8')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extension notifications are on by default, and off stays off across reloads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-extension-preferences-'));
  try {
    const file = path.join(root, 'preferences.json');
    const preferences = createExtensionPreferences(file);
    assert.equal(preferences.notificationsEnabled(), true);
    assert.equal(preferences.setNotificationsEnabled(false), false);
    assert.equal(createExtensionPreferences(file).notificationsEnabled(), false);
    preferences.setEnabled('plugin', 'example', false);
    assert.equal(createExtensionPreferences(file).notificationsEnabled(), false);
    assert.equal(preferences.setNotificationsEnabled(true), true);
    assert.equal(createExtensionPreferences(file).notificationsEnabled(), true);
    assert.equal('notifications' in JSON.parse(fs.readFileSync(file, 'utf8')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
