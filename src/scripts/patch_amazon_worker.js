// Runs inside Twitch's player Worker, in front of the player's own code (see
// worker_hook.js). Plain script text, like ad_skip_core.js: no imports or
// exports and no syntax newer than ES2019 (it is not transpiled).
// Sub-only VOD part based on https://github.com/besuper/TwitchNoSub

const settings = self.__tafSettings || { lockBestQuality: false, maxHeight: 0 };

const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const VOD_USHER_PATTERN = /^https:\/\/usher\.ttvnw\.net\/vod\/(\d+)\.m3u8/;
const PLAYLIST_HEADERS = { 'Content-Type': 'application/vnd.apple.mpegurl' };

/** Highest quality first: the first entry is the one the player starts with. */
const QUALITIES = [
  ['chunked', { res: '1920x1080', bandwidth: 5145876, fps: 30 }],
  ['1080p60', { res: '1920x1080', bandwidth: 8438581, fps: 60 }],
  ['1080p30', { res: '1920x1080', bandwidth: 5145876, fps: 30 }],
  ['720p60', { res: '1280x720', bandwidth: 3430584, fps: 60 }],
  ['480p30', { res: '854x480', bandwidth: 1469111, fps: 30 }],
  ['360p30', { res: '640x360', bandwidth: 742051, fps: 30 }],
  ['160p30', { res: '284x160', bandwidth: 290738, fps: 30 }]
];

const oldFetch = self.fetch;

const tafAdSkipper = self.__tafCreateAdSkipper({
  fetch: (url, init) => oldFetch(url, init),
  isQualityLockEnabled: () => settings.lockBestQuality === true,
  getMaxHeight: () => Number(settings.maxHeight) || 0,
  source: 'worker',
  onEvent: (event) => {
    try {
      self.postMessage({ tafType: 'tafAdEvent', event });
    } catch {
      /* ignore */
    }
  }
});

self.addEventListener('message', (e) => {
  const data = e.data;
  if (data && data.tafType === 'tafGqlHeaders') {
    tafAdSkipper.setGqlHeaders(data.headers);
    e.stopImmediatePropagation();
  } else if (data && data.tafType === 'tafSettings') {
    settings.lockBestQuality = data.lockBestQuality === true;
    settings.maxHeight = Number(data.maxHeight) || 0;
    e.stopImmediatePropagation();
  }
});

async function fetchVodData(vodId) {
  const resp = await oldFetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    body: JSON.stringify({
      query:
        'query { video(id: "' +
        vodId +
        '") { broadcastType, createdAt, seekPreviewsURL, owner { login }, playbackAccessToken(params: {platform: "web", playerType: "site"}) { authorization { isForbidden } } }}'
    }),
    headers: {
      'Client-Id': WEB_CLIENT_ID,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    }
  });
  return resp.json();
}

async function detectCodec(url) {
  const response = await oldFetch(url);
  if (!response.ok) return null;

  const data = await response.text();
  if (data.includes('.ts')) {
    return 'avc1.4D001E';
  }
  if (data.includes('.mp4')) {
    const init = await oldFetch(url.replace('index-dvr.m3u8', 'init-0.mp4'));
    if (init.ok) {
      const content = await init.text();
      return content.includes('hev1') ? 'hev1.1.6.L93.B0' : 'avc1.4D001E';
    }
    return 'hev1.1.6.L93.B0';
  }
  return null;
}

