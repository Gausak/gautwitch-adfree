import assert from 'node:assert/strict';
import test from 'node:test';

import {
  loadAdSkipCore,
  readScript,
  rejectingFetch,
  response
} from './support/core.js';

const createAdSkipper = loadAdSkipCore();
/** Lets the searches running in the background finish. */
const settle = () => new Promise((r) => setImmediate(r));

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/MAIN1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/MAIN720.m3u8
`;
const BACKUP_MASTER = MASTER.replace(/MAIN/g, 'BACKUP');
const AD_MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:100
#EXT-X-PROGRAM-DATE-TIME:2026-11-30T20:00:00.000Z
#EXTINF:2.000,live
https://edge/seg100.ts
#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="2026-11-30T20:00:02.000Z",DURATION=30
#EXT-X-DISCONTINUITY
#EXTINF:2.000,Amazon|123
https://edge/ad1.ts
#EXTINF:2.000,Amazon|123
https://edge/ad2.ts
#EXT-X-TWITCH-PREFETCH:https://edge/ad3.ts
`;
const AD_THEN_LIVE = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:200
#EXTINF:2.000,Amazon|1
https://edge/ad9.ts
#EXT-X-DISCONTINUITY
#EXTINF:2.000,live
https://edge/seg202.ts
#EXTINF:2.000,live
https://edge/seg203.ts
`;
const CLEAN = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:100
#EXTINF:2.000,live
https://edge/b100.ts
#EXTINF:2.000,live
https://edge/b101.ts
`;
const USHER =
  'https://usher.ttvnw.net/api/channel/hls/somechannel.m3u8?allow_source=true&sig=orig&token=orig&supported_codecs=avc1';
const MEDIA_720 =
  'https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/MAIN720.m3u8';

test('the core runs wrapped the way the player Worker loads it', () => {
  const scope = {};
  new Function(
    'self',
    `(function () { ${readScript('ad_skip_core.js')}\n}).call(self);`
  )(scope);
  assert.equal(typeof scope.__tafCreateAdSkipper, 'function');
});

test('classifies live master and media playlist URLs', () => {
  const sk = createAdSkipper({ fetch: rejectingFetch });
  assert.equal(sk.isLiveMasterUrl(USHER), true);
  assert.equal(
    sk.isLiveMasterUrl('https://usher.ttvnw.net/vod/123.m3u8?sig=x'),
    false
  );
  assert.equal(sk.isLiveMediaUrl(MEDIA_720), true);
  assert.equal(sk.isLiveMediaUrl(USHER), false);
  assert.equal(sk.isLiveMediaUrl('https://edge/seg100.ts'), false);
  assert.equal(sk.isLiveMediaUrl(undefined), false);
});

test('detects ads and strips them keeping the sequence coherent', () => {
  const sk = createAdSkipper({ fetch: rejectingFetch });
  assert.equal(sk.hasAds(AD_MEDIA), true);
  assert.equal(sk.hasAds(CLEAN), false);

  const running = sk.stripAds(AD_MEDIA);
  assert.equal(sk.hasAds(running), false, running);
  assert.ok(running.includes('seg100.ts') && !running.includes('ad1'));

  const ended = sk.stripAds(AD_THEN_LIVE);
  assert.ok(ended.includes('#EXT-X-MEDIA-SEQUENCE:201'), ended);
  assert.ok(ended.includes('seg202') && !ended.includes('ad9'));
  assert.equal(sk.hasAds(ended), false);
});

test('serves an ad-free backup stream and falls back to stripping', async () => {
  const calls = [];
  const events = [];
  const sk = createAdSkipper({
    fetch: (url, init) => {
      calls.push(url);
      if (url.includes('gql.twitch.tv')) {
        const pt = JSON.parse(init.body).variables.playerType;
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: {
                  value: `{"pt":"${pt}"}`,
                  signature: `sig${pt}`
                }
              }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        const pt = new URL(url).searchParams.get('sig').slice(3);
        return Promise.resolve(
          response(BACKUP_MASTER.replace(/BACKUP/g, `BACKUP_${pt}`))
        );
      }
      if (url.includes('BACKUP_')) return Promise.resolve(response(CLEAN));
      return Promise.reject(new Error(`unexpected ${url}`));
    },
    onEvent: (e) => events.push(e.type)
  });
  sk.onMasterPlaylist(USHER, MASTER);

  const out = await sk.processMediaPlaylist(MEDIA_720, AD_MEDIA);
  assert.equal(sk.hasAds(out), false, out);
  assert.ok(out.includes('b100'));
  assert.ok(
    calls.some((u) => u.includes('BACKUP_popout720')),
    calls.join('\n')
  );

  const before = calls.length;
  const again = await sk.processMediaPlaylist(MEDIA_720, AD_MEDIA);
  assert.ok(again.includes('b100'));
  assert.equal(calls.length - before, 1, 'a cached backup costs one fetch');

  const after = await sk.processMediaPlaylist(
    MEDIA_720,
    CLEAN.replace(/b1/g, 'm1')
  );
  assert.ok(after.includes('m100'));
  assert.deepEqual(
    events.filter((e) => e !== 'log'),
    ['adStart', 'adSkipped', 'adSkipped', 'adEnd']
  );

  const failing = createAdSkipper({ fetch: rejectingFetch });
  failing.onMasterPlaylist(USHER, MASTER);
  const stripped = await failing.processMediaPlaylist(MEDIA_720, AD_MEDIA);
  assert.equal(failing.hasAds(stripped), false);
});

