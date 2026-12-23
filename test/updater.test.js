import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

// The updater against a fake Homebrew Channel, with its own signing key.
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'P-256'
});
const spki = publicKey
  .export({ type: 'spki', format: 'der' })
  .toString('base64');

const store = new Map();
const calls = [];
class FakeBridge {
  call(uri, params) {
    calls.push({ uri, params: JSON.parse(params), bridge: this });
    if (uri.endsWith('/exec')) {
      this.onservicecallback(JSON.stringify({ returnValue: true }));
    }
  }
  cancel() {
    this.cancelled = true;
  }
}
let feed = null;
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};
globalThis.WebOSServiceBridge = FakeBridge;
globalThis.fetch = (url, init) => {
  assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/Gausak\//);
  assert.equal(init.credentials, 'omit');
  return Promise.resolve({
    ok: feed !== null,
    text: () => Promise.resolve(feed)
  });
};

const { APP_ID } = await import('../src/constants/global.constants.js');
const { UPDATE_DOWNLOADS, UPDATE_PUBLIC_KEY } = await import(
  '../src/constants/update.constants.js'
);
const { checkForUpdate, isNewer, openSigned, readUpdate, updateState } =
  await import('../src/scripts/updater.js');

function sign(text, key = privateKey) {
  const payload = Buffer.from(text);
  return JSON.stringify({
    payload: payload.toString('base64'),
    signature: crypto
      .sign('sha256', payload, { key, dsaEncoding: 'ieee-p1363' })
      .toString('base64')
  });
}

function describe(version, change = {}) {
  return JSON.stringify({
    id: APP_ID,
    version,
    ipkUrl: `${UPDATE_DOWNLOADS}v${version}/${APP_ID}_${version}_all.ipk`,
    sha256: 'a'.repeat(64),
    notes: { en: ['New'], es: ['Nuevo'] },
    ...change
  });
}

test('only a text signed with our key is read', async () => {
  const text = describe('1.0.1');
  const signed = sign(text);
  assert.equal(await openSigned(signed, spki), text);

  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  assert.equal(await openSigned(sign(text, other.privateKey), spki), null);

  const changed = JSON.parse(signed);
  changed.payload = Buffer.from(describe('9.9.9')).toString('base64');
  assert.equal(await openSigned(JSON.stringify(changed), spki), null);
  const unsigned = { payload: JSON.parse(signed).payload };
  assert.equal(await openSigned(JSON.stringify(unsigned), spki), null);
  assert.equal(await openSigned('<html>', spki), null);
  assert.equal(await openSigned(signed), null, 'the key in the app is another');
  assert.equal(Buffer.from(UPDATE_PUBLIC_KEY, 'base64').length, 91);
});

test('a signed text only counts for this app and its own releases', () => {
  assert.equal(readUpdate(describe('1.0.1')).version, '1.0.1');
  for (const change of [
    { id: 'twitch.adamffdev.v1' },
    { version: "1.0.1'; reboot" },
    { version: 2 },
    { sha256: 'abc' },
    { ipkUrl: 'https://example.com/a.ipk' },
    { ipkUrl: `${UPDATE_DOWNLOADS}v1.0.0/${APP_ID}_1.0.0_all.ipk` }
  ]) {
    assert.equal(readUpdate(describe('1.0.1', change)), null);
  }
  const long = readUpdate(
    describe('1.0.1', { notes: { en: Array(50).fill('x'.repeat(900)), es: 1 } })
  );
  assert.equal(long.notes.en.length, 12);
  assert.equal(long.notes.en[0].length, 200);
  assert.equal(long.notes.es, undefined);
});

test('versions compare as numbers and never go back', () => {
  assert.equal(isNewer('1.0.10', '1.0.9'), true);
  assert.equal(isNewer('2.0.0', '1.9.9'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.9.9', '1.0.0'), false);
});

test('a feed with another signature is refused, and no feed is told', async () => {
  feed = sign(describe('1.0.1'));
  await checkForUpdate();
  assert.equal(updateState().phase, 'rejected');
  assert.equal(updateState().update, null);
  feed = null;
  await checkForUpdate();
  assert.equal(updateState().phase, 'offline');
});

test('installs what was signed, tells how it goes and survives a failure', async (t) => {
  // The key in the app is the real one: let this test's signature through.
  const { subtle } = globalThis.crypto;
  t.mock.method(subtle, 'verify', () => Promise.resolve(true));
  const { installUpdate } = await import('../src/scripts/updater.js');
  feed = sign(describe('1.0.1'));
  await checkForUpdate();
  assert.equal(updateState().phase, 'available');

  calls.length = 0;
  await installUpdate();
  const [again, install] = calls;
  assert.match(again.params.command, /"version": \*"1\.0\.1"/);
  assert.match(again.params.command, new RegExp(APP_ID.replace(/\./g, '\\.')));
  assert.match(install.uri, /hbchannel\.service\/install$/);
  assert.equal(install.params.ipkHash, 'a'.repeat(64));
  assert.ok(install.params.ipkUrl.startsWith(UPDATE_DOWNLOADS));

  const answer = (a) => install.bridge.onservicecallback(JSON.stringify(a));
  answer({ statusText: 'Downloading…', progress: 41.6 });
  assert.deepEqual(updateState().text.params, { percent: 42 });
  answer({ statusText: 'Installing…' });
  assert.equal(updateState().text.key, 'update.installing');
  answer({ returnValue: false, errorText: 'Invalid file checksum' });
  assert.equal(updateState().phase, 'available');
  assert.equal(updateState().text.key, 'update.failed');
  assert.equal(install.bridge.cancelled, true);

  await installUpdate();
  calls[3].bridge.onservicecallback(
    JSON.stringify({ returnValue: false, errorText: 'Service does not exist' })
  );
  assert.equal(updateState().text.key, 'update.needsHomebrew');
});

test('the id and the version are the same everywhere', async () => {
  const fs = await import('node:fs');
  const json = (name) => JSON.parse(fs.readFileSync(name, 'utf8'));
  const { APP_NAME, APP_VERSION } = await import(
    '../src/constants/global.constants.js'
  );
  const appinfo = json('assets/appinfo.json');
  assert.deepEqual(
    [appinfo.id, appinfo.title, appinfo.version],
    [APP_ID, APP_NAME, APP_VERSION]
  );
  assert.equal(json('package.json').version, APP_VERSION);
});
