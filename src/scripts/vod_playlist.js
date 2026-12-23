// Sub-only VODs on the main thread (TV "Pulsar" player): instead of usher's
// restricted answer, build a master playlist pointing straight at the VOD's
// CDN folders. Based on https://github.com/besuper/TwitchNoSub

const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const VOD_USHER_PATTERN = /^https:\/\/usher\.ttvnw\.net\/vod\/(\d+)\.m3u8/;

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

// The channel-login-prefixed CDN path only applies to VODs from Twitch's old
// (pre-2023) storage scheme, not to how old the VOD is today.
const OLD_STORAGE_DATE = new Date('2023-02-10');

/** Returns the numeric VOD id of a usher VOD playlist URL, or null. */
export function vodIdFromUsherUrl(url) {
  const match = VOD_USHER_PATTERN.exec(url);
  return match ? match[1] : null;
}

function createServingID() {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  let id = '';
  for (let i = 0; i < 32; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

async function fetchVodData(fetchFn, vodId) {
  const resp = await fetchFn('https://gql.twitch.tv/gql', {
    method: 'POST',
    body: JSON.stringify({
      query: `query { video(id: "${vodId}") { broadcastType, createdAt, seekPreviewsURL, owner { login } }}`
    }),
    headers: {
      'Client-Id': WEB_CLIENT_ID,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    }
  });
  return resp.json();
}

async function detectCodec(fetchFn, url) {
  const response = await fetchFn(url, { cache: 'force-cache' });
  if (!response.ok) return null;

  const data = await response.text();
  if (data.includes('.ts')) {
    return 'avc1.4D001E';
  }
  if (data.includes('.mp4')) {
    const init = await fetchFn(url.replace('index-dvr.m3u8', 'init-0.mp4'), {
      cache: 'force-cache'
    });
    if (init.ok) {
      const content = await init.text();
      return content.includes('hev1') ? 'hev1.1.6.L93.B0' : 'avc1.4D001E';
    }
    return 'hev1.1.6.L93.B0';
  }
  return null;
}

function qualityPlaylistUrl(domain, vodSpecialID, quality, vodId, vod, days) {
  const broadcastType = vod.broadcastType.toLowerCase();
  if (broadcastType === 'highlight') {
    return `https://${domain}/${vodSpecialID}/${quality}/highlight-${vodId}.m3u8`;
  }
  if (broadcastType === 'upload' && days > 7) {
    return `https://${domain}/${vod.owner.login}/${vodId}/${vodSpecialID}/${quality}/index-dvr.m3u8`;
  }
  return `https://${domain}/${vodSpecialID}/${quality}/index-dvr.m3u8`;
}

/**
 * Resolves to the fake master playlist text, or null when it can't be built
 * (deleted/private VOD, storyboards disabled, no reachable quality...).
 * @param {string} vodId Numeric VOD id (see vodIdFromUsherUrl).
 * @param {typeof fetch} fetchFn
 */
export async function buildFakeVodPlaylist(vodId, fetchFn) {
  if (!/^\d+$/.test(String(vodId))) return null;

  const json = await fetchVodData(fetchFn, vodId);
  const vod = json && json.data && json.data.video;
  if (!vod || !vod.seekPreviewsURL || !vod.broadcastType) {
    return null;
  }

  const previews = new URL(vod.seekPreviewsURL);
  const domain = previews.host;
  const paths = previews.pathname.split('/');
  const vodSpecialID =
    paths[paths.findIndex((element) => element.includes('storyboards')) - 1];
  const daysBeforeOldStorage =
    (OLD_STORAGE_DATE.getTime() - new Date(vod.createdAt).getTime()) /
    (1000 * 3600 * 24);

  let playlist = `#EXTM3U
#EXT-X-TWITCH-INFO:ORIGIN="s3",B="false",REGION="EU",USER-IP="127.0.0.1",SERVING-ID="${createServingID()}",CLUSTER="cloudfront_vod",USER-COUNTRY="BE",MANIFEST-CLUSTER="cloudfront_vod"`;

  const found = await Promise.all(
    QUALITIES.map(([quality, info]) => {
      const url = qualityPlaylistUrl(
        domain,
        vodSpecialID,
        quality,
        vodId,
        vod,
        daysBeforeOldStorage
      );
      return detectCodec(fetchFn, url)
        .catch(() => null)
        .then((codec) => ({ quality, info, url, codec }));
    })
  );
  for (const { quality, info, url, codec } of found) {
    if (!codec) continue;
    const name = quality === 'chunked' ? `${info.res.split('x')[1]}p` : quality;
    const selected = quality === 'chunked' ? 'YES' : 'NO';
    playlist += `
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${name}",NAME="${name}",AUTOSELECT=${selected},DEFAULT=${selected}
#EXT-X-STREAM-INF:BANDWIDTH=${info.bandwidth},CODECS="${codec},mp4a.40.2",RESOLUTION=${info.res},VIDEO="${name}",FRAME-RATE=${info.fps}
${url}`;
  }

  return playlist.includes('#EXT-X-STREAM-INF') ? playlist : null;
}
