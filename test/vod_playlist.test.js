import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildFakeVodPlaylist,
  vodIdFromUsherUrl
} from '../src/scripts/vod_playlist.js';

function vodNetwork(video, playlists = {}) {
  const requests = [];
  const fetchFn = async (url, init) => {
    requests.push({ url, init });
    if (url === 'https://gql.twitch.tv/gql') {
      return new Response(JSON.stringify({ data: { video } }));
    }
    if (url in playlists) return new Response(playlists[url]);
    return new Response('missing', { status: 404 });
  };
  return { fetchFn, requests };
}

const ARCHIVE = {
  broadcastType: 'ARCHIVE',
  createdAt: '2024-05-01T00:00:00Z',
  seekPreviewsURL:
    'https://d2nvs31859zcd8.cloudfront.net/abc_123_456/storyboards/123-info.json',
  owner: { login: 'canal' }
};
const CDN = 'https://d2nvs31859zcd8.cloudfront.net/abc_123_456';

test('extracts numeric VOD ids from usher URLs only', () => {
  assert.equal(
    vodIdFromUsherUrl('https://usher.ttvnw.net/vod/123.m3u8?sig=x'),
    '123'
  );
  assert.equal(
    vodIdFromUsherUrl('https://usher.ttvnw.net/vod/v2/1.m3u8'),
    null
  );
  assert.equal(
    vodIdFromUsherUrl('https://usher.ttvnw.net/vod/1"){x}.m3u8'),
    null
  );
  assert.equal(vodIdFromUsherUrl('https://evil.example/vod/123.m3u8'), null);
});

test('builds the master from the qualities the CDN has, best first', async () => {
  const { fetchFn, requests } = vodNetwork(ARCHIVE, {
    [`${CDN}/chunked/index-dvr.m3u8`]: '#EXTM3U\n0.ts\n',
    [`${CDN}/720p60/index-dvr.m3u8`]: '#EXTM3U\n0.mp4\n',
    [`${CDN}/720p60/init-0.mp4`]: 'ftyp hev1',
    [`${CDN}/160p30/index-dvr.m3u8`]: '#EXTM3U\n0.mp4\n'
  });
  const playlist = await buildFakeVodPlaylist('123', fetchFn);
  assert.match(playlist, /^#EXTM3U\n#EXT-X-TWITCH-INFO:ORIGIN="s3"/);
  assert.deepEqual(playlist.match(/GROUP-ID="[^"]+"/g), [
    'GROUP-ID="1080p"',
    'GROUP-ID="720p60"',
    'GROUP-ID="160p30"'
  ]);
  assert.ok(playlist.includes('AUTOSELECT=YES,DEFAULT=YES'));
  assert.ok(
    playlist.includes('CODECS="avc1.4D001E,mp4a.40.2",RESOLUTION=1920x1080')
  );
  assert.ok(
    playlist.includes('CODECS="hev1.1.6.L93.B0,mp4a.40.2",RESOLUTION=1280x720')
  );
  assert.ok(
    playlist.includes('CODECS="hev1.1.6.L93.B0,mp4a.40.2",RESOLUTION=284x160')
  );
  assert.ok(
    JSON.parse(requests[0].init.body).query.includes('video(id: "123")')
  );
  assert.equal(
    requests.find((r) => r.url.endsWith('chunked/index-dvr.m3u8')).init.cache,
    'force-cache'
  );
});

test('uses the highlight and old-upload CDN layouts', async () => {
  const highlight = vodNetwork(
    { ...ARCHIVE, broadcastType: 'HIGHLIGHT' },
    { [`${CDN}/chunked/highlight-123.m3u8`]: '0.ts' }
  );
  assert.ok(
    (await buildFakeVodPlaylist('123', highlight.fetchFn)).includes(
      `${CDN}/chunked/highlight-123.m3u8`
    )
  );

  const upload = vodNetwork(
    { ...ARCHIVE, broadcastType: 'UPLOAD', createdAt: '2022-01-01T00:00:00Z' },
    {
      [`${CDN.replace('/abc_123_456', '')}/canal/123/abc_123_456/chunked/index-dvr.m3u8`]:
        '0.ts'
    }
  );
  assert.ok(
    (await buildFakeVodPlaylist('123', upload.fetchFn)).includes(
      '/canal/123/abc_123_456/chunked/index-dvr.m3u8'
    )
  );
});

test('gives up without data, without qualities or with a bad id', async () => {
  assert.equal(
    await buildFakeVodPlaylist('123', vodNetwork(null).fetchFn),
    null
  );
  assert.equal(
    await buildFakeVodPlaylist(
      '123',
      vodNetwork({ ...ARCHIVE, seekPreviewsURL: null }).fetchFn
    ),
    null
  );
  assert.equal(
    await buildFakeVodPlaylist('123', vodNetwork(ARCHIVE).fetchFn),
    null
  );

  const { fetchFn, requests } = vodNetwork(ARCHIVE);
  assert.equal(await buildFakeVodPlaylist('1") { x }', fetchFn), null);
  assert.equal(requests.length, 0);
});