test('the live token is left alone until its player type gets ads', async () => {
  const logs = [];
  const events = [];
  const sk = createAdSkipper({
    fetch: rejectingFetch,
    holdMs: 0,
    onEvent: (e) => {
      events.push(e);
      logs.push(e.text || e.type);
    },
    source: 'test'
  });
  const live = {
    operationName: 'Channel_Query',
    variables: { login: 'canal', playerType: 'pulsar', platform: 'lg_web_tv' },
    extensions: { persistedQuery: { version: 1, sha256Hash: 'abc' } }
  };
  const body = JSON.stringify(live);
  assert.equal(sk.rewriteTokenRequest(body), null);
  assert.ok(
    logs.includes('token canal (pulsar, sin cambiar)'),
    logs.join('\n')
  );

  const vod = {
    operationName: 'PlaybackAccessToken',
    variables: {
      isLive: false,
      login: '',
      isVod: true,
      vodID: '123',
      playerType: 'site'
    }
  };
  assert.equal(sk.rewriteTokenRequest(JSON.stringify(vod)), null);
  assert.equal(
    sk.rewriteTokenRequest('{"operationName":"X","variables":{}}'),
    null
  );
  assert.equal(sk.rewriteTokenRequest('not json playerType'), null);
  assert.equal(sk.rewriteTokenRequest(undefined), null);

  // Twitch stitches an ad into a stream asked as "pulsar": the next ones
  // are asked as popout.
  const token = encodeURIComponent(JSON.stringify({ player_type: 'pulsar' }));
  sk.onMasterPlaylist(
    `https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=${token}`,
    `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/TOKEN1080.m3u8
`
  );
  await sk.processMediaPlaylist(
    'https://video-weaver.x.hls.ttvnw.net/v1/playlist/TOKEN1080.m3u8',
    `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",DURATION=30.235,X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL",X-TV-TWITCH-AD-POD-FILLED-DURATION="180"
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`
  );
  const start = events.find((e) => e.type === 'adStart');
  assert.equal(start.rollType, 'MIDROLL');
  assert.equal(start.seconds, 180);
  const out = JSON.parse(sk.rewriteTokenRequest(body));
  assert.equal(out.variables.playerType, 'popout');
  assert.equal(out.variables.platform, 'lg_web_tv');
  assert.equal(out.extensions.persistedQuery.sha256Hash, 'abc');
  const batch = [{ operationName: 'Other', variables: { foo: 1 } }, live];
  const outBatch = JSON.parse(sk.rewriteTokenRequest(JSON.stringify(batch)));
  assert.equal(outBatch[1].variables.playerType, 'popout');
  assert.deepEqual(outBatch[0], batch[0]);

  const off = createAdSkipper({
    fetch: rejectingFetch,
    isTokenRewriteEnabled: () => false
  });
  assert.equal(off.rewriteTokenRequest(body), null);
});

test('the notice of an ad the official player would show is not an ad', async () => {
  // What a popout session lists every few minutes: no ad segment at all.
  const list = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:5
#EXT-X-PROGRAM-DATE-TIME:2026-12-23T17:52:41.100Z
#EXTINF:2.000,live
https://e/a.ts
#EXT-X-DATERANGE:ID="maf-ad-1798048363-30000000000",CLASS="twitch-maf-ad",START-DATE="2026-12-23T17:52:43.100Z",PLANNED-DURATION=30.000,END-ON-NEXT=YES,X-TTV-MAF-AD-PRIMARY-POD="6"
#EXT-X-PROGRAM-DATE-TIME:2026-12-23T17:52:43.100Z
#EXTINF:2.000,live
https://e/b.ts
`;
  const events = [];
  const sk = createAdSkipper({
    fetch: rejectingFetch,
    onEvent: (e) => events.push(e.type)
  });
  assert.equal(sk.hasAds(list), false);
  const out = await sk.processMediaPlaylist(
    'https://x.playlist.ttvnw.net/v1/playlist/A.m3u8',
    list
  );
  assert.ok(out.includes('a.ts') && out.includes('b.ts'), out);
  assert.ok(!out.includes('maf-ad'), out);
  assert.ok(!events.includes('adStart'), events.join());
});

test('upgrades a low-resolution backup when a better one is ad-free', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);

  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,FRAME-RATE=30.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN360.m3u8
`;
  const autoplayMaster = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,FRAME-RATE=30.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/AUTO360.m3u8
`;
  const fullMaster = (pt) => `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/${pt}1080.m3u8
`;
  const ad = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/s1.ts
#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`;
  const clean = (tag) => `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/${tag}.ts
`;

  let popoutClean = false;
  const logs = [];
  const sk = createAdSkipper({
    onEvent: (e) => e.type === 'log' && logs.push(e.text),
    fetch: (url, init) => {
      if (url.includes('gql.twitch.tv')) {
        const pt = JSON.parse(init.body).variables.playerType;
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: { value: pt, signature: `s_${pt}` }
              }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        const pt = new URL(url).searchParams.get('token');
        return Promise.resolve(
          response(pt === 'autoplay' ? autoplayMaster : fullMaster(pt))
        );
      }
      if (url.includes('AUTO360'))
        return Promise.resolve(response(clean('auto360')));
      if (url.includes('popout1080')) {
        return Promise.resolve(
          response(popoutClean ? clean('popout1080') : ad)
        );
      }
      return Promise.resolve(response(ad));
    }
  });
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master
  );
  const m1080 =
    'https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1080.m3u8';

  let out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('auto360'), out);
  assert.ok(
    logs.some((l) => l.includes('autoplay OK') && l.includes('peor que')),
    logs.join('\n')
  );

  out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('auto360'), 'no upgrade before the retry interval');

  popoutClean = true;
  now += 25000;
  out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('auto360'), 'the search does not hold the player');
  await settle();
  out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('auto360'), 'the better one is watched first');
  now += 11000;
  out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('popout1080'), `${out}\n${logs.join('\n')}`);
  assert.ok(logs.some((l) => /popout\S* MEJORA/.test(l)));

  out = await sk.processMediaPlaylist(m1080, ad);
  assert.ok(out.includes('popout1080'), 'keeps the better backup');

  await sk.processMediaPlaylist(
    'https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN360.m3u8',
    clean('main360')
  );
  assert.ok(
    logs.some((l) => l.includes('cambia de calidad: 1920x1080 -> 640x360')),
    logs.join('\n')
  );
});

