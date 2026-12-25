'use strict';
// The test servers' certificate (test-tls.cjs): made when a test loads it,
// never a key in the repo, and good for what the tests ask of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { cert, key, makeTestTls, NAMES } = require('./test-tls.cjs');

test('no key or certificate in the repo: made afresh each time', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'test-tls.cjs'), 'utf8'), /-----BEGIN [A-Z ]+-----\s+[A-Za-z0-9+/]{40}/, 'no PEM block');
  const again = makeTestTls();
  assert.notEqual(again.key, key);
  assert.notEqual(again.cert, cert);
});

test('a certificate of its own CA, naming the test hosts (and the two real ones the e2e checks stand in for), for a day', () => {
  const x509 = new crypto.X509Certificate(cert);
  assert.equal(x509.subject, 'CN=Atmos test server');
  assert.equal(x509.issuer, x509.subject);
  assert.equal(x509.ca, true);
  assert.equal(x509.verify(x509.publicKey), true, 'signed by its own key');
  assert.equal(x509.checkPrivateKey(crypto.createPrivateKey(key)), true);
  assert.equal(x509.subjectAltName, NAMES.map(name => `DNS:${name}`).join(', '));
  assert.deepEqual(NAMES, ['api.test.example', 'other.test.example', 'elsewhere.example', 'api.github.com', 'geocoding-api.open-meteo.com']);
  for (const name of NAMES) assert.equal(x509.checkHost(name), name);
  assert.equal(x509.checkHost('example.com'), undefined);
  const from = Date.parse(x509.validFrom), to = Date.parse(x509.validTo);
  assert.ok(from <= Date.now() && Date.now() < to);
  assert.ok(to - from <= 2 * 24 * 3600 * 1000, 'short-lived');
  assert.equal(x509.publicKey.asymmetricKeyDetails.namedCurve, 'prime256v1');
});

test('an HTTPS server with it is trusted with it as the CA, for its names only', async t => {
  const server = https.createServer({ cert, key }, (request, response) => response.end(`hello ${request.headers.host}`));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const get = (servername, { trusted = true } = {}) => new Promise(resolve => {
    https.get({ host: '127.0.0.1', port, servername, headers: { host: servername }, ...(trusted ? { ca: [cert] } : {}), agent: false }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(body));
    }).on('error', error => resolve(error.code));
  });
  for (const name of NAMES) assert.equal(await get(name), `hello ${name}`);
  assert.equal(await get('example.com'), 'ERR_TLS_CERT_ALTNAME_INVALID');
  assert.equal(await get('api.github.com', { trusted: false }), 'DEPTH_ZERO_SELF_SIGNED_CERT', 'trusted only where a test passes it');
});