// Only archived broadcasts are unlocked here; anything that can't be built
// leaves usher's own (restricted) answer untouched.
async function buildFakeVodResponse(vodId, response) {
  const json = await fetchVodData(vodId);
  const vod = json && json.data && json.data.video;
  if (!vod || !vod.broadcastType || !vod.seekPreviewsURL) return response;
  if (vod.broadcastType.toLowerCase() !== 'archive') return response;

  const previews = new URL(vod.seekPreviewsURL);
  const domain = previews.host;
  const paths = previews.pathname.split('/');
  const vodSpecialID =
    paths[paths.findIndex((element) => element.includes('storyboards')) - 1];

  let playlist = `#EXTM3U
#EXT-X-TWITCH-INFO:ORIGIN="s3",B="false",REGION="EU",USER-IP="127.0.0.1",SERVING-ID="${createServingID()}",CLUSTER="cloudfront_vod",USER-COUNTRY="BE",MANIFEST-CLUSTER="cloudfront_vod"`;

  const found = await Promise.all(
    QUALITIES.map(([quality, info]) => {
      const url = `https://${domain}/${vodSpecialID}/${quality}/index-dvr.m3u8`;
      return detectCodec(url)
        .catch(() => null)
        .then((codec) => ({ quality, info, url, codec }));
    })
  );
  for (const { quality, info, url, codec } of found) {
    if (!codec) continue;
    const name = quality === 'chunked' ? info.res.split('x')[1] + 'p' : quality;
    const selected = quality === 'chunked' ? 'YES' : 'NO';
    playlist += `
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${name}",NAME="${name}",AUTOSELECT=${selected},DEFAULT=${selected}
#EXT-X-STREAM-INF:BANDWIDTH=${info.bandwidth},CODECS="${codec},mp4a.40.2",RESOLUTION=${info.res},VIDEO="${name}",FRAME-RATE=${info.fps}
${url}`;
  }

  if (playlist.indexOf('#EXT-X-STREAM-INF') === -1) return response;
  return new Response(playlist, { status: 200, headers: PLAYLIST_HEADERS });
}

function createServingID() {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  let id = '';
  for (let i = 0; i < 32; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

async function tafProcessPlaylist(url, response) {
  if (!response || !response.ok) return response;

  if (tafAdSkipper.isLiveMasterUrl(url)) {
    try {
      const body = tafAdSkipper.processMasterPlaylist(
        url,
        await response.clone().text()
      );
      return new Response(body, {
        status: response.status,
        headers: PLAYLIST_HEADERS
      });
    } catch (e) {
      console.warn('[TAF] Failed to read master playlist', e);
    }
    return response;
  }

  if (tafAdSkipper.isLiveMediaUrl(url)) {
    try {
      const original = await response.text();
      const body = await tafAdSkipper.processMediaPlaylist(url, original);
      return new Response(body, { status: 200, headers: PLAYLIST_HEADERS });
    } catch (e) {
      console.warn('[TAF] Failed to process media playlist', e);
      return oldFetch(url);
    }
  }

  return response;
}

self.fetch = async function (input, opt) {
  let url;
  if (input instanceof Request) {
    url = input.url;
  } else if (typeof input === 'string' || input instanceof String) {
    url = input.toString();
  } else {
    return oldFetch(input, opt);
  }

  // Relative URLs are resolved against the page, not the blob: worker URL.
  if (url.startsWith('/')) {
    url = self.origin ? `${self.origin}${url}` : `${location.origin}${url}`;
    input = input instanceof Request ? new Request(url, input) : url;
  }

  if (url.includes('gql.twitch.tv') && opt && typeof opt.body === 'string') {
    const body = tafAdSkipper.rewriteTokenRequest(opt.body);
    if (body) opt = Object.assign({}, opt, { body });
  }

  if (url.includes('ingest.sentry.io')) {
    return new Response(null, { status: 204 });
  }

  const response = await oldFetch(input, opt);

  if (tafAdSkipper.isLiveMasterUrl(url) || tafAdSkipper.isLiveMediaUrl(url)) {
    return tafProcessPlaylist(url, response);
  }

  if (response.status !== 200) {
    const match = VOD_USHER_PATTERN.exec(url);
    if (match) {
      try {
        return await buildFakeVodResponse(match[1], response);
      } catch (e) {
        console.warn('[TAF] Failed to build fake VOD playlist', e);
      }
    }
  }

  return response;
};