test('locks the master playlist to the best quality when enabled', async () => {
  const master = `#EXTM3U
#EXT-X-TWITCH-INFO:NODE="x",SERVING-ID="y"
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p60 (source)",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/SRC.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p60",NAME="720p60",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=3400000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/720.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="160p30",NAME="160p",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=230000,RESOLUTION=284x160,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="160p30",FRAME-RATE=30.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/160.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="audio_only",NAME="audio_only",AUTOSELECT=NO,DEFAULT=NO
#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2",VIDEO="audio_only"
https://video-weaver.x.hls.ttvnw.net/v1/playlist/AUDIO.m3u8
`;
  const logs = [];
  let lock = true;
  const sk = createAdSkipper({
    fetch: rejectingFetch,
    isQualityLockEnabled: () => lock,
    onEvent: (e) => e.type === 'log' && logs.push(e.text)
  });
  const usher = 'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a';

  const out = sk.processMasterPlaylist(usher, master);
  assert.ok(out.includes('SRC.m3u8'));
  for (const gone of [
    '720.m3u8',
    '160.m3u8',
    'AUDIO.m3u8',
    'GROUP-ID="720p60"',
    'GROUP-ID="audio_only"'
  ]) {
    assert.ok(!out.includes(gone), `should drop ${gone}\n${out}`);
  }
  assert.ok(
    out.includes('GROUP-ID="chunked"') && out.includes('#EXT-X-TWITCH-INFO')
  );
  assert.equal((out.match(/#EXT-X-STREAM-INF/g) || []).length, 1);
  assert.ok(logs.some((l) => l.includes('calidad fijada en 1920x1080 60fps')));

  // A quality limit keeps the best variant at or below it.
  const capped = sk.lockBestVariant(master, 720);
  assert.ok(capped.text.includes('720.m3u8'), capped.text);
  assert.ok(
    !capped.text.includes('SRC.m3u8') && !capped.text.includes('160.m3u8')
  );
  assert.equal(sk.lockBestVariant(master, 100).best.height, 160);

  lock = false;
  assert.equal(sk.processMasterPlaylist(usher, master), master);

  const media720 = await sk.processMediaPlaylist(
    'https://video-weaver.x.hls.ttvnw.net/v1/playlist/720.m3u8',
    '#EXTM3U\n#EXTINF:2.000,live\nhttps://e/a.ts\n'
  );
  assert.ok(media720.includes('a.ts'));
  assert.ok(
    logs.some((l) => l.includes('media canal 1280x720')),
    'variants are still recorded'
  );
});

const T0 = Date.parse('2026-12-04T11:00:00.000Z');

function mediaPlaylist(host, seq, count, startIdx, ads) {
  let s = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:${seq}\n#EXT-X-TWITCH-ELAPSED-SECS:1\n`;
  for (let i = 0; i < count; i++) {
    const idx = startIdx + i;
    s += `#EXT-X-PROGRAM-DATE-TIME:${new Date(T0 + idx * 2000).toISOString()}\n`;
    s += `#EXTINF:2.000,${ads && i >= count - 2 ? 'Amazon' : 'live'}\n`;
    s += `https://${host}/seg${idx}.ts\n`;
  }
  return s;
}

function segmentsOf(text) {
  const seq = Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text)[1]);
  const discMatch = /#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/.exec(text);
  let cc = discMatch ? Number(discMatch[1]) : 0;
  const segs = [];
  for (const line of text.split('\n')) {
    if (line === '#EXT-X-DISCONTINUITY') cc++;
    else if (line.startsWith('https://')) {
      segs.push({ seq: seq + segs.length, uri: line, cc });
    }
  }
  return segs;
}

test('stitches source switches into one continuous playlist', async () => {
  let backupIdx = 10;
  const logs = [];
  const sk = createAdSkipper({
    fetch: (url) => {
      const u = String(url);
      if (u.includes('gql')) {
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: { value: '{}', signature: 's' }
              }
            })
          )
        );
      }
      if (u.includes('usher')) {
        return Promise.resolve(
          response(
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080,FRAME-RATE=60.000\nhttps://bk.ttvnw.net/v1/playlist/B.m3u8\n'
          )
        );
      }
      return Promise.resolve(
        response(mediaPlaylist('bk', 500 + backupIdx, 6, backupIdx, false))
      );
    },
    onEvent: (e) => e.type === 'log' && logs.push(e.text)
  });
  sk.processMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a',
    `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/SRC.m3u8
`
  );
  const url = 'https://video-weaver.x.hls.ttvnw.net/v1/playlist/SRC.m3u8';

  const served = new Map();
  const check = (text) => {
    for (const s of segmentsOf(text)) {
      if (served.has(s.seq)) {
        assert.equal(served.get(s.seq).uri, s.uri, `seq ${s.seq} reused`);
      }
      served.set(s.seq, s);
    }
    return text;
  };

  const first = mediaPlaylist('orig', 100, 6, 0, false);
  assert.equal(await sk.processMediaPlaylist(url, first), first);
  check(first);

  backupIdx = 2;
  const switched = check(
    await sk.processMediaPlaylist(url, mediaPlaylist('orig', 102, 6, 2, true))
  );
  let segs = segmentsOf(switched);
  assert.ok(
    segs.every((s) => s.seq >= 100 && s.seq < 120),
    switched
  );
  const fromBackup = segs.filter((s) => s.uri.includes('bk'));
  assert.ok(fromBackup.length > 0 && fromBackup[0].uri.endsWith('seg6.ts'));
  assert.ok(switched.includes('#EXT-X-DISCONTINUITY'));

  backupIdx = 4;
  segs = segmentsOf(
    check(
      await sk.processMediaPlaylist(url, mediaPlaylist('orig', 104, 6, 4, true))
    )
  );
  assert.ok(segs[segs.length - 1].uri.endsWith('bk/seg9.ts'));

  const back = check(
    await sk.processMediaPlaylist(url, mediaPlaylist('orig', 106, 6, 6, false))
  );
  segs = segmentsOf(back);
  assert.equal(segs[segs.length - 1].uri, 'https://orig/seg11.ts');
  assert.ok(!segs.some((s) => s.uri.endsWith('orig/seg9.ts')), 'no replay');
  for (let i = 1; i < segs.length; i++) {
    assert.equal(segs[i].seq, segs[i - 1].seq + 1);
    assert.ok(segs[i].cc >= segs[i - 1].cc);
  }

  segs = segmentsOf(
    check(
      await sk.processMediaPlaylist(
        url,
        mediaPlaylist('orig', 107, 6, 7, false)
      )
    )
  );
  assert.equal(segs[segs.length - 1].uri, 'https://orig/seg12.ts');
  assert.ok(logs.some((l) => l.includes('empalme')));
});

