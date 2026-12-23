import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildPatchedWorkerSource,
  createWorkerHook
} from '../src/scripts/worker_hook.js';
import { readScript } from './support/core.js';

const USHER = 'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a';
const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/SRC.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=230000,RESOLUTION=284x160,FRAME-RATE=30.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/160.m3u8
`;
const AD_MEDIA = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/s1.ts
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`;
const VOD_URL = 'https://usher.ttvnw.net/vod/123.m3u8?sig=x';

/** Runs the patched worker script in a fresh context shaped like a Worker. */
function runPatchedWorker(settings) {
  const posted = [];
  const listeners = [];
  const requests = [];
  const context = {
    console: { warn: () => {}, log: () => {} },
    URL,
    Response,
    Request,
    Headers,
    setTimeout,
    clearTimeout,
    location: { origin: 'https://lg.tv.twitch.tv' }
  };
  context.self = context;
  context.postMessage = (message) => posted.push(message);
  context.addEventListener = (type, fn) => listeners.push({ type, fn });
  context.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    requests.push(url);
    if (url.startsWith('https://usher.ttvnw.net/api/'))
      return new Response(MASTER);
    if (url.includes('/SRC.m3u8')) return new Response(AD_MEDIA);
    if (url.startsWith('https://usher.ttvnw.net/vod/')) {
      return new Response('restricted', { status: 403 });
    }
    if (url === 'https://gql.twitch.tv/gql') {
      return new Response(
        JSON.stringify({
          data: {
            video: {
              broadcastType: 'ARCHIVE',
              createdAt: '2024-01-01T00:00:00Z',
              seekPreviewsURL:
                'https://cdn.cloudfront.net/abc_123/storyboards/123-info.json',
              owner: { login: 'canal' }
            }
          }
        })
      );
    }
    if (url.endsWith('index-dvr.m3u8')) return new Response('#EXTM3U\n0.ts\n');
    return new Response('missing', { status: 404 });
  };
  vm.createContext(context);
  vm.runInContext(
    buildPatchedWorkerSource({
      coreSource: readScript('ad_skip_core.js'),
      patchSource: readScript('patch_amazon_worker.js'),
      settings,
      workerSource:
        'self.twitchWorkerSawCore = typeof self.__tafCreateAdSkipper;'
    }),
    context
  );
  const sendMessage = (data) => {
    const event = { data, stopImmediatePropagation: () => {} };
    for (const l of listeners) if (l.type === 'message') l.fn(event);
  };
  return { context, posted, requests, sendMessage };
}

test('the patched worker script runs the core, the patch and then Twitch', async () => {
  const { context, posted } = runPatchedWorker({ lockBestQuality: true });
  assert.equal(context.twitchWorkerSawCore, 'function');

  const master = await (await context.fetch(USHER)).text();
  assert.ok(
    master.includes('SRC.m3u8') && !master.includes('160.m3u8'),
    master
  );

  const media = await (
    await context.fetch(
      'https://video-weaver.x.hls.ttvnw.net/v1/playlist/SRC.m3u8'
    )
  ).text();
  assert.ok(!media.includes('ad.ts') && media.includes('s1.ts'), media);
  assert.ok(posted.some((m) => m.tafType === 'tafAdEvent'));

  const sentry = await context.fetch('https://o1.ingest.sentry.io/api/1/');
  assert.equal(sentry.status, 204);
});

test('the settings message switches the quality lock off', async () => {
  const { context, sendMessage } = runPatchedWorker({ lockBestQuality: true });
  sendMessage({ tafType: 'tafSettings', lockBestQuality: false });
  const master = await (await context.fetch(USHER)).text();
  assert.equal(master, MASTER);
});

