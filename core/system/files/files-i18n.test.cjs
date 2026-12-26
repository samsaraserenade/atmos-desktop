'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'i18n.js')).href);
const placeholders = value => [...String(value).matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('the language tag is normalised: tr, tr_TR, tr-TR and regional variants are Turkish', async () => {
  const I = await load();
  for (const tag of ['tr', 'tr_TR.UTF-8', 'tr-TR', 'tr_CY', 'TR']) assert.equal(I.normalizeLanguage(tag), 'tr', tag);
  for (const tag of ['en_US.UTF-8', 'de_DE', 'az_AZ', '', null, undefined]) assert.equal(I.normalizeLanguage(tag), 'en', String(tag));
});

test('Turkish translator: catalogs, interpolation, counts, error codes and type labels', async () => {
  const I = await load();
  const tr = I.createTranslator('tr_TR.UTF-8');
  assert.equal(tr.language, 'tr');
  assert.equal(tr.t('Properties'), 'Özellikler');
  assert.equal(tr.t('“{name}” moved to the Trash', { name: 'a.txt' }), '“a.txt” Çöp Kutusuna taşındı');
  assert.equal(tr.t('Unknown key stays English'), 'Unknown key stays English');
  assert.equal(tr.count(1, 'item', 'items'), '1 öğe');
  assert.equal(tr.count(1234, 'folder', 'folders'), '1.234 klasör');
  assert.equal(tr.errorText('ENOAPP', 'fallback'), 'Bu dosya türünü açan uygulama yok');
  assert.equal(tr.errorText('EFOO', 'The English fallback'), 'The English fallback');
  assert.equal(tr.typeLabel('PNG image'), 'PNG görseli');
  assert.equal(tr.typeLabel('JS source code'), 'JS kaynak kodu');
  assert.equal(tr.typeLabel('Folder'), 'Klasör');
  assert.equal(tr.typeLabel('PDF document'), 'PDF belgesi');
});

test('English translator keeps the source strings and English plurals', async () => {
  const I = await load();
  const en = I.createTranslator('en_US.UTF-8');
  assert.equal(en.language, 'en');
  assert.equal(en.t('Properties'), 'Properties');
  assert.equal(en.t('“{name}” moved to the Trash', { name: 'a.txt' }), '“a.txt” moved to the Trash');
  assert.equal(en.count(1, 'item', 'items'), '1 item');
  assert.equal(en.count(3, 'item', 'items'), '3 items');
  assert.equal(en.errorText('ENOAPP', 'No application'), 'No application');
  assert.equal(en.typeLabel('PNG image'), 'PNG image');
});

test('every Turkish catalog value is non-empty and keeps the English placeholders', async () => {
  const I = await load();
  for (const [source, translated] of Object.entries(I.CATALOGS.tr)) {
    assert.equal(typeof translated, 'string', source);
    assert.ok(translated.trim().length > 0, `empty translation for ${JSON.stringify(source)}`);
    assert.deepEqual(placeholders(translated), placeholders(source), `placeholders differ for ${JSON.stringify(source)}`);
  }
});

test('an explicit language override is honoured before navigator languages', async () => {
  const before = globalThis.ATMOS_FILES_LANG;
  globalThis.ATMOS_FILES_LANG = 'tr-TR';
  try {
    const I = await import(`${pathToFileURL(path.join(__dirname, 'i18n.js')).href}?override=tr`);
    assert.equal(I.detectLanguage(), 'tr');
  } finally {
    if (before === undefined) delete globalThis.ATMOS_FILES_LANG; else globalThis.ATMOS_FILES_LANG = before;
  }
});