test('asks for the master playlist without the client size cap when allowed', () => {
  let quality = { lock: true, max: 0 };
  const sk = createAdSkipper({
    fetch: rejectingFetch,
    isQualityLockEnabled: () => quality.lock,
    getMaxHeight: () => quality.max
  });
  const url =
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?player_type=pulsar&max_width=1920&supported_codecs=av1%2Ch265%2Ch264';
  assert.equal(
    sk.rewriteMasterUrl(url),
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?player_type=pulsar&supported_codecs=av1%2Ch265%2Ch264'
  );
  assert.equal(
    sk.rewriteMasterUrl(
      'https://usher.ttvnw.net/api/channel/hls/c.m3u8?max_width=1920'
    ),
    'https://usher.ttvnw.net/api/channel/hls/c.m3u8'
  );
  quality = { lock: true, max: 1440 };
  assert.ok(sk.rewriteMasterUrl(url), '2K keeps the cap off');
  quality = { lock: true, max: 1080 };
  assert.equal(sk.rewriteMasterUrl(url), null, '1080p or less: unchanged');
  quality = { lock: false, max: 0 };
  assert.equal(sk.rewriteMasterUrl(url), null, 'automatic: unchanged');
  assert.equal(sk.rewriteMasterUrl('https://example.com/x.m3u8'), null);
});

test('logs the resolution limit Twitch puts in the playback token', () => {
  const logs = [];
  const sk = createAdSkipper({
    fetch: rejectingFetch,
    onEvent: (e) => e.type === 'log' && logs.push(e.text)
  });
  const token = JSON.stringify({
    player_type: 'embed',
    maximum_resolution: 'FULL_HD',
    maximum_resolution_reasons: { QUAD_HD: ['AUTHZ_NOT_LOGGED_IN'] }
  });
  sk.onMasterPlaylist(
    `https://usher.ttvnw.net/api/channel/hls/canal.m3u8?token=${encodeURIComponent(token)}`,
    '#EXTM3U\n'
  );
  assert.ok(
    logs.some((l) =>
      l.includes(
        'player_type=embed, máx=FULL_HD (QUAD_HD: AUTHZ_NOT_LOGGED_IN)'
      )
    ),
    logs.join('\n')
  );
});

function codecScenario() {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=2560x1440,CODECS="hvc1.1.6.L150.90,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1440.m3u8
`;
  const backupMaster = (pt) =>
    pt === 'popout'
      ? `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/popoutAVC.m3u8
`
      : `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=2560x1440,CODECS="hvc1.1.6.L150.90,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/${pt}HEVC.m3u8
`;
  const ad = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/s1.ts
#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`;
  const clean = (tag) => `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/${tag}.ts
`;
  const state = { pbpAds: false, logs: [] };
  const sk = createAdSkipper({
    onEvent: (e) => e.type === 'log' && state.logs.push(e.text),
    fetch: (url, init) => {
      if (url.includes('gql.twitch.tv')) {
        const pt = JSON.parse(init.body).variables.playerType;
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: { value: pt, signature: `s_${pt}` }
              }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        return Promise.resolve(
          response(backupMaster(new URL(url).searchParams.get('token')))
        );
      }
      if (url.includes('popoutAVC'))
        return Promise.resolve(response(clean('avc')));
      if (url.includes('picture-by-pictureHEVC')) {
        return Promise.resolve(response(state.pbpAds ? ad : clean('pbphevc')));
      }
      if (url.includes('HEVC')) return Promise.resolve(response(clean('hevc')));
      return Promise.resolve(response(ad));
    }
  });
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master
  );
  return { sk, ad, state };
}

const MAIN1440 =
  'https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1440.m3u8';

test('a backup in another codec is never spliced into the stream', async () => {
  const { sk, ad, state } = codecScenario();
  const out = await sk.processMediaPlaylist(MAIN1440, ad);
  assert.ok(!out.includes('avc.ts'), 'no H.264 segments in the HEVC stream');
  assert.ok(out.includes('pbphevc'), out);
  assert.ok(
    state.logs.some((l) =>
      l.includes('popout falla: sin calidad con el mismo códec')
    ),
    state.logs.join('\n')
  );
});

test('a backup that stopped serving is not taken again in the same break', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const { sk, ad, state } = codecScenario();
  const taken = (pt) =>
    state.logs.filter(
      (l) => l.startsWith(`respaldo ${pt} `) && /OK|MEJORA/.test(l)
    ).length;
  await sk.processMediaPlaylist(MAIN1440, ad);
  assert.equal(taken('picture-by-picture'), 1);
  state.pbpAds = true;
  const out = await sk.processMediaPlaylist(MAIN1440, ad);
  assert.ok(out.includes('https://e/hevc.ts'), 'moves to the next HEVC backup');
  assert.ok(
    state.logs.some((l) =>
      l.includes('respaldo picture-by-picture deja de servir')
    )
  );
  state.pbpAds = false;
  now += 60000;
  await sk.processMediaPlaylist(MAIN1440, ad);
  await sk.processMediaPlaylist(MAIN1440, ad);
  assert.equal(
    taken('picture-by-picture'),
    1,
    'it stays out until the break ends'
  );
});

