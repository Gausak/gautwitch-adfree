import assert from 'node:assert/strict';
import test from 'node:test';

import { createFetchHook, headersToObject } from '../src/scripts/fetch_hook.js';

const MASTER_URL = 'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a';
const MEDIA_URL = 'https://video-weaver.x.hls.ttvnw.net/v1/playlist/A.m3u8';

const fakeSkipper = {
  isLiveMasterUrl: (url) => url.includes('usher.ttvnw.net'),
  isLiveMediaUrl: (url) => url.includes('video-weaver'),
  processMasterPlaylist: (_url, text) => `M:${text}`,
  processMediaPlaylist: (_url, text) => Promise.resolve(`P:${text}`),
  rewriteTokenRequest: (body) =>
    typeof body === 'string' && body.includes('"site"')
      ? body.replace('"site"', '"embed"')
      : null
};

function setup(responses = {}) {
  const calls = [];
  const headerReports = [];
  const originalFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const body =
      init && init.body !== undefined
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined;
    calls.push({ url, body });
    const [status, text] = responses[url] || [200, 'BODY'];
    return new Response(text, { status });
  };
  const fetch = createFetchHook({
    originalFetch,
    adSkipper: fakeSkipper,
    onGqlHeaders: (headers) => headerReports.push(headers)
  });
  return { fetch, calls, headerReports };
}

test('converts any headers shape to a plain object', () => {
  assert.deepEqual(headersToObject(undefined), {});
  assert.deepEqual(headersToObject({ A: '1' }), { A: '1' });
  assert.deepEqual(headersToObject([['A', '1']]), { A: '1' });
  assert.deepEqual(headersToObject(new Headers({ A: '1' })), { a: '1' });
});

test('rewrites GraphQL token requests and reports their headers', async () => {
  const { fetch, calls, headerReports } = setup();
  await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { Authorization: 'OAuth x' },
    body: '{"playerType":"site"}'
  });
  assert.equal(calls[0].body, '{"playerType":"embed"}');
  assert.deepEqual(headerReports, [{ Authorization: 'OAuth x' }]);

  await fetch(
    new Request('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-Id': 'c' },
      body: '{"playerType":"site"}'
    })
  );
  assert.equal(calls[1].body, '{"playerType":"embed"}');
  assert.deepEqual(headerReports[1], {
    'client-id': 'c',
    'content-type': 'text/plain;charset=UTF-8'
  });

  await fetch('https://gql.twitch.tv/gql', { method: 'POST', body: '{}' });
  assert.equal(calls[2].body, '{}');
});

test('hands live playlists to the ad-skipping core', async () => {
  const { fetch } = setup({
    [MASTER_URL]: [200, 'master'],
    [MEDIA_URL]: [200, 'media']
  });

  const master = await fetch(MASTER_URL);
  assert.equal(await master.text(), 'M:master');
  assert.equal(
    master.headers.get('content-type'),
    'application/vnd.apple.mpegurl'
  );

  const media = await fetch(MEDIA_URL);
  assert.equal(media.status, 200);
  assert.equal(await media.text(), 'P:media');
});

test('leaves failed responses and other requests alone', async () => {
  const { fetch, calls } = setup({
    [MASTER_URL]: [403, 'denied'],
    'https://example.com/x': [200, 'plain']
  });
  const denied = await fetch(MASTER_URL);
  assert.equal(denied.status, 403);
  assert.equal(await denied.text(), 'denied');

  const plain = await fetch('https://example.com/x');
  assert.equal(await plain.text(), 'plain');
  assert.equal(calls.length, 2);
});

test('returns the original response when processing fails', async () => {
  const fetch = createFetchHook({
    originalFetch: async () => new Response('media', { status: 200 }),
    adSkipper: {
      ...fakeSkipper,
      processMediaPlaylist: () => Promise.reject(new Error('boom'))
    },
    onGqlHeaders: () => {}
  });
  const response = await fetch(MEDIA_URL);
  assert.equal(await response.text(), 'media');
});
