import assert from 'node:assert/strict';
import test from 'node:test';

const MASTER_URL = 'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a';
const MEDIA_URL = 'https://video-weaver.x.hls.ttvnw.net/v1/playlist/A.m3u8';

const nativeSends = [];
class FakeXHR extends EventTarget {
  open(method, url) {
    this.opened = { method, url };
  }
  send(body) {
    nativeSends.push({ xhr: this, body });
    queueMicrotask(() => this.dispatchEvent(new Event('loadend')));
  }
  setRequestHeader(name, value) {
    this.headers = { ...this.headers, [name]: value };
  }
}
globalThis.XMLHttpRequest = FakeXHR;

const network = new Map();
const nativeFetch = async (url) => {
  const entry = network.get(url);
  if (!entry) return new Response('missing', { status: 404 });
  return new Response(entry[1], { status: entry[0] });
};

const headerReports = [];
const { installXhrHook } = await import('../src/scripts/xhr_hook.js');
installXhrHook({
  adSkipper: {
    isLiveMasterUrl: (url) => url.includes('usher.ttvnw.net/api'),
    isLiveMediaUrl: (url) => url.includes('video-weaver'),
    processMasterPlaylist: (_url, text) => `M:${text}`,
    processMediaPlaylist: (_url, text) => Promise.resolve(`P:${text}`),
    rewriteTokenRequest: (body) =>
      typeof body === 'string' && body.includes('"site"')
        ? body.replace('"site"', '"embed"')
        : null
  },
  nativeFetch,
  onGqlHeaders: (headers) => headerReports.push(headers)
});

function request(url, { body, headers } = {}) {
  const xhr = new FakeXHR();
  const events = [];
  for (const type of ['readystatechange', 'load', 'error', 'loadend']) {
    xhr.addEventListener(type, () => events.push(type));
  }
  xhr.open('GET', url);
  for (const [name, value] of Object.entries(headers || {})) {
    xhr.setRequestHeader(name, value);
  }
  const before = nativeSends.length;
  return new Promise((resolve) => {
    xhr.addEventListener('loadend', () =>
      resolve({
        xhr,
        events,
        native: nativeSends.length > before ? nativeSends.at(-1) : null
      })
    );
    xhr.send(body);
  });
}

test('rewrites GraphQL token requests and reports their headers', async () => {
  const { native } = await request('https://gql.twitch.tv/gql', {
    body: '{"playerType":"site"}',
    headers: { Authorization: 'OAuth x' }
  });
  assert.equal(native.body, '{"playerType":"embed"}');
  assert.deepEqual(headerReports.at(-1), { Authorization: 'OAuth x' });

  const before = headerReports.length;
  await request('https://example.com/api', { headers: { Authorization: 'y' } });
  assert.equal(headerReports.length, before, 'only GraphQL headers are kept');
});

test('answers live master and media playlists with the processed text', async () => {
  network.set(MASTER_URL, [200, 'master']);
  network.set(MEDIA_URL, [200, 'media']);

  const master = await request(MASTER_URL);
  assert.equal(master.native, null);
  assert.equal(master.xhr.responseText, 'M:master');
  assert.equal(master.xhr.status, 200);
  assert.equal(master.xhr.readyState, 4);
  assert.equal(
    master.xhr.getResponseHeader('Content-Type'),
    'application/vnd.apple.mpegurl'
  );
  assert.deepEqual(master.events, ['readystatechange', 'load', 'loadend']);

  const media = await request(MEDIA_URL);
  assert.equal(media.xhr.responseText, 'P:media');
});

test('falls back to the real request when the playlist fetch fails', async (t) => {
  t.mock.method(console, 'warn', () => {});
  network.set(MEDIA_URL, [500, 'error']);
  const media = await request(MEDIA_URL);
  assert.ok(media.native, 'sent natively');
});

test('swallows Sentry reports', async () => {
  const sentry = await request('https://o1.ingest.sentry.io/api/1/envelope/');
  assert.equal(sentry.native, null);
  assert.deepEqual(sentry.events, ['error', 'loadend']);
});

test('restores muted VOD segments', async () => {
  const url =
    'https://d1m7jfoe9zdc1j.cloudfront.net/abc/chunked/index-dvr.m3u8';
  network.set(url, [200, '#EXTM3U\n0-unmuted.ts\n1.ts\n']);
  const vod = await request(url);
  assert.equal(vod.xhr.responseText, '#EXTM3U\n0-muted.ts\n1.ts\n');
});

test('passes everything else and non-numeric VOD ids through', async () => {
  for (const url of [
    'https://example.com/page',
    'https://usher.ttvnw.net/vod/v2/123.m3u8'
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const result = await request(url);
    assert.ok(result.native, url);
  }
});

test('keeps the URL of URL objects', async () => {
  const xhr = new FakeXHR();
  xhr.open('GET', new URL('https://example.com/u'));
  assert.equal(xhr._tafUrl, 'https://example.com/u');
});