test('up to 1080p the H.264 quality is fixed, 2K only when asked for', () => {
  const sk = createAdSkipper({ fetch: rejectingFetch });
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=2560x1440,CODECS="hvc1.1.6.L150.90,mp4a.40.2",FRAME-RATE=60.000
https://w/HEVC1440.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=7000000,RESOLUTION=1920x1080,CODECS="hvc1.1.6.L123.90,mp4a.40.2",FRAME-RATE=60.000
https://w/HEVC1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=60.000
https://w/AVC1080.m3u8
`;
  const best = sk.lockBestVariant(master, 1080).text;
  assert.ok(best.includes('AVC1080') && !best.includes('HEVC'), best);
  assert.ok(sk.lockBestVariant(master, 1440).text.includes('HEVC1440'));
});

test('backups are asked for at once and playlist polls share the search', async () => {
  const { sk, ad, state } = codecScenario();
  const [a, b] = await Promise.all([
    sk.processMediaPlaylist(MAIN1440, ad),
    sk.processMediaPlaylist(MAIN1440, ad)
  ]);
  assert.ok(a.includes('pbphevc') && b.includes('pbphevc'));
  const taken = state.logs.filter((l) => /^respaldo \S+ OK/.test(l));
  assert.equal(taken.length, 1, state.logs.join('\n'));
});

function probationScenario() {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1080.m3u8
`;
  const variant = (name, res) => `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=${res},CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=30.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/${name}.m3u8
`;
  const ad = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,live
https://e/s1.ts
#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`;
  const clean = (tag) =>
    `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:2.000,live\nhttps://e/${tag}.ts\n`;
  const state = { popoutAds: false, logs: [] };
  const sk = createAdSkipper({
    onEvent: (e) => e.type === 'log' && state.logs.push(e.text),
    fetch: (url, init) => {
      if (url.includes('gql.twitch.tv')) {
        const pt = JSON.parse(init.body).variables.playerType;
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: { value: pt, signature: `s_${pt}` }
              }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        const pt = new URL(url).searchParams.get('token');
        return Promise.resolve(
          response(
            pt === 'autoplay'
              ? variant('AUTO360', '640x360')
              : variant(`${pt}1080`, '1920x1080')
          )
        );
      }
      if (url.includes('AUTO360'))
        return Promise.resolve(response(clean('auto360')));
      if (url.includes('popout1080')) {
        return Promise.resolve(
          response(state.popoutAds ? ad : clean('popout1080'))
        );
      }
      return Promise.resolve(response(ad));
    }
  });
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master
  );
  return { sk, ad, state, master };
}

const MAIN1080 =
  'https://video-weaver.x.hls.ttvnw.net/v1/playlist/MAIN1080.m3u8';

test('a dropped backup returns in a long break only after staying ad-free', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const { sk, ad, state } = probationScenario();
  const poll = async () => {
    const out = await sk.processMediaPlaylist(MAIN1080, ad);
    await settle();
    return out;
  };

  assert.ok((await poll()).includes('popout1080'));
  state.popoutAds = true;
  assert.ok((await poll()).includes('auto360'), 'falls to the low backup');

  // Popout is clean again: watched first, not taken at once.
  state.popoutAds = false;
  now += 25000;
  assert.ok((await poll()).includes('auto360'));
  now += 5000;
  assert.ok((await poll()).includes('auto360'), 'still on probation');
  now += 12000;
  assert.ok((await poll()).includes('popout1080'), state.logs.join('\n'));
  assert.ok(state.logs.some((l) => /popout\S* MEJORA/.test(l)));
});

test('a candidate that shows ads during probation is not taken', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const { sk, ad, state } = probationScenario();
  const poll = async () => {
    const out = await sk.processMediaPlaylist(MAIN1080, ad);
    await settle();
    return out;
  };
  await poll();
  state.popoutAds = true;
  await poll();
  state.popoutAds = false;
  now += 25000;
  await poll();
  state.popoutAds = true;
  now += 5000;
  assert.ok((await poll()).includes('auto360'));
  state.popoutAds = false;
  now += 12000;
  assert.ok((await poll()).includes('auto360'), 'probation starts again');
  assert.ok(!state.logs.some((l) => /MEJORA/.test(l)));
});

/** Backups whose answers depend on whether the token was anonymous. */
function sessionScenario(answer, holdMs = 0) {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=60.000
https://video-weaver.x.hls.ttvnw.net/v1/playlist/NAME.m3u8
`;
  const ad = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:1
#EXTINF:2.000,Amazon|1
https://e/ad.ts
`;
  const logs = [];
  const tokens = [];
  const sk = createAdSkipper({
    holdMs,
    onEvent: (e) => e.type === 'log' && logs.push(e.text),
    fetch: (url, init) => {
      if (url.includes('gql.twitch.tv')) {
        const pt = JSON.parse(init.body).variables.playerType;
        const name = `${init.headers.authorization ? 'own' : 'anon'}-${pt}`;
        tokens.push({ name, headers: init.headers });
        return Promise.resolve(
          response(
            JSON.stringify({
              data: {
                streamPlaybackAccessToken: { value: name, signature: 's' }
              }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        const name = new URL(url).searchParams.get('token');
        return Promise.resolve(response(master.replace('NAME', name)));
      }
      const name = /playlist\/([^.]+)\.m3u8/.exec(url)[1];
      return answer(name, ad, (tag) =>
        response(
          `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:2.000,live\nhttps://e/${tag}.ts\n`
        )
      );
    }
  });
  sk.setGqlHeaders({ Authorization: 'OAuth x', 'X-Device-Id': 'mine' });
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master.replace('NAME', 'MAIN1080')
  );
  return { sk, ad, logs, tokens };
}

test('the anonymous popout goes first, the own one when it fails', async () => {
  let anonAds = false;
  const { sk, ad, logs, tokens } = sessionScenario((name, adText, clean) =>
    Promise.resolve(
      anonAds && name === 'anon-popout' ? response(adText) : clean(name)
    )
  );
  const first = await sk.processMediaPlaylist(MAIN1080, ad);
  assert.ok(first.includes('anon-popout'), first);
  const anon = tokens.find((x) => x.name === 'anon-popout').headers;
  assert.equal(anon.authorization, undefined);
  assert.notEqual(anon['x-device-id'], 'mine');
  assert.match(anon['x-device-id'], /^[a-z0-9]{32}$/);
  anonAds = true;
  assert.ok(
    (await sk.processMediaPlaylist(MAIN1080, ad)).includes('own-popout'),
    logs.join('\n')
  );
});

test('a backup that never answers does not hold the player', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sk, ad } = sessionScenario((name, _ad, clean) =>
    name === 'anon-popout'
      ? new Promise(() => {})
      : Promise.resolve(clean(name))
  );
  const pending = sk.processMediaPlaylist(MAIN1080, ad);
  await settle();
  t.mock.timers.tick(5000);
  assert.ok((await pending).includes('own-popout'));
});

test('a break left half-way is forgotten when the channel opens again', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const { sk, ad, state, master } = probationScenario();
  await sk.processMediaPlaylist(MAIN1080, ad);
  const taken = () => state.logs.filter((l) => /popout\S* OK/.test(l)).length;
  assert.equal(taken(), 1);
  now += 60000;
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master
  );
  await sk.processMediaPlaylist(MAIN1080, ad);
  assert.equal(taken(), 2, 'a new break starts');
  assert.ok(
    state.logs.some((l) => /popout-anónimo OK .*en reserva/.test(l)),
    'with the session kept from the one before'
  );
});

