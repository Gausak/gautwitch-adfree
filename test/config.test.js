import assert from 'node:assert/strict';
import test from 'node:test';

const KEY = 'gautwitch-configuration';
/** The one of the original app, shared with the first versions of this one. */
const SHARED_KEY = 'taf-configuration';
let loads = 0;

function fakeStorage(stored, key) {
  const data = new Map(stored === undefined ? [] : [[key, stored]]);
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v))
  };
}

async function loadConfig(t, stored, key = KEY) {
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const storage = fakeStorage(stored, key);
  globalThis.window = { localStorage: storage };
  const config = await import(`../src/config.js?load=${++loads}`);
  return { config, storage };
}

const stored = (storage) => JSON.parse(storage.data.get(KEY));

test('returns defaults without writing anything when nothing is stored', async (t) => {
  const { config, storage } = await loadConfig(t);
  assert.equal(config.configRead('uiTheme'), 'OLED (pure black)');
  assert.equal(config.configRead('quality'), 'Best');
  assert.equal(config.configRead('catchUpLive'), '10');
  assert.equal(config.configRead('highlightMentions'), true);
  assert.equal(config.configRead('chatFade'), 'Off');
  assert.equal(config.configRead('hideBadges'), false);
  assert.equal(config.configRead('uiScale'), '100');
  assert.equal(config.configRead('startPage'), '/');
  assert.equal(config.configRead('greenAction'), 'chat');
  assert.equal(config.configRead('yellowAction'), 'screenOff');
  assert.equal(config.configRead('blueAction'), 'diagnostics');
  assert.equal(config.configRead('chatOverlayWidth'), 380);
  assert.equal(storage.data.size, 0);
});

test('reads stored values and falls back to the default for invalid options', async (t) => {
  const { config } = await loadConfig(
    t,
    JSON.stringify({
      uiTheme: 'Original',
      chatPosition: 'Middle',
      quality: '720p'
    })
  );
  assert.equal(config.configRead('uiTheme'), 'Original');
  assert.equal(config.configRead('chatPosition'), 'Bottom Right');
  assert.equal(config.configRead('quality'), '720p');
});

test('the old best-quality switch turned off becomes automatic quality', async (t) => {
  const { config, storage } = await loadConfig(
    t,
    JSON.stringify({ lockBestQuality: false })
  );
  assert.equal(config.configRead('quality'), 'Auto');
  assert.deepEqual(stored(storage), { quality: 'Auto' });
});

test('drops settings that no longer exist from storage', async (t) => {
  const { config, storage } = await loadConfig(
    t,
    JSON.stringify({
      enableAdBlock: false,
      forceEmbedToken: false,
      loadEmotes: true,
      enableLowLatency: true,
      useCustomProxy: true,
      proxyServer1: 'https://proxy.example/',
      customProxyUrl: 'https://old.example/',
      chatPosition: 'Top Left'
    })
  );
  assert.deepEqual(stored(storage), { chatPosition: 'Top Left' });
  assert.equal(config.configRead('chatPosition'), 'Top Left');
});

test('brings the settings over from the shared key and leaves it alone', async (t) => {
  const old = JSON.stringify({ chatPosition: 'Top Left', enableAdBlock: true });
  const { config, storage } = await loadConfig(t, old, SHARED_KEY);
  assert.equal(config.configRead('chatPosition'), 'Top Left');
  assert.deepEqual(stored(storage), { chatPosition: 'Top Left' });
  config.configWrite('chatPosition', 'Top Right');
  assert.equal(
    storage.data.get(SHARED_KEY),
    old,
    'the original app keeps its own'
  );
});

test('ignores corrupt storage', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const bad of ['{not json', '[1,2]', 'null', '42']) {
    // eslint-disable-next-line no-await-in-loop
    const { config } = await loadConfig(t, bad);
    assert.equal(config.configRead('uiTheme'), 'OLED (pure black)');
  }
});

test('writes persist and notify listeners with old and new values', async (t) => {
  const { config, storage } = await loadConfig(t);
  const events = [];
  config.configAddChangeListener('chatPosition', (evt) =>
    events.push(evt.detail)
  );
  config.configWrite('chatPosition', 'Top Left');
  assert.deepEqual(events, [
    { key: 'chatPosition', newValue: 'Top Left', oldValue: 'Bottom Right' }
  ]);
  assert.deepEqual(stored(storage), { chatPosition: 'Top Left' });
  assert.equal(config.configRead('chatPosition'), 'Top Left');
});

test('rejects unknown settings', async (t) => {
  const { config } = await loadConfig(t);
  assert.throws(() => config.configRead('enableAdBlock'), /unknown config key/);
  assert.throws(() => config.configWrite('nope', 1), /unknown config key/);
  assert.throws(
    () => config.configAddChangeListener('nope', () => {}),
    /unknown config key/
  );
});

test('the best quality stops at 1080p; 2K is explicit', async () => {
  const { qualityMaxHeight } = await import(
    '../src/constants/config.constants.js'
  );
  assert.equal(qualityMaxHeight('Best'), 1080);
  assert.equal(qualityMaxHeight('1440p'), 1440);
  assert.equal(qualityMaxHeight('Auto'), 0);
});
