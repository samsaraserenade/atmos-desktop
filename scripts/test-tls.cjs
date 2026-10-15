'use strict';
/**
 * A self-signed certificate and key for local HTTPS test servers (unit
 * tests and the end-to-end checks of atmos.fetch()), made afresh each time a
 * test loads this: the key lives only in that test's memory, never in the
 * repo. It names api.test.example, other.test.example, elsewhere.example,
 * api.github.com (so the extension template can be run against it) and
 * geocoding-api.open-meteo.com (the Location service's search), is its own
 * CA, is valid for a day, and is trusted only where a test passes it as a
 * CA.
 *
 * Made with node's crypto alone (no openssl, which Windows lacks): an X.509
 * v3 certificate written out in DER below, signed with its own P-256 key.
 */
const crypto = require('crypto');

const NAMES = Object.freeze(['api.test.example', 'other.test.example', 'elsewhere.example', 'api.github.com', 'geocoding-api.open-meteo.com']);

// ── DER: the little of it a certificate needs ────────────────────────────────
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const size = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) size.unshift(n % 256);
  const length = body.length < 0x80 ? [body.length] : [0x80 | size.length, ...size];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const sequence = (...parts) => der(0x30, ...parts);
const set = (...parts) => der(0x31, ...parts);
const integer = bytes => der(0x02, bytes);
const boolean = value => der(0x01, Buffer.from([value ? 0xff : 0]));
const utf8 = text => der(0x0c, Buffer.from(text, 'utf8'));
const octets = bytes => der(0x04, bytes);
const bits = bytes => der(0x03, Buffer.from([0]), bytes);
const explicit = (n, ...parts) => der(0xa0 | n, ...parts);
/** An object identifier, "1.2.840…". */
function oid(text) {
  const [first, second, ...rest] = text.split('.').map(Number);
  const out = [40 * first + second];
  for (const n of rest) {
    const groups = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) groups.unshift(0x80 | (v & 0x7f));
    out.push(...groups);
  }
  return der(0x06, Buffer.from(out));
}
/** UTCTime: YYMMDDHHMMSSZ. */
const time = date => der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`, 'ascii'));

/** { cert, key } (PEM): a certificate naming `names`, its own CA, valid from a minute ago for a day. */
function makeTestTls(names = NAMES, now = Date.now()) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const subject = sequence(set(sequence(oid('2.5.4.3'), utf8('Atmos test server'))));
  const ecdsaWithSha256 = sequence(oid('1.2.840.10045.4.3.2'));
  const extension = (id, critical, value) => sequence(oid(id), ...(critical ? [boolean(true)] : []), octets(value));
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // positive, and no leading zero byte
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))), // v3
    integer(serial),
    ecdsaWithSha256,
    subject,
    sequence(time(new Date(now - 60 * 1000)), time(new Date(now + 24 * 3600 * 1000))),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, sequence(
      extension('2.5.29.19', true, sequence(boolean(true))), // basicConstraints: a CA
      extension('2.5.29.17', false, sequence(...names.map(name => der(0x82, Buffer.from(name, 'ascii'))))), // subjectAltName: DNS names
    )),
  );
  const certificate = sequence(tbs, ecdsaWithSha256, bits(crypto.sign('sha256', tbs, privateKey)));
  const lines = certificate.toString('base64').match(/.{1,64}/g).join('\n');
  return { cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

module.exports = { ...makeTestTls(), makeTestTls, NAMES };