test('with every backup showing ads the player keeps its playlist and they are read again', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  let allAds = false;
  const { sk, ad, logs, tokens } = sessionScenario((name, adText, clean) =>
    Promise.resolve(allAds ? response(adText) : clean(name))
  );
  const poll = () => sk.processMediaPlaylist(MAIN1080, ad);
  const first = await poll();
  assert.ok(first.includes('anon-popout'));
  allAds = true;
  assert.ok(
    (await poll()).includes('https://e/anon-popout.ts'),
    'the playlist it had, never an empty one'
  );
  assert.ok(logs.some((l) => l.includes('popout-anónimo deja de servir')));
  const asked = tokens.length;
  now += 2000;
  await poll();
  assert.equal(tokens.length - asked, 0, 'the sessions already open are read');
  now += 31000;
  await poll();
  assert.ok(tokens.length > asked, 'new ones are asked for now and then');
  allAds = false;
  now += 2000;
  const out = await poll();
  assert.match(out, /anon-popout/);
});

test('goes back to the stream as soon as the ad is over', async () => {
  // Twitch keeps the finished ad listed in front of the live segments.
  const list = (live) =>
    '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:10\n#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"\n' +
    '#EXTINF:2.000,Amazon|1\nhttps://e/ad.ts\n#EXT-X-DISCONTINUITY\n' +
    Array.from(
      { length: live },
      (_, i) => `#EXTINF:2.000,live\nhttps://e/main${i}.ts\n`
    ).join('');
  const { sk } = sessionScenario((name, _ad, clean) =>
    Promise.resolve(clean(name))
  );
  const early = await sk.processMediaPlaylist(MAIN1080, list(1));
  assert.ok(early.includes('anon-popout'), 'one segment is not enough');
  const back = await sk.processMediaPlaylist(MAIN1080, list(3));
  assert.ok(back.includes('main2.ts') && !back.includes('ad.ts'), back);
  assert.equal(sk.hasAds(back), false);
});

test('an ad everywhere on opening holds the player until there is a picture', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
  let allAds = true;
  const { sk, ad } = sessionScenario(
    (name, adText, clean) =>
      Promise.resolve(
        allAds || name === 'MAIN1080' ? response(adText) : clean(name)
      ),
    40000
  );
  let out = null;
  sk.processMediaPlaylist(MAIN1080, ad).then((text) => {
    out = text;
  });
  for (let i = 0; i < 5; i++) {
    // eslint-disable-next-line no-await-in-loop
    await settle();
    t.mock.timers.tick(2000);
  }
  assert.equal(out, null, 'no empty playlist meanwhile');
  allAds = false;
  await settle();
  t.mock.timers.tick(2000);
  await settle();
  assert.match(String(out), /anon-popout/);
});

const LIVE = (seq, tags) =>
  `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${seq}\n${tags.join('\n')}\n`;

test('a reserve opened before the break is used first, at no new session', async (t) => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const { sk, ad, logs, tokens } = sessionScenario((name, adText, clean) =>
    Promise.resolve(clean(name))
  );
  const main = LIVE(1, ['#EXTINF:2.000,live', 'https://e/main.ts']);
  await sk.processMediaPlaylist(MAIN1080, main);
  await settle();
  assert.equal(tokens.length, 0, 'not for a channel only passed through');
  now += 11000;
  await sk.processMediaPlaylist(MAIN1080, main);
  await settle();
  assert.deepEqual(
    tokens.map((x) => x.name),
    ['anon-popout']
  );
  now += 60000;
  const out = await sk.processMediaPlaylist(MAIN1080, ad);
  assert.ok(out.includes('anon-popout'), out);
  assert.equal(tokens.length, 1, 'the break costs no new session');
  assert.ok(
    logs.some((l) => /popout-anónimo OK .*en reserva/.test(l)),
    logs.join('\n')
  );
});

test('the best backup is asked for alone, the others only if it is no good', async () => {
  let anonAds = false;
  const scenario = () =>
    sessionScenario((name, adText, clean) =>
      Promise.resolve(
        anonAds && name === 'anon-popout' ? response(adText) : clean(name)
      )
    );
  const good = scenario();
  assert.ok(
    (await good.sk.processMediaPlaylist(MAIN1080, good.ad)).includes(
      'anon-popout'
    )
  );
  assert.deepEqual(
    good.tokens.map((x) => x.name),
    ['anon-popout']
  );

  anonAds = true;
  const bad = scenario();
  assert.ok(
    (await bad.sk.processMediaPlaylist(MAIN1080, bad.ad)).includes('own-popout')
  );
  assert.deepEqual(
    bad.tokens.map((x) => x.name),
    ['anon-popout', 'own-popout'],
    'the 360p ones are not even asked for'
  );
});