test('restricted archive VODs get the same fake playlist every time', async () => {
  const { context } = runPatchedWorker({ lockBestQuality: false });
  const first = await (await context.fetch(VOD_URL)).text();
  const second = await (await context.fetch(VOD_URL)).text();
  const groups = (text) => text.match(/GROUP-ID="[^"]+"/g);
  assert.deepEqual(groups(first), [
    'GROUP-ID="1080p"',
    'GROUP-ID="1080p60"',
    'GROUP-ID="1080p30"',
    'GROUP-ID="720p60"',
    'GROUP-ID="480p30"',
    'GROUP-ID="360p30"',
    'GROUP-ID="160p30"'
  ]);
  assert.deepEqual(groups(second), groups(first));
});

class FakeWorker extends EventTarget {
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.messages = [];
    this.terminated = false;
  }
  postMessage(message) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
}

function makeHook(overrides = {}) {
  const logs = [];
  const adEvents = [];
  const counts = [];
  const hook = createWorkerHook({
    OriginalWorker: FakeWorker,
    coreSource: '/*core*/',
    patchSource: '/*patch*/',
    getSettings: () => ({ lockBestQuality: true }),
    getGqlHeaders: () => ({}),
    onAdEvent: (event) => adEvents.push(event),
    onPatched: (count) => counts.push(count),
    log: (text) => logs.push(text),
    readScript: () => 'twitch();',
    ...overrides
  });
  return { hook, logs, adEvents, counts };
}

test('patched workers load a blob with the core in front of Twitch', async () => {
  const read = [];
  const { hook, counts } = makeHook({
    readScript: (url) => {
      read.push(url);
      return 'twitch();';
    },
    getGqlHeaders: () => ({ authorization: 'OAuth x' })
  });
  const worker = new hook.Worker(new URL('blob:https://twitch.tv/1'), { a: 1 });
  assert.deepEqual(read, ['blob:https://twitch.tv/1']);
  assert.ok(worker.url.startsWith('blob:'));
  assert.notEqual(worker.url, 'blob:https://twitch.tv/1');
  assert.deepEqual(worker.options, { a: 1 });
  assert.deepEqual(counts, [1]);
  assert.deepEqual(worker.messages, [
    { tafType: 'tafGqlHeaders', headers: { authorization: 'OAuth x' } }
  ]);

  const source = await resolveObjectURL(worker.url).text();
  assert.ok(
    source.startsWith('self.__tafSettings = {"lockBestQuality":true};')
  );
  assert.ok(source.includes('/*core*/') && source.includes('/*patch*/'));
  assert.ok(source.endsWith('twitch();'));

  const again = new hook.Worker('blob:https://twitch.tv/2');
  assert.equal(again.url, worker.url, 'identical scripts share one blob');
});

test('workers that cannot be read run unpatched', () => {
  const { hook, logs, counts } = makeHook({
    readScript: () => {
      throw new Error('denied');
    }
  });
  const worker = new hook.Worker('blob:x');
  assert.equal(worker.url, 'blob:x');
  assert.deepEqual(counts, []);
  assert.deepEqual(logs[0], {
    key: 'error.worker',
    params: { error: 'denied' }
  });

  const empty = makeHook({ readScript: () => '' });
  assert.equal(new empty.hook.Worker('blob:y').url, 'blob:y');
});

test('ad events from workers are consumed and broadcasts skip ended workers', () => {
  const { hook, adEvents } = makeHook();
  const worker = new hook.Worker('blob:x');
  const later = [];
  worker.addEventListener('message', (e) => later.push(e.data));

  const event = new Event('message');
  Object.defineProperty(event, 'data', {
    value: { tafType: 'tafAdEvent', event: { type: 'adStart' } }
  });
  worker.dispatchEvent(event);
  assert.deepEqual(adEvents, [{ type: 'adStart' }]);
  assert.deepEqual(later, [], 'other listeners never see it');

  const other = new hook.Worker('blob:y');
  worker.terminate();
  assert.equal(worker.terminated, true);
  hook.broadcast({ tafType: 'tafSettings', lockBestQuality: false });
  assert.deepEqual(worker.messages, []);
  assert.deepEqual(other.messages, [
    { tafType: 'tafSettings', lockBestQuality: false }
  ]);
});