test('one failed read of the backup in use does not drop it', async () => {
  let failing = 0;
  const { sk, ad, logs } = sessionScenario((name, adText, clean) =>
    Promise.resolve(
      name === 'anon-popout' && failing-- > 0
        ? { ok: false, status: 502, text: () => Promise.resolve('') }
        : clean(name)
    )
  );
  const poll = () => sk.processMediaPlaylist(MAIN1080, ad);
  const first = await poll();
  assert.ok(first.includes('anon-popout'));
  failing = 1;
  assert.equal(await poll(), first, 'its last playlist once more');
  assert.ok(!logs.some((l) => l.includes('deja de servir')));
  assert.ok((await poll()).includes('anon-popout'));
  failing = 2;
  await poll();
  assert.ok((await poll()).includes('own-popout'), 'two in a row do');
  assert.ok(
    logs.some((l) => l.includes('popout-anónimo deja de servir: HTTP 502')),
    logs.join('\n')
  );
});

test('the retries of the player share one wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
  let allAds = true;
  let reads = 0;
  const { sk, ad } = sessionScenario((name, adText, clean) => {
    if (name === 'MAIN1080') reads++;
    return Promise.resolve(
      allAds || name === 'MAIN1080' ? response(adText) : clean(name)
    );
  }, 40000);
  const outs = [];
  const ask = () =>
    sk.processMediaPlaylist(MAIN1080, ad).then((text) => outs.push(text));
  ask();
  await settle();
  ask();
  for (let i = 0; i < 4; i++) {
    // eslint-disable-next-line no-await-in-loop
    await settle();
    t.mock.timers.tick(2000);
  }
  assert.ok(reads <= 5, `one loop reads the playlist, not two: ${reads}`);
  allAds = false;
  await settle();
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(outs.length, 2);
  assert.match(outs[0], /anon-popout/);
  assert.equal(outs[0], outs[1]);
});

test('the end of the stream reaches the player after a break, a start offset never', async () => {
  const { sk, ad } = sessionScenario((name, adText, clean) =>
    Promise.resolve(clean(name))
  );
  await sk.processMediaPlaylist(MAIN1080, ad);
  const out = await sk.processMediaPlaylist(
    MAIN1080,
    LIVE(9, [
      '#EXT-X-START:TIME-OFFSET=0',
      '#EXTINF:2.000,live',
      'https://e/fin.ts',
      '#EXT-X-ENDLIST'
    ])
  );
  assert.ok(out.includes('fin.ts'), out);
  assert.ok(out.trim().endsWith('#EXT-X-ENDLIST'), out);
  assert.ok(!out.includes('EXT-X-START'), out);

  const stripped = sk.stripAds(
    LIVE(1, [
      '#EXT-X-START:TIME-OFFSET=0',
      '#EXTINF:2.000,Amazon|1',
      'https://e/ad.ts',
      '#EXTINF:2.000,live',
      'https://e/a.ts',
      '#EXT-X-ENDLIST'
    ])
  );
  assert.ok(stripped.trim().endsWith('#EXT-X-ENDLIST'), stripped);
  assert.ok(!stripped.includes('EXT-X-START'), stripped);
});

test('sources are joined by the number Twitch gives each live segment', async () => {
  const at = (s) => new Date(Date.UTC(2026, 11, 23, 18, 0, s)).toISOString();
  const list = (live, from, dates, tag) =>
    LIVE(from, [
      `#EXT-X-TWITCH-LIVE-SEQUENCE:${live}`,
      ...dates.flatMap((s, i) => [
        `#EXT-X-PROGRAM-DATE-TIME:${at(s)}`,
        '#EXTINF:2.000,live',
        `https://e/${tag}${live + i}.ts`
      ])
    ]);
  // The backup dates the same segments 1.6 s later than the stream did.
  const { sk } = sessionScenario((name, adText, clean) =>
    Promise.resolve(
      name === 'anon-popout'
        ? response(list(101, 7, [3.6, 5.6, 7.6, 9.6], 'b'))
        : clean(name)
    )
  );
  await sk.processMediaPlaylist(MAIN1080, list(100, 500, [0, 2, 4], 'm'));
  const out = await sk.processMediaPlaylist(
    MAIN1080,
    LIVE(503, ['#EXTINF:2.000,Amazon|1', 'https://e/ad.ts'])
  );
  assert.ok(out.includes('b103.ts') && out.includes('b104.ts'), out);
  assert.ok(!out.includes('b101.ts') && !out.includes('b102.ts'), out);
  // ...and the numbering carries on from the playlist the player had.
  assert.ok(out.includes('#EXT-X-MEDIA-SEQUENCE:500'), out);
  const lines = out.split('\n');
  assert.equal(lines.indexOf('https://e/b103.ts') > -1, true);
  assert.equal(
    lines.filter((l) => l.startsWith('https://')).join(' '),
    'https://e/m100.ts https://e/m101.ts https://e/m102.ts https://e/b103.ts https://e/b104.ts'
  );
});

test('the stitched playlist keeps the numbers of the one the player had', async () => {
  const { sk, ad } = sessionScenario((name, adText, clean) =>
    Promise.resolve(clean(name))
  );
  const seg = (n) => ['#EXTINF:2.000,live', `https://e/m${n}.ts`];
  await sk.processMediaPlaylist(
    MAIN1080,
    LIVE(500, [...seg(500), ...seg(501)])
  );
  // The player stopped asking for a while: Twitch's numbers jumped ahead.
  await sk.processMediaPlaylist(
    MAIN1080,
    LIVE(520, [...seg(520), ...seg(521)])
  );
  const out = await sk.processMediaPlaylist(MAIN1080, ad);
  assert.ok(out.includes('#EXT-X-MEDIA-SEQUENCE:520'), out);
  assert.ok(!out.includes('m500.ts'), out);
});

test('the 480p stream without ads of the TV client is asked for as that client', async () => {
  const requests = [];
  const master = (name, res) =>
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=${res},CODECS="avc1.64002A,mp4a.40.2",FRAME-RATE=30.000\nhttps://video-weaver.x.hls.ttvnw.net/v1/playlist/${name}.m3u8\n`;
  const ad = LIVE(1, ['#EXTINF:2.000,Amazon|1', 'https://e/ad.ts']);
  const sk = createAdSkipper({
    holdMs: 0,
    fetch: (url, init) => {
      if (url.includes('gql.twitch.tv')) {
        const body = JSON.parse(init.body);
        requests.push({ headers: init.headers, variables: body.variables });
        const token = { value: body.variables.playerType, signature: 's' };
        return Promise.resolve(
          response(
            JSON.stringify({
              data:
                body.variables.playerType === 'quasar'
                  ? { user: { stream: { playbackAccessToken: token } } }
                  : { streamPlaybackAccessToken: token }
            })
          )
        );
      }
      if (url.includes('usher.ttvnw.net')) {
        const type = new URL(url).searchParams.get('token');
        return Promise.resolve(
          response(
            type === 'quasar'
              ? master('Q480', '852x480')
              : master(`${type}1080`, '1920x1080')
          )
        );
      }
      return Promise.resolve(
        response(
          url.includes('Q480')
            ? LIVE(1, ['#EXTINF:2.000,live', 'https://e/q480.ts'])
            : ad
        )
      );
    }
  });
  sk.setGqlHeaders({ 'Client-Id': 'tele', Authorization: 'OAuth x' });
  const own = JSON.stringify({
    operationName: 'Channel_Query',
    variables: { login: 'canal', platform: 'lg_web_tv', playerType: 'pulsar' }
  });
  assert.equal(sk.rewriteTokenRequest(own), null);
  // Its previews ask for that type themselves: never touched.
  assert.equal(sk.rewriteTokenRequest(own.replace('pulsar', 'quasar')), null);
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    master('MAIN1080', '1920x1080')
  );
  const out = await sk.processMediaPlaylist(MAIN1080, ad);
  assert.ok(out.includes('q480.ts'), out);
  const quasar = requests.find((r) => r.variables.playerType === 'quasar');
  assert.equal(quasar.headers['Client-Id'], 'tele');
  assert.equal(quasar.headers.authorization, undefined);
  assert.equal(quasar.variables.platform, 'lg_web_tv');
  assert.ok(
    !requests.some((r) => r.variables.playerType === 'autoplay'),
    'with 480p there is no need to ask for the 360p ones'
  );
});

test('the playlists of a channel left behind are forgotten', async () => {
  const { sk, ad, tokens } = sessionScenario((name, adText, clean) =>
    Promise.resolve(clean(name))
  );
  sk.onMasterPlaylist(
    'https://usher.ttvnw.net/api/channel/hls/canal.m3u8?sig=a&token=b',
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080\nhttps://video-weaver.x.hls.ttvnw.net/v1/playlist/OTRA.m3u8\n`
  );
  // The old one is now a playlist like any unknown one: only stripped.
  const out = await sk.processMediaPlaylist(MAIN1080, ad);
  assert.ok(!out.includes('ad.ts'), out);
  assert.equal(tokens.length, 0);
});

test('a backup running behind does not show again what was already seen', async () => {
  const at = (s) => new Date(Date.UTC(2026, 11, 23, 18, 0, s)).toISOString();
  const list = (live, tag) =>
    LIVE(live, [
      `#EXT-X-TWITCH-LIVE-SEQUENCE:${live}`,
      ...[0, 1, 2].flatMap((i) => [
        `#EXT-X-PROGRAM-DATE-TIME:${at((live + i) * 2 - 2000)}`,
        '#EXTINF:2.000,live',
        `https://e/${tag}${live + i}.ts`
      ])
    ]);
  // Its playlist comes two segments late, then one, then catches up.
  const reads = [999, 1000, 1001];
  const { sk, ad } = sessionScenario((name, adText, clean) =>
    Promise.resolve(
      name === 'anon-popout'
        ? response(list(reads.length > 1 ? reads.shift() : reads[0], 'b'))
        : clean(name)
    )
  );
  await sk.processMediaPlaylist(MAIN1080, list(1000, 'm'));
  const uris = (text) =>
    text
      .split('\n')
      .filter((l) => l.startsWith('https://'))
      .map((l) => l.slice(10))
      .join(' ');
  assert.equal(
    uris(await sk.processMediaPlaylist(MAIN1080, ad)),
    'm1000.ts m1001.ts m1002.ts'
  );
  assert.equal(
    uris(await sk.processMediaPlaylist(MAIN1080, ad)),
    'm1000.ts m1001.ts m1002.ts'
  );
  assert.equal(
    uris(await sk.processMediaPlaylist(MAIN1080, ad)),
    'm1000.ts m1001.ts m1002.ts b1003.ts'
  );
});

test("Twitch's number of the first live segment survives cutting a pre-roll out", () => {
  const sk = createAdSkipper({ fetch: rejectingFetch });
  const seg = (title, name) => [
    `#EXTINF:2.000,${title}`,
    `https://e/${name}.ts`
  ];
  const front = sk.stripAds(
    LIVE(0, [
      '#EXT-X-TWITCH-LIVE-SEQUENCE:6028',
      ...seg('Amazon|1', 'ad1'),
      ...seg('Amazon|2', 'ad2'),
      ...seg('live', 'a'),
      ...seg('live', 'b')
    ])
  );
  assert.ok(front.includes('#EXT-X-TWITCH-LIVE-SEQUENCE:6028'), front);
  assert.ok(front.includes('#EXT-X-MEDIA-SEQUENCE:2'), front);
  // With live segments cut out too it no longer says which one comes first.
  const middle = sk.stripAds(
    LIVE(40, [
      '#EXT-X-DISCONTINUITY-SEQUENCE:3',
      '#EXT-X-TWITCH-LIVE-SEQUENCE:6028',
      ...seg('live', 'old'),
      ...seg('Amazon|1', 'ad1'),
      ...seg('live', 'a')
    ])
  );
  assert.ok(!middle.includes('LIVE-SEQUENCE'), middle);
  assert.ok(middle.includes('#EXT-X-DISCONTINUITY-SEQUENCE:3'), middle);
});
