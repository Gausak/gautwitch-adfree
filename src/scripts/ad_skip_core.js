// Shared ad-skipping logic for live streams.
//
// Twitch stitches ads server-side into the HLS media playlists, depending on
// the player type the playback token was asked with. The token of Twitch's own
// TV client is left as it is (it gets no stitched ads). When a media playlist
// does contain ad segments, this fetches a fresh playback token for the same
// channel with another player type (popout, ...), which Twitch serves without
// ads, and hands the player that ad-free media playlist instead. If no backup
// stream is ad-free, the ad segments and markers are stripped so the player
// simply waits on the live stream (no ad, no black screen, no countdown).
//
// This file is loaded twice: bundled on the main thread (hls.js player) and as
// raw text inside the Amazon IVS player Worker, so it must stay a plain,
// self-contained script: no imports/exports, and no syntax newer than ES2019
// (it is not transpiled; ESLint enforces this).
(function (root) {
  const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
  const GQL_URL = 'https://gql.twitch.tv/gql';
  // Twitch decides the ads by the player type of the playback token (and by
  // who asks: measurements from a PC don't match the TV). "embed", what this
  // app used to ask for, got a pre-roll in 11 of 16 channels and every
  // mid-roll (2026-12-23). So the token is left as the client asks for it,
  // and when Twitch stitches an ad into a stream asked that way the next
  // ones are asked as ALT_PLAYER_TYPE, and back again if that one gets ads.
  const ALT_PLAYER_TYPE = 'popout';
  // The ANON_SUFFIX ones ask for the player type without the viewer's session
  // and with a new device id.
  const ANON_SUFFIX = '-anónimo';
  // Best first; the clean one with most height is used. popout sessions got
  // no stitched ad in the measured breaks. embed ones are not used: opened
  // during a mid-roll they get the rest of it 4-8 s later. OWN_NO_ADS_TYPE is
  // 480p, picture-by-picture and autoplay 360p.
  const WARM_TYPE = 'popout' + ANON_SUFFIX;
  // "quasar" is what Twitch's TV client calls Max480pNoAds (its previews):
  // without ads only when asked with that client's own Client-Id and
  // platform (measured 2026-12-23).
  const OWN_NO_ADS_TYPE = 'quasar';
  const BACKUP_PLAYER_TYPES = [
    WARM_TYPE,
    'popout',
    OWN_NO_ADS_TYPE,
    'picture-by-picture',
    'autoplay'
  ];
  // These never reach the quality of the stream.
  const LOW_QUALITY_TYPES = [OWN_NO_ADS_TYPE, 'picture-by-picture', 'autoplay'];
  // Player types of the client's own small players: never changed, and no
  // reserve is kept for them.
  const AUX_PLAYER_TYPES = [OWN_NO_ADS_TYPE, 'picture-by-picture'];
  const OWN_TOKEN_QUERY =
    'query TafBackupToken($login: String!, $platform: String!, $playerType: String!) {' +
    '  user(login: $login) { stream { playbackAccessToken(params: {platform: $platform, playerType: $playerType}) { signature value } } }' +
    '}';
  // Twitch keeps the ad segments listed some 30 s after the ad is over: with
  // this many live segments behind them the stream is back.
  const LIVE_AFTER_AD = 3;
  // The stitched playlist never gets shorter than this, so a switch to a
  // short playlist doesn't take away segments the player is about to load.
  const MIN_STITCHED_SEGMENTS = 8;
  // Marks of an ad stitched into the stream.
  const AD_MARKERS = [
    'stitched-ad',
    'twitch-stitched-ad',
    'X-TV-TWITCH-AD',
    'twitch-ad-quartile',
    'EXT-X-CUE-OUT'
  ];
  // CLASS="twitch-maf-ad" only announces an ad the official player would
  // show by itself (popout sessions get one every 4-5 minutes): the segments
  // are still the live stream. Nothing to skip, just a line to take out.
  const AD_NOTICE_MARKER = 'twitch-maf-ad';
  const FAILED_RETRY_MS = 20000;
  // With every backup showing ads the picture waits: the ones without a
  // session kept open are asked again sooner.
  const NO_BACKUP_RETRY_MS = 15000;
  // Every backup opened in an ad break is kept and read again (that costs no
  // new session); a new one of its kind is only asked for this often. A
  // session asked for in the middle of a break usually starts with an ad of
  // its own, and many new ones from one address all get ads.
  const REOPEN_MS = 30000;
  // The best backup is asked alone; the next ones when it has not answered
  // in this time or is no good, and the 360p ones only with nothing else.
  const TIER_GRACE_MS = 1200;
  // With something to show, a better backup still on its way is only waited
  // for this long.
  const RANK_GRACE_MS = 1500;
  // Opening a channel with an ad everywhere there is nothing to show yet, and
  // the player gives up on an empty playlist: its request is held this long,
  // looking again every HOLD_STEP_MS, until some stream is ad-free.
  const HOLD_MS = 40000;
  const HOLD_STEP_MS = 2000;
  const UPGRADE_RETRY_MS = 5000;
  // No search for a better backup this close to the end Twitch announces.
  const UPGRADE_MIN_LEFT_MS = 20000;
  // A better backup must stay ad-free this long (watched in the background)
  // before the stream moves to it: one just opened often gets its own ad a
  // few seconds later.
  const PROBATION_MS = 10000;
  // A backup that takes longer than this to open counts as failed, so a
  // hung request never leaves the player without a playlist.
  const BACKUP_TIMEOUT_MS = 5000;
  // Reading the playlist of the backup in use.
  const READ_TIMEOUT_MS = 3000;
  // The candidate is read along with the current backup: it may not delay it.
  const CANDIDATE_TIMEOUT_MS = 1500;
  // An ad break whose playlist nobody has read for this long is over (the
  // viewer left the channel in the middle of it).
  const STALE_BREAK_MS = 10000;
  // Twitch announces the seconds of a whole break; it really ends about
  // this much later.
  const BREAK_TAIL_S = 5;
  // The reserve: a backup opened before any ad break and kept alive. Measured
  // here and by others (Purple AdBlock, 2026-12): a session opened before a
  // break stays ad-free through it, one asked for during it gets its own ad.
  // Not for a channel only passed through (WARM_DELAY_MS). It is read every
  // WARM_READ_MS (unread for 20 minutes it gets a new pre-roll, up to 10 it
  // doesn't), or every WARM_SETTLE_MS while it shows the ad it started with.
  const WARM_DELAY_MS = 10000;
  const WARM_READ_MS = 240000;
  const WARM_SETTLE_MS = 10000;
  const WARM_RETRY_MS = 120000;
  const WARM_STALE_MS = 600000;
  const WARM_DIRTY_MAX_MS = 180000;
  // Twitch's numbers of two sessions are compared only when their dates
  // differ no more than this from what the numbers say (they do by 1-2 s).
  const LIVE_SEQ_TOLERANCE_MS = 4000;
  // A source that keeps listing segments of which none counts as new (its
  // dates must be off) is believed by its numbers after this many reads.
  const STUCK_POLLS = 6;
  // Channels whose playlists are remembered.
  const MAX_CHANNELS = 6;
  const FORWARDED_GQL_HEADERS = [
    'authorization',
    'client-integrity',
    'client-version',
    'client-session-id',
    'x-device-id',
    'device-id'
  ];
  const TOKEN_QUERY =
    'query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!, $platform: String!) {' +
    '  streamPlaybackAccessToken(channelName: $login, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) { value signature __typename }' +
    '  videoPlaybackAccessToken(id: $vodID, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) { value signature __typename }' +
    '}';

  function stripQuery(url) {
    const at = url.indexOf('?');
    return at === -1 ? url : url.slice(0, at);
  }

  function isLiveMasterUrl(url) {
    return (
      typeof url === 'string' &&
      url.indexOf('usher.ttvnw.net') !== -1 &&
      /\/channel\/hls\/[^/?]+\.m3u8/.test(url)
    );
  }

  function isLiveMediaUrl(url) {
    return (
      typeof url === 'string' &&
      url.indexOf('.m3u8') !== -1 &&
      url.indexOf('ttvnw.net') !== -1 &&
      url.indexOf('usher.ttvnw.net') === -1
    );
  }

  // The TV client asks for the master playlist with max_width=1920 (its
  // viewport), which leaves out the 2K (1440p) qualities.
  const SIZE_CAP_PARAM = /([?&])max_(?:width|height)=\d+(&|$)/g;

  function withoutSizeCap(url) {
    let out = url;
    let prev;
    do {
      prev = out;
      out = out.replace(SIZE_CAP_PARAM, (m, before, after) =>
        before === '?' ? (after ? '?' : '') : after
      );
    } while (out !== prev);
    return out;
  }

  // Twitch's limit inside the playback token: maximum_resolution and, for
  // each higher level, why it is not allowed (e.g. AUTHZ_NOT_LOGGED_IN).
  function tokenResolutionLimit(token) {
    if (!token) return '';
    let parsed;
    try {
      parsed = JSON.parse(token);
    } catch {
      return '';
    }
    const max = parsed && parsed.maximum_resolution;
    if (!max) return '';
    const reasons = parsed.maximum_resolution_reasons || {};
    const why = Object.keys(reasons)
      .map((level) => level + ': ' + [].concat(reasons[level]).join('+'))
      .join('; ');
    return ', máx=' + max + (why ? ' (' + why + ')' : '');
  }

  function channelFromUsher(url) {
    const m = /\/channel\/hls\/([^/?.]+)\.m3u8/.exec(url);
    return m ? m[1].toLowerCase() : null;
  }

  function segmentTitle(extinfLine) {
    const comma = extinfLine.indexOf(',');
    return comma === -1 ? '' : extinfLine.slice(comma + 1).trim();
  }

  function isAdSegmentTitle(title) {
    return title !== '' && title !== 'live';
  }

  function hasAds(text) {
    if (typeof text !== 'string') return false;
    for (let i = 0; i < AD_MARKERS.length; i++) {
      if (text.indexOf(AD_MARKERS[i]) !== -1) return true;
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (
        lines[i].indexOf('#EXTINF:') === 0 &&
        isAdSegmentTitle(segmentTitle(lines[i]))
      ) {
        return true;
      }
    }
    return false;
  }

  function isAdTagLine(line) {
    if (line.indexOf('#EXT-X-TWITCH-PREFETCH') === 0) return true;
    if (line.indexOf('#EXT-X-CUE') === 0) return true;
    if (
      line.indexOf('#EXT-X-DATERANGE') === 0 ||
      line.indexOf('X-TV-TWITCH-AD') !== -1
    ) {
      for (let i = 0; i < AD_MARKERS.length; i++) {
        if (line.indexOf(AD_MARKERS[i]) !== -1) return true;
      }
      return /CLASS="[^"]*ad/i.test(line);
    }
    return false;
  }

  // Removes ad segments while keeping hls.js/IVS sequence numbering coherent:
  // keep the live segments after the last ad (bumping EXT-X-MEDIA-SEQUENCE) or,
  // when the ad is still running, only the live segments before it.
  function stripAds(text) {
    const lines = text.replace(/\r/g, '').split('\n');
    const header = [];
    const segments = [];
    let pending = [];
    let inSegments = false;
    let ended = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line === '') continue;
      if (isAdTagLine(line)) continue;
      // With an ad at the start Twitch tells the player to begin at the
      // first segment listed: half a minute behind once the ad is cut out.
      if (line.indexOf('#EXT-X-START') === 0) continue;
      if (line === '#EXT-X-ENDLIST') {
        ended = true;
        continue;
      }

      if (line.charAt(0) === '#') {
        if (line.indexOf('#EXTINF:') === 0) inSegments = true;
        if (
          !inSegments &&
          line.indexOf('#EXT-X-PROGRAM-DATE-TIME') !== 0 &&
          line !== '#EXT-X-DISCONTINUITY'
        ) {
          header.push(line);
        } else {
          pending.push(line);
        }
        continue;
      }

      let title = '';
      for (let j = 0; j < pending.length; j++) {
        if (pending[j].indexOf('#EXTINF:') === 0)
          title = segmentTitle(pending[j]);
      }
      segments.push({ tags: pending, uri: line, ad: isAdSegmentTitle(title) });
      pending = [];
      inSegments = true;
    }

    let lastAd = -1;
    let firstAd = -1;
    let adCount = 0;
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].ad) {
        if (firstAd === -1) firstAd = i;
        lastAd = i;
        adCount++;
      }
    }

    let kept = segments;
    let dropped = 0;
    let addDiscontinuity = false;
    if (lastAd !== -1) {
      if (lastAd < segments.length - 1) {
        dropped = lastAd + 1;
        kept = segments.slice(dropped);
        addDiscontinuity = true;
      } else {
        kept = segments.slice(0, firstAd);
      }
    }

    const out = [];
    for (let i = 0; i < header.length; i++) {
      const line = header[i];
      // EXT-X-TWITCH-LIVE-SEQUENCE is Twitch's number of the first live
      // segment listed, the same in every session (see
      // createPlaylistStitcher). It still fits the segments kept when only
      // ads were taken out in front of them (measured 2026-12-23: a session
      // with a pre-roll lists the ad, then the live segments from that
      // number on).
      if (
        dropped !== 0 &&
        dropped !== adCount &&
        line.indexOf('#EXT-X-TWITCH-LIVE-SEQUENCE') === 0
      ) {
        continue;
      }
      if (dropped > 0 && line.indexOf('#EXT-X-MEDIA-SEQUENCE:') === 0) {
        const seq = parseInt(line.split(':')[1], 10);
        out.push('#EXT-X-MEDIA-SEQUENCE:' + ((isNaN(seq) ? 0 : seq) + dropped));
      } else {
        out.push(line);
      }
    }
    for (let i = 0; i < kept.length; i++) {
      const tags = kept[i].tags.filter(
        (t) => !(i === 0 && t === '#EXT-X-DISCONTINUITY')
      );
      if (i === 0 && addDiscontinuity) out.push('#EXT-X-DISCONTINUITY');
      for (let j = 0; j < tags.length; j++) out.push(tags[j]);
      out.push(kept[i].uri);
    }
    if (ended) out.push('#EXT-X-ENDLIST');
    return out.join('\n') + '\n';
  }

  // Live segments listed after the last ad segment; -1 without ad segments.
  function liveSegmentsAfterAd(text) {
    const lines = text.split('\n');
    let count = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXTINF:') !== 0) continue;
      if (isAdSegmentTitle(segmentTitle(lines[i]))) count = 0;
      else if (count !== -1) count++;
    }
    return count;
  }

  // The playlist without ads, or null while an ad is running in it.
  function adFreeText(text) {
    if (!hasAds(text)) {
      return typeof text === 'string' && text.indexOf(AD_NOTICE_MARKER) !== -1
        ? stripAds(text)
        : text;
    }
    return liveSegmentsAfterAd(text) >= LIVE_AFTER_AD ? stripAds(text) : null;
  }

  const ROLL_NAMES = { PREROLL: 'de entrada', MIDROLL: 'a mitad de directo' };

  // What Twitch says about the ad stitched into a playlist: its kind
  // (PREROLL, MIDROLL) and how many seconds the whole break lasts.
  function adBreakInfo(text) {
    const lines = typeof text === 'string' ? text.split('\n') : [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (
        line.indexOf('#EXT-X-DATERANGE') !== 0 ||
        line.indexOf('stitched-ad') === -1
      ) {
        continue;
      }
      const attrs = parseAttributes(line);
      const seconds =
        parseFloat(attrs['X-TV-TWITCH-AD-POD-FILLED-DURATION']) ||
        parseFloat(attrs.DURATION) ||
        0;
      return {
        rollType: attrs['X-TV-TWITCH-AD-ROLL-TYPE'] || '',
        seconds: Math.round(seconds)
      };
    }
    return { rollType: '', seconds: 0 };
  }

  // "con anuncios de entrada", "con anuncios a mitad de directo"...
  function withAdsText(text) {
    const name = ROLL_NAMES[adBreakInfo(text).rollType];
    return 'con anuncios' + (name ? ' ' + name : '');
  }

  function parseAttributes(line) {
    const attrs = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m = re.exec(line);
    while (m) {
      attrs[m[1]] = m[2].replace(/^"|"$/g, '');
      m = re.exec(line);
    }
    return attrs;
  }

  // Video codec family of a variant's CODECS attribute: "avc1" (H.264),
  // "hevc" or "av01". Twitch's 2K qualities are usually HEVC or AV1, and the
  // player can't switch codec in the middle of one playlist.
  function codecFamily(codecs) {
    const list = String(codecs || '')
      .toLowerCase()
      .split(',');
    for (let i = 0; i < list.length; i++) {
      const c = list[i].trim();
      if (c.indexOf('avc1') === 0 || c.indexOf('avc3') === 0) return 'avc1';
      if (c.indexOf('hvc1') === 0 || c.indexOf('hev1') === 0) return 'hevc';
      if (c.indexOf('av01') === 0) return 'av01';
    }
    return '';
  }

  function parseMaster(text, baseUrl) {
    const lines = text.replace(/\r/g, '').split('\n');
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
      const attrs = parseAttributes(lines[i]);
      let uri = '';
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j] !== '' && lines[j].charAt(0) !== '#') {
          uri = lines[j].trim();
          break;
        }
      }
      if (!uri) continue;
      try {
        uri = new URL(uri, baseUrl).href;
      } catch {
        /* keep as is */
      }
      const res = attrs.RESOLUTION || '';
      const height = parseInt(res.split('x')[1], 10) || 0;
      variants.push({
        uri,
        resolution: res,
        height,
        frameRate: parseFloat(attrs['FRAME-RATE']) || 0,
        bandwidth: parseInt(attrs.BANDWIDTH, 10) || 0,
        codec: codecFamily(attrs.CODECS)
      });
    }
    return variants;
  }

  function pickVariant(allVariants, wanted) {
    // Only the codec the player is decoding: a backup in another codec would
    // leave it stuck loading (e.g. a 360p H.264 backup for a 2K HEVC stream).
    const variants = wanted.codec
      ? allVariants.filter((v) => !v.codec || v.codec === wanted.codec)
      : allVariants;
    if (variants.length === 0) return null;
    let best = null;
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      if (v.resolution === wanted.resolution) {
        if (
          !best ||
          Math.abs(v.frameRate - wanted.frameRate) <
            Math.abs(best.frameRate - wanted.frameRate)
        ) {
          best = v;
        }
      }
    }
    if (best) return best;
    const sorted = variants
      .slice()
      .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].height <= wanted.height) return sorted[i];
    }
    return sorted[sorted.length - 1];
  }

  // Keeps only the highest-quality variant (no taller than maxHeight, if
  // given) in a live master playlist so the player's automatic quality (ABR)
  // can't drop to 480p/160p after a hiccup.
  function lockBestVariant(text, maxHeight) {
    const lines = text.replace(/\r/g, '').split('\n');
    const entries = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
      let j = i + 1;
      while (
        j < lines.length &&
        (lines[j] === '' || lines[j].charAt(0) === '#')
      ) {
        j++;
      }
      if (j >= lines.length) continue;
      const attrs = parseAttributes(lines[i]);
      const res = attrs.RESOLUTION || '';
      entries.push({
        infIndex: i,
        uriIndex: j,
        group: attrs.VIDEO || '',
        resolution: res,
        height: parseInt(res.split('x')[1], 10) || 0,
        frameRate: parseFloat(attrs['FRAME-RATE']) || 0,
        bandwidth: parseInt(attrs.BANDWIDTH, 10) || 0,
        codec: codecFamily(attrs.CODECS)
      });
    }
    if (entries.length < 2) return { text, best: entries[0] || null };

    let candidates = entries;
    if (maxHeight > 0) {
      candidates = entries.filter((e) => e.height > 0 && e.height <= maxHeight);
      const video = entries.filter((e) => e.height > 0);
      if (candidates.length === 0 && video.length > 0) {
        // Every quality is above the limit: the lowest one.
        candidates = [
          video.reduce((low, e) => (e.height < low.height ? e : low))
        ];
      } else if (candidates.length === 0) {
        candidates = entries;
      }
    }
    // Up to 1080p, H.264 when there is one: it always has backup streams in
    // the same codec for the ad breaks.
    if (maxHeight > 0 && maxHeight <= 1080) {
      const avc = candidates.filter((e) => e.codec === 'avc1');
      if (avc.length > 0) candidates = avc;
    }
    let best = candidates[0];
    for (let i = 1; i < candidates.length; i++) {
      const e = candidates[i];
      if (
        e.height > best.height ||
        (e.height === best.height && e.frameRate > best.frameRate) ||
        (e.height === best.height &&
          e.frameRate === best.frameRate &&
          e.bandwidth > best.bandwidth)
      ) {
        best = e;
      }
    }
    if (best.height === 0) return { text, best: null };

    const drop = {};
    for (let i = 0; i < entries.length; i++) {
      if (entries[i] === best) continue;
      drop[entries[i].infIndex] = true;
      drop[entries[i].uriIndex] = true;
    }
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (drop[i]) continue;
      const line = lines[i];
      if (
        line.indexOf('#EXT-X-MEDIA:') === 0 &&
        /TYPE=VIDEO/.test(line) &&
        best.group &&
        parseAttributes(line)['GROUP-ID'] !== best.group
      ) {
        continue;
      }
      out.push(line);
    }
    return { text: out.join('\n'), best };
  }

  function parseMediaPlaylist(text, baseUrl) {
    const lines = text.replace(/\r/g, '').split('\n');
    const header = [];
    const segments = [];
    let seq = 0;
    let discSeq = 0;
    let targetDuration = 0;
    let liveBase = NaN;
    let ended = false;
    let map = '';
    let pending = [];
    let disc = false;
    let inSegments = false;
    function absolute(uri) {
      try {
        return new URL(uri, baseUrl).href;
      } catch {
        return uri;
      }
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === '') continue;
      if (line.indexOf('#EXT-X-MEDIA-SEQUENCE:') === 0) {
        seq = parseInt(line.split(':')[1], 10) || 0;
      } else if (line.indexOf('#EXT-X-DISCONTINUITY-SEQUENCE:') === 0) {
        discSeq = parseInt(line.split(':')[1], 10) || 0;
      } else if (line.indexOf('#EXT-X-TARGETDURATION:') === 0) {
        targetDuration = parseInt(line.split(':')[1], 10) || 0;
      } else if (line.indexOf('#EXT-X-MAP:') === 0) {
        map = line.replace(
          /URI="([^"]*)"/,
          (_m, uri) => 'URI="' + absolute(uri) + '"'
        );
      } else if (line === '#EXT-X-DISCONTINUITY') {
        disc = true;
      } else if (line === '#EXT-X-ENDLIST') {
        ended = true;
      } else if (isAdTagLine(line) || line.indexOf('#EXT-X-START') === 0) {
        continue;
      } else if (line.charAt(0) === '#') {
        if (line.indexOf('#EXT-X-TWITCH-LIVE-SEQUENCE:') === 0) {
          liveBase = parseInt(line.split(':')[1], 10);
        }
        if (
          line.indexOf('#EXTINF:') === 0 ||
          line.indexOf('#EXT-X-PROGRAM-DATE-TIME') === 0
        ) {
          inSegments = true;
        }
        if (inSegments) pending.push(line);
        else header.push(line);
      } else {
        let pdt = NaN;
        let duration = 0;
        for (let j = 0; j < pending.length; j++) {
          if (pending[j].indexOf('#EXT-X-PROGRAM-DATE-TIME:') === 0) {
            pdt = Date.parse(pending[j].slice(25));
          } else if (pending[j].indexOf('#EXTINF:') === 0) {
            duration = parseFloat(pending[j].slice(8)) || 0;
          }
        }
        segments.push({
          srcSeq: seq + segments.length,
          liveSeq: isNaN(liveBase) ? NaN : liveBase + segments.length,
          uri: absolute(line),
          tags: pending,
          pdt,
          duration,
          disc,
          map
        });
        pending = [];
        disc = false;
        inSegments = true;
      }
    }
    return { header, segments, seq, discSeq, targetDuration, ended };
  }

  // Keeps one continuous playlist per player URL while its content comes from
  // different streams (original, popout, ...): sequence numbers keep counting
  // up, segments already played are not repeated and every change of stream
  // is marked with EXT-X-DISCONTINUITY, so the player never sees a broken
  // timeline when the ad-free source changes.
  function createPlaylistStitcher() {
    const states = {};

    // Is that segment later than everything already handed to the player?
    function isNewSegment(state, seg, sameSource, index, count, forced) {
      if (sameSource) {
        if (seg.srcSeq <= state.lastSrcSeq) return false;
        // Twitch's own playlist as it comes, or a source believed by its
        // numbers (see STUCK_POLLS).
        if (!state.active || forced) return true;
      }
      // After a change of source its numbers say nothing about what was
      // seen (a backup may run a few segments behind). Twitch numbers the
      // live segments alike in every session (checked 2026-12-23), while
      // their dates can differ by a second or more...
      if (!isNaN(seg.liveSeq) && !isNaN(state.lastLiveSeq)) {
        const ahead = seg.liveSeq - state.lastLiveSeq;
        // ...and those numbers are only believed while the dates tell about
        // the same story.
        const apart =
          seg.pdt -
          state.lastPdt -
          ahead * (seg.duration || state.lastDuration) * 1000;
        if (isNaN(apart) || Math.abs(apart) <= LIVE_SEQ_TOLERANCE_MS) {
          return ahead > 0;
        }
      }
      if (!isNaN(seg.pdt) && !isNaN(state.lastPdt)) {
        return seg.pdt >= state.lastPdt + state.lastDuration * 500;
      }
      return sameSource || index >= count - 2;
    }

    function render(state) {
      const out = [];
      let hasVersion = false;
      for (let i = 0; i < state.header.length; i++) {
        const line = state.header[i];
        if (line.indexOf('#EXT-X-TARGETDURATION:') === 0) continue;
        if (line.indexOf('#EXT-X-VERSION') === 0) hasVersion = true;
        out.push(line);
      }
      if (out.length === 0 || out[0] !== '#EXTM3U') out.unshift('#EXTM3U');
      if (!hasVersion) out.splice(1, 0, '#EXT-X-VERSION:3');
      let target = state.targetDuration;
      for (let i = 0; i < state.segs.length; i++) {
        target = Math.max(target, Math.ceil(state.segs[i].duration));
      }
      out.push('#EXT-X-TARGETDURATION:' + (target || 6));
      out.push(
        '#EXT-X-MEDIA-SEQUENCE:' +
          (state.segs.length ? state.segs[0].seq : state.nextSeq)
      );
      out.push('#EXT-X-DISCONTINUITY-SEQUENCE:' + state.discSeq);
      let lastMap = '';
      for (let i = 0; i < state.segs.length; i++) {
        const seg = state.segs[i];
        if (seg.disc) out.push('#EXT-X-DISCONTINUITY');
        if (seg.map && (seg.map !== lastMap || seg.disc)) out.push(seg.map);
        lastMap = seg.map;
        for (let j = 0; j < seg.tags.length; j++) out.push(seg.tags[j]);
        out.push(seg.uri);
      }
      if (state.ended) out.push('#EXT-X-ENDLIST');
      return out.join('\n') + '\n';
    }

    function stitch(key, sourceUrl, text) {
      if (typeof text !== 'string' || text.indexOf('#EXTM3U') === -1) {
        return { text, switched: false };
      }
      const parsed = parseMediaPlaylist(text, sourceUrl);
      const count = parsed.segments.length;
      let state = states[key];
      if (count === 0) {
        // The player takes a playlist without segments for an error: the
        // one it got last, once more.
        return {
          text: state && state.lastText ? state.lastText : text,
          switched: false
        };
      }
      const source = stripQuery(sourceUrl);
      let switched = false;
      if (!state) {
        state = {
          source,
          active: false,
          segs: [],
          nextSeq: parsed.seq,
          discSeq: parsed.discSeq,
          lastSrcSeq: parsed.seq - 1,
          lastLiveSeq: NaN,
          lastPdt: NaN,
          lastDuration: 0,
          pendingDisc: false,
          header: parsed.header,
          targetDuration: parsed.targetDuration,
          ended: false,
          lastText: '',
          stuck: 0
        };
        states[key] = state;
      }
      state.header = parsed.header;
      state.targetDuration = parsed.targetDuration;
      state.ended = parsed.ended;
      const sameSource = state.source === source;
      if (!sameSource) {
        switched = true;
        state.active = true;
        state.pendingDisc = true;
        state.source = source;
      }
      const forced = state.stuck >= STUCK_POLLS;
      let listed = 0;
      let added = 0;
      for (let i = 0; i < count; i++) {
        const seg = parsed.segments[i];
        if (sameSource && seg.srcSeq > state.lastSrcSeq) listed++;
        if (!isNewSegment(state, seg, sameSource, i, count, forced)) continue;
        added++;
        // Until the first change of source the player gets Twitch's own
        // playlist: its numbering is followed, so that the stitched one
        // carries on exactly where that one was.
        let seq = state.nextSeq;
        if (!state.active) {
          if (seg.srcSeq !== seq) state.segs = [];
          seq = seg.srcSeq;
        }
        state.nextSeq = seq + 1;
        state.segs.push({
          seq,
          uri: seg.uri,
          tags: seg.tags,
          duration: seg.duration,
          map: seg.map,
          disc: seg.disc || state.pendingDisc
        });
        state.pendingDisc = false;
        state.lastLiveSeq = seg.liveSeq;
        if (!isNaN(seg.pdt)) {
          state.lastPdt = seg.pdt;
          state.lastDuration = seg.duration;
        }
      }
      state.lastSrcSeq = parsed.seq + count - 1;
      state.stuck =
        sameSource && state.active && listed > 0 && added === 0
          ? state.stuck + 1
          : 0;
      const keep = Math.max(count, MIN_STITCHED_SEGMENTS);
      while (state.segs.length > keep) {
        if (state.segs.shift().disc) state.discSeq++;
      }
      if (state.segs.length && state.segs[0].disc) {
        state.segs[0].disc = false;
        state.discSeq++;
      }
      state.lastText = state.active ? render(state) : text;
      return { text: state.lastText, switched: state.active && switched };
    }

    function forget(key) {
      delete states[key];
    }

    // True when there is a playlist to repeat for that key.
    function has(key) {
      return !!states[key] && !!states[key].lastText;
    }

    return { stitch, forget, has };
  }

  function randomDeviceId() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let id = '';
    for (let i = 0; i < 32; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return id;
  }

  function isAnonymous(backupType) {
    return backupType.slice(-ANON_SUFFIX.length) === ANON_SUFFIX;
  }

  function delay(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('sin respuesta')), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }

  // Asks the backups tier by tier and resolves to the index of the answer to
  // use, or -1: the clean one with most height, the better ranked of two
  // alike. A tier is asked when the ones before have no answer in full
  // quality (the last tier only with no answer at all), waiting for them no
  // more than TIER_GRACE_MS. Once there is something to show, a slower
  // answer that could be better only gets RANK_GRACE_MS.
  function pickAnswer(tiers, start, wantedHeight) {
    return new Promise((resolve) => {
      const answers = {};
      const waiting = {};
      let tier = -1;
      let done = false;
      let graceTimer = null;
      let tierTimer = null;

      function best() {
        let found = -1;
        Object.keys(answers).forEach((key) => {
          const i = Number(key);
          const result = answers[i].result;
          if (!result) return;
          const top = found === -1 ? null : answers[found].result;
          if (
            !top ||
            result.height > top.height ||
            (result.height === top.height && i < found)
          ) {
            found = i;
          }
        });
        return found;
      }

      function isFull(i) {
        return (
          i !== -1 &&
          (!(wantedHeight > 0) || answers[i].result.height >= wantedHeight)
        );
      }

      function finish() {
        if (done) return;
        done = true;
        clearTimeout(graceTimer);
        clearTimeout(tierTimer);
        resolve(best());
      }

      function askNextTier() {
        clearTimeout(tierTimer);
        tierTimer = null;
        tier++;
        tiers[tier].forEach((i) => {
          waiting[i] = true;
          start(i).then((answer) => {
            delete waiting[i];
            answers[i] = answer;
            evaluate(false);
          });
        });
        if (tier + 1 < tiers.length) {
          tierTimer = setTimeout(() => {
            tierTimer = null;
            evaluate(true);
          }, TIER_GRACE_MS);
        }
      }

      function evaluate(tierTimedOut) {
        if (done) return;
        const found = best();
        const open = Object.keys(waiting).map(Number);
        const wantMore =
          tier + 1 < tiers.length &&
          !isFull(found) &&
          (found === -1 || tier + 2 < tiers.length);
        if (wantMore && (tierTimedOut || open.length === 0)) {
          askNextTier();
          return;
        }
        if (found === -1) {
          if (open.length === 0) finish();
          return;
        }
        const couldBeBetter = isFull(found)
          ? open.some((i) => i < found)
          : open.length > 0;
        if (!couldBeBetter && !wantMore) {
          finish();
          return;
        }
        if (!graceTimer) graceTimer = setTimeout(finish, RANK_GRACE_MS);
      }

      if (tiers.length === 0) {
        resolve(-1);
        return;
      }
      askNextTier();
    });
  }

  function randomInt() {
    return Math.floor(Math.random() * 9999999);
  }

  function createAdSkipper(options) {
    const fetchFn = options.fetch;
    const isEnabled = options.isEnabled || (() => true);
    const isTokenRewriteEnabled = options.isTokenRewriteEnabled || (() => true);
    const isQualityLockEnabled = options.isQualityLockEnabled || (() => false);
    const getMaxHeight = options.getMaxHeight || (() => 0);
    const emit = options.onEvent || (() => {});
    const source = options.source || '?';
    const holdMs = options.holdMs === undefined ? HOLD_MS : options.holdMs;
    const variantsByUrl = {};
    const channels = {};
    const seenMedia = {};
    const stitcher = createPlaylistStitcher();
    let gqlHeaders = {};
    // When Twitch last stitched an ad into the viewer's own stream, by the
    // player type of its token.
    const mainAdAt = {};
    // What Twitch's own client is, as seen in its live token request.
    const own = { clientId: '', platform: '' };
    let lastGqlHeaders = {};
    // Requests of the player waiting for something to show, by playlist.
    const holds = {};
    // Channels by last use.
    const recent = [];
    const warmEnabled = options.warm !== false;

    function onEvent(event) {
      event.source = source;
      try {
        emit(event);
      } catch {
        /* ignore */
      }
    }

    function log(text) {
      onEvent({ type: 'log', text });
    }

    function isLiveTokenRequest(item) {
      if (!item || typeof item !== 'object') return false;
      const op = String(item.operationName || '');
      const vars = item.variables;
      if (!vars || typeof vars !== 'object') return false;
      if (op.indexOf('PlaybackAccessToken') === -1 && !('playerType' in vars)) {
        return false;
      }
      return vars.isLive !== false && vars.isVod !== true && !!vars.login;
    }

    // The player type to ask the live token with: the client's own one or
    // ALT_PLAYER_TYPE, whichever Twitch stitched an ad into longer ago.
    function tokenPlayerType(ownType) {
      if (!ownType || ownType === ALT_PLAYER_TYPE) return ownType;
      return (mainAdAt[ownType] || 0) <= (mainAdAt[ALT_PLAYER_TYPE] || 0)
        ? ownType
        : ALT_PLAYER_TYPE;
    }

    // Leaves the live playback token request as the client made it, or asks
    // for the other player type when its own one got the last ad.
    function rewriteTokenRequest(body) {
      if (typeof body !== 'string' || body.indexOf('layerType') === -1) {
        return null;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const items = Array.isArray(parsed) ? parsed : [parsed];
      let changed = false;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!isLiveTokenRequest(item)) continue;
        const before = item.variables.playerType;
        if (AUX_PLAYER_TYPES.indexOf(before) !== -1) continue;
        if (typeof item.variables.platform === 'string') {
          own.platform = item.variables.platform;
          own.clientId = lastGqlHeaders['client-id'] || own.clientId;
        }
        const wanted = isTokenRewriteEnabled()
          ? tokenPlayerType(before)
          : before;
        if (wanted === before) {
          log(
            'token ' + item.variables.login + ' (' + before + ', sin cambiar)'
          );
          continue;
        }
        item.variables.playerType = wanted;
        changed = true;
        log('token ' + item.variables.login + ': ' + before + ' -> ' + wanted);
      }
      return changed ? JSON.stringify(parsed) : null;
    }

    function getChannel(name) {
      if (!channels[name]) {
        channels[name] = {
          usherUrl: null,
          tokenType: '',
          keys: [],
          enteredAt: 0,
          lastPollAt: 0,
          inAd: false,
          breakId: 0,
          breakEndsAt: 0,
          rollType: '',
          sessions: 0,
          backup: null,
          failed: {},
          dropped: {},
          candidate: null,
          noBackup: false,
          opened: {},
          warm: null,
          warmTriedAt: 0,
          warmBusy: false
        };
      }
      return channels[name];
    }

    function resetBreak(ch) {
      ch.inAd = false;
      ch.breakId++;
      ch.breakEndsAt = 0;
      ch.rollType = '';
      ch.backup = null;
      ch.failed = {};
      ch.dropped = {};
      ch.candidate = null;
      ch.noBackup = false;
      ch.opened = {};
      // A search still going on belongs to the break that is over.
      ch.pending = null;
    }

    function startBreak(ch, channel, text) {
      const ad = adBreakInfo(text);
      ch.inAd = true;
      ch.breakId++;
      ch.sessions = 0;
      ch.rollType = ad.rollType;
      ch.breakEndsAt = ad.seconds
        ? Date.now() + (ad.seconds + BREAK_TAIL_S) * 1000
        : 0;
      // Remembered by the player type of the token, for the next streams
      // (see tokenPlayerType).
      if (ch.tokenType) mainAdAt[ch.tokenType] = Date.now();
      onEvent({
        type: 'adStart',
        channel,
        rollType: ad.rollType,
        seconds: ad.seconds,
        tokenType: ch.tokenType
      });
    }

    // abandoned: the viewer left the channel in the middle of it.
    function endBreak(ch, channel, abandoned) {
      // An anonymous session of this break stays as the reserve for the next.
      const kept = ch.opened[WARM_TYPE];
      if (!ch.warm && kept) {
        ch.warm = {
          uri: kept.copy.uri,
          height: kept.copy.height,
          resolution: kept.copy.resolution,
          wanted: kept.wanted,
          at: kept.at,
          readAt: Date.now(),
          clean: false,
          dirtySince: Date.now()
        };
      }
      const sessions = ch.sessions;
      resetBreak(ch);
      onEvent({
        type: 'adEnd',
        channel,
        sessions,
        abandoned: abandoned === true
      });
    }

    function fetchText(url, init) {
      return fetchFn(url, init).then((r) => {
        if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
        return r.text();
      });
    }

    function setGqlHeaders(headers) {
      if (!headers) return;
      const next = {};
      const all = {};
      Object.keys(gqlHeaders).forEach((k) => {
        next[k] = gqlHeaders[k];
      });
      Object.keys(headers).forEach((k) => {
        const lower = k.toLowerCase();
        all[lower] = headers[k];
        if (FORWARDED_GQL_HEADERS.indexOf(lower) !== -1 && headers[k]) {
          next[lower] = headers[k];
        }
      });
      gqlHeaders = next;
      lastGqlHeaders = all;
    }

    function forgetKeys(keys) {
      for (let i = 0; i < keys.length; i++) {
        delete variantsByUrl[keys[i]];
        delete seenMedia[keys[i]];
        stitcher.forget(keys[i]);
      }
    }

    function onMasterPlaylist(usherUrl, text) {
      const name = channelFromUsher(usherUrl);
      if (!name || typeof text !== 'string') return;
      const ch = getChannel(name);
      const now = Date.now();
      const ownUrl =
        stripQuery(usherUrl).indexOf('usher.ttvnw.net') !== -1
          ? usherUrl.slice(usherUrl.indexOf('https://usher.ttvnw.net'))
          : '';
      const variants = parseMaster(text, usherUrl);
      let tokenType = '?';
      let limit = '';
      try {
        const token = new URL(ownUrl || usherUrl).searchParams.get('token');
        const m = /"player_type":"([^"]*)"/.exec(token || '');
        if (m) tokenType = m[1];
        limit = tokenResolutionLimit(token);
      } catch {
        /* ignore */
      }
      // A small player of the client itself (the preview on a channel's
      // page) next to the stream being watched changes nothing of that one.
      const beside =
        AUX_PLAYER_TYPES.indexOf(tokenType) !== -1 &&
        AUX_PLAYER_TYPES.indexOf(ch.tokenType) === -1 &&
        ch.keys.length > 0 &&
        now - ch.lastPollAt < STALE_BREAK_MS;
      if (!beside) {
        if (ch.inAd && now - ch.lastPollAt > STALE_BREAK_MS) {
          endBreak(ch, name, true);
        }
        if (ch.warm && now - ch.warm.readAt > WARM_STALE_MS) ch.warm = null;
        ch.enteredAt = now;
        if (ownUrl) ch.usherUrl = ownUrl;
        ch.tokenType = tokenType === '?' ? '' : tokenType;
      }
      log(
        'master ' +
          name +
          ': ' +
          variants.length +
          ' calidades, player_type=' +
          tokenType +
          limit +
          (hasAds(text) ? ' [ADS]' : '')
      );
      const keys = [];
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        const key = stripQuery(v.uri);
        keys.push(key);
        variantsByUrl[key] = {
          channel: name,
          resolution: v.resolution,
          height: v.height,
          frameRate: v.frameRate,
          codec: v.codec
        };
      }
      if (beside) {
        ch.keys = ch.keys.concat(
          keys.filter((key) => ch.keys.indexOf(key) === -1)
        );
      } else {
        // What is no longer played is forgotten: an evening of channel
        // changes would otherwise keep every playlist ever seen.
        forgetKeys(ch.keys.filter((key) => keys.indexOf(key) === -1));
        ch.keys = keys;
      }
      const at = recent.indexOf(name);
      if (at !== -1) recent.splice(at, 1);
      recent.push(name);
      // Only the last channels are remembered, and always the ones whose
      // playlists are still being read.
      let spare = recent.length - MAX_CHANNELS;
      for (let i = 0; i < recent.length && spare > 0; ) {
        const old = channels[recent[i]];
        if (
          recent[i] !== name &&
          (!old || now - old.lastPollAt > STALE_BREAK_MS)
        ) {
          if (old) forgetKeys(old.keys);
          delete channels[recent[i]];
          recent.splice(i, 1);
          spare--;
        } else {
          i++;
        }
      }
    }

    function readToken(token) {
      if (!token || !token.value || !token.signature) {
        throw new Error('sin token');
      }
      return token;
    }

    // The client's own "480p without ads" player type, asked for as that
    // client would: with its Client-Id and platform.
    function requestOwnToken(channel, playerType) {
      if (!own.clientId || !own.platform) {
        return Promise.reject(new Error('sin datos del cliente'));
      }
      return fetchFn(GQL_URL, {
        method: 'POST',
        headers: {
          'Client-Id': own.clientId,
          'Content-Type': 'application/json',
          'Device-Id': randomDeviceId()
        },
        body: JSON.stringify({
          operationName: 'TafBackupToken',
          query: OWN_TOKEN_QUERY,
          variables: { login: channel, platform: own.platform, playerType }
        })
      })
        .then((r) => r.json())
        .then((json) => {
          const user = json && json.data && json.data.user;
          return readToken(
            user && user.stream && user.stream.playbackAccessToken
          );
        });
    }

    function requestToken(channel, backupType) {
      if (backupType === OWN_NO_ADS_TYPE) {
        return requestOwnToken(channel, backupType);
      }
      const anonymous = isAnonymous(backupType);
      const playerType = anonymous
        ? backupType.slice(0, -ANON_SUFFIX.length)
        : backupType;
      const headers = {
        'Client-ID': CLIENT_ID,
        'Content-Type': 'text/plain; charset=UTF-8'
      };
      if (anonymous) {
        const deviceId = randomDeviceId();
        headers['x-device-id'] = deviceId;
        headers['device-id'] = deviceId;
        if (gqlHeaders['client-version']) {
          headers['client-version'] = gqlHeaders['client-version'];
        }
      } else {
        Object.keys(gqlHeaders).forEach((k) => {
          headers[k] = gqlHeaders[k];
        });
      }
      return fetchFn(GQL_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operationName: 'PlaybackAccessToken_Template',
          query: TOKEN_QUERY,
          variables: {
            isLive: true,
            login: channel,
            isVod: false,
            vodID: '',
            playerType,
            platform: playerType === 'autoplay' ? 'android' : 'web'
          }
        })
      })
        .then((r) => r.json())
        .then((json) =>
          readToken(json && json.data && json.data.streamPlaybackAccessToken)
        );
    }

    function buildUsherUrl(channel, ch, token) {
      let url;
      try {
        url = new URL(
          ch.usherUrl ||
            'https://usher.ttvnw.net/api/channel/hls/' + channel + '.m3u8'
        );
      } catch {
        url = new URL(
          'https://usher.ttvnw.net/api/channel/hls/' + channel + '.m3u8'
        );
      }
      if (!ch.usherUrl) {
        url.searchParams.set('allow_source', 'true');
        url.searchParams.set('fast_bread', 'true');
        url.searchParams.set('player_backend', 'mediaplayer');
        url.searchParams.set('playlist_include_framerate', 'true');
        url.searchParams.set('reassignments_supported', 'true');
        url.searchParams.set('supported_codecs', 'avc1');
      }
      url.searchParams.set('sig', token.signature);
      url.searchParams.set('token', token.value);
      url.searchParams.set('p', String(randomInt()));
      url.searchParams.delete('play_session_id');
      return url.href;
    }

    // A backup that stopped serving while in use is not taken straight again
    // in the same ad break, so the stream doesn't flip between sources: it
    // can only come back as an upgrade, after PROBATION_MS ad-free (see
    // searchUpgrade). One that only failed when probed may be retried after
    // FAILED_RETRY_MS, and one whose session is kept open is always read.
    function hasDropped(ch, playerType) {
      return ch.inAd && ch.dropped[playerType] === true;
    }

    function recentlyFailed(ch, playerType) {
      if (hasDropped(ch, playerType) && !ch.noBackup) return true;
      if (ch.opened[playerType]) return false;
      return (
        !!ch.failed[playerType] &&
        Date.now() - ch.failed[playerType] <
          (ch.noBackup ? NO_BACKUP_RETRY_MS : FAILED_RETRY_MS)
      );
    }

    // Above 1080p the viewer's own popout goes first: Twitch only gives
    // those qualities with the session.
    function rankedTypes(wanted) {
      if (!(wanted.height > 1080)) return BACKUP_PLAYER_TYPES;
      return ['popout'].concat(
        BACKUP_PLAYER_TYPES.filter((type) => type !== 'popout')
      );
    }

    // The playable ad-free text of a backup's playlist. Throws while it
    // shows ads and when there is nothing in it to play.
    function playable(text, prefix) {
      const media = adFreeText(text);
      if (media === null) throw adsError(text, prefix);
      if (typeof media !== 'string' || media.indexOf('#EXTINF:') === -1) {
        throw new Error('lista sin segmentos');
      }
      return media;
    }

    function adsError(text, prefix) {
      const error = new Error((prefix || '') + withAdsText(text));
      error.ads = true;
      return error;
    }

    // Opens a new playback session of that kind:
    // { uri, height, resolution, text }.
    function openSession(channel, ch, wanted, playerType) {
      ch.sessions++;
      return requestToken(channel, playerType).then((token) => {
        const usher = buildUsherUrl(channel, ch, token);
        return fetchText(usher).then((master) => {
          const variant = pickVariant(parseMaster(master, usher), wanted);
          if (!variant) throw new Error('sin calidad con el mismo códec');
          return fetchText(variant.uri).then((text) => ({
            uri: variant.uri,
            height: variant.height,
            resolution: variant.resolution,
            text
          }));
        });
      });
    }

    // Asks for a new backup and keeps its session for the rest of the break
    // (see fetchBackup); of two with ads, the older one, whose ad ends
    // sooner. Rejects when it shows ads.
    function openBackup(channel, ch, wanted, playerType) {
      const breakId = ch.breakId;
      return openSession(channel, ch, wanted, playerType).then((session) => {
        const media = adFreeText(session.text);
        const copy = {
          uri: session.uri,
          height: session.height,
          resolution: session.resolution
        };
        if (
          ch.breakId === breakId &&
          (media !== null || !ch.opened[playerType])
        ) {
          ch.opened[playerType] = {
            copy,
            wanted: wanted.resolution,
            at: Date.now(),
            triedAt: Date.now()
          };
        }
        if (media === null) throw adsError(session.text);
        if (media.indexOf('#EXTINF:') === -1) {
          throw new Error('lista sin segmentos');
        }
        return Object.assign({ media }, copy);
      });
    }

    // Resolves to { media, uri, height, resolution } or rejects when the
    // player type has no ad-free stream right now. A session already open is
    // read again, which costs Twitch no new session.
    function fetchBackup(channel, ch, wanted, playerType) {
      const opened = ch.opened[playerType];
      if (!opened || opened.wanted !== wanted.resolution) {
        delete ch.opened[playerType];
        return withTimeout(
          openBackup(channel, ch, wanted, playerType),
          BACKUP_TIMEOUT_MS
        );
      }
      const search = fetchText(opened.copy.uri)
        .then((text) => Object.assign({ media: playable(text) }, opened.copy))
        .catch((error) => {
          if (!error.ads && /^HTTP 4/.test(String(error.message))) {
            // That session is over: the reserve too, if it was this one.
            if (ch.opened[playerType] === opened) delete ch.opened[playerType];
            if (ch.warm && ch.warm.uri === opened.copy.uri) ch.warm = null;
          } else if (Date.now() - opened.triedAt < REOPEN_MS) {
            throw error;
          }
          opened.triedAt = Date.now();
          return openBackup(channel, ch, wanted, playerType);
        });
      return withTimeout(search, BACKUP_TIMEOUT_MS);
    }

    function setWarmClean(warm, clean) {
      warm.clean = clean;
      if (clean) warm.dirtySince = 0;
      else if (!warm.dirtySince) warm.dirtySince = Date.now();
    }

    // Keeps the reserve open and alive while the stream has no ads (see
    // WARM_DELAY_MS).
    function keepWarm(channel, ch, wanted) {
      if (
        !warmEnabled ||
        ch.warmBusy ||
        AUX_PLAYER_TYPES.indexOf(ch.tokenType) !== -1
      ) {
        return;
      }
      const now = Date.now();
      let warm = ch.warm;
      if (
        warm &&
        (warm.wanted !== wanted.resolution ||
          (warm.dirtySince && now - warm.dirtySince > WARM_DIRTY_MAX_MS))
      ) {
        ch.warm = null;
        warm = null;
      }
      if (!warm) {
        if (
          now - ch.enteredAt < WARM_DELAY_MS ||
          now - ch.warmTriedAt < WARM_RETRY_MS
        ) {
          return;
        }
        ch.warmTriedAt = now;
        ch.warmBusy = true;
        withTimeout(
          openSession(channel, ch, wanted, WARM_TYPE),
          2 * BACKUP_TIMEOUT_MS
        ).then(
          (session) => {
            ch.warmBusy = false;
            const clean = adFreeText(session.text) !== null;
            ch.warm = {
              uri: session.uri,
              height: session.height,
              resolution: session.resolution,
              wanted: wanted.resolution,
              at: Date.now(),
              readAt: Date.now(),
              clean,
              dirtySince: clean ? 0 : Date.now()
            };
            log(
              'reserva ' +
                WARM_TYPE +
                (clean ? ' lista' : ' con su anuncio de entrada') +
                ' (' +
                channel +
                ', ' +
                session.resolution +
                ')'
            );
          },
          (error) => {
            ch.warmBusy = false;
            log('reserva ' + WARM_TYPE + ' falla: ' + (error && error.message));
          }
        );
        return;
      }
      if (now - warm.readAt < (warm.clean ? WARM_READ_MS : WARM_SETTLE_MS)) {
        return;
      }
      ch.warmBusy = true;
      warm.readAt = now;
      withTimeout(fetchText(warm.uri), BACKUP_TIMEOUT_MS).then(
        (text) => {
          ch.warmBusy = false;
          setWarmClean(warm, adFreeText(text) !== null);
        },
        (error) => {
          ch.warmBusy = false;
          if (
            ch.warm === warm &&
            /^HTTP 4/.test(String(error && error.message))
          ) {
            ch.warm = null;
          }
        }
      );
    }

    // The reserve is the first backup to look at in an ad break: unlike one
    // asked for now, it does not start with an ad of its own.
    function useWarm(ch, wanted) {
      const warm = ch.warm;
      if (
        !warm ||
        ch.opened[WARM_TYPE] ||
        warm.wanted !== wanted.resolution ||
        Date.now() - warm.readAt > WARM_STALE_MS
      ) {
        return;
      }
      ch.opened[WARM_TYPE] = {
        copy: {
          uri: warm.uri,
          height: warm.height,
          resolution: warm.resolution
        },
        wanted: warm.wanted,
        at: warm.at,
        triedAt: Date.now()
      };
    }

    // Resolves to what the player gets: { media, uri, playerType }.
    function useBackup(
      channel,
      ch,
      wanted,
      playerType,
      result,
      upgraded,
      breakId
    ) {
      // An answer that comes after its break is over is not kept.
      if (ch.inAd && ch.breakId === breakId) {
        ch.backup = {
          playerType,
          uri: result.uri,
          resolution: wanted.resolution,
          height: result.height,
          lastMedia: result.media,
          errors: 0
        };
        ch.noBackup = false;
        ch.nextUpgradeAt = Date.now() + UPGRADE_RETRY_MS;
      }
      const lower =
        result.height > 0 && wanted.height > 0 && result.height < wanted.height;
      log(
        'respaldo ' +
          playerType +
          (upgraded ? ' MEJORA' : ' OK') +
          ' (' +
          channel +
          ', ' +
          (result.resolution || '?') +
          (lower ? ', peor que ' + wanted.resolution : '') +
          (ch.warm && ch.warm.uri === result.uri ? ', en reserva' : '') +
          ')'
      );
      return { media: result.media, uri: result.uri, playerType };
    }

    // Looks for a backup (see pickAnswer): the reserve or the best player
    // type alone first, so that an ad break usually costs no new session at
    // all; the next two when that one is no good, the 360p ones last.
    // Playlist polls arriving meanwhile share the same search.
    function tryBackup(channel, ch, wanted) {
      if (ch.pending && ch.pending.resolution === wanted.resolution) {
        return ch.pending.promise;
      }
      useWarm(ch, wanted);
      const breakId = ch.breakId;
      const ranked = rankedTypes(wanted);
      const types = ranked.filter(
        (playerType) => !recentlyFailed(ch, playerType)
      );
      const tiers = [[], [], []];
      types.forEach((playerType, i) => {
        const rank = ranked.indexOf(playerType);
        let tier = 2;
        if (rank === 0) tier = 0;
        else if (rank < 3) tier = 1;
        tiers[tier].push(i);
      });
      const answers = [];
      const asked = [];
      const start = (i) => {
        asked[i] = true;
        return fetchBackup(channel, ch, wanted, types[i])
          .then(
            (result) => ({ result }),
            (error) => ({ error })
          )
          .then((answer) => {
            answers[i] = answer;
            return answer;
          });
      };
      const search = pickAnswer(
        tiers.filter((tier) => tier.length > 0),
        start,
        wanted.height
      ).then((chosen) => {
        for (let i = 0; i < types.length; i++) {
          const answer = answers[i];
          // One that has not answered yet is not waited for again at once
          // (if its session comes late, it is kept and read like the others).
          if (!answer && asked[i] && ch.breakId === breakId) {
            ch.failed[types[i]] = Date.now();
          }
          if (!answer || !answer.error) continue;
          log('respaldo ' + types[i] + ' falla: ' + answer.error.message);
          if (ch.breakId === breakId) ch.failed[types[i]] = Date.now();
        }
        if (chosen === -1) {
          if (ch.breakId === breakId) ch.noBackup = true;
          return null;
        }
        return useBackup(
          channel,
          ch,
          wanted,
          types[chosen],
          answers[chosen].result,
          false,
          breakId
        );
      });
      const pending = { resolution: wanted.resolution, promise: null };
      const done = (served) => {
        if (ch.pending === pending) ch.pending = null;
        return served;
      };
      pending.promise = search.then(done, (error) => {
        done(null);
        throw error;
      });
      ch.pending = pending;
      return pending.promise;
    }

    // While serving a backup below the requested quality, the sessions kept
    // open of the better player types are read again from time to time, in
    // the background (a new one only every REOPEN_MS): the player keeps
    // getting the current backup meanwhile. The one found becomes the
    // candidate the next polls check.
    function searchUpgrade(channel, ch, wanted) {
      const current = ch.backup;
      ch.nextUpgradeAt = Date.now() + UPGRADE_RETRY_MS;
      const types = rankedTypes(wanted).filter(
        (type) =>
          type !== current.playerType &&
          LOW_QUALITY_TYPES.indexOf(type) === -1 &&
          (ch.opened[type] ||
            !ch.failed[type] ||
            Date.now() - ch.failed[type] >= REOPEN_MS)
      );
      Promise.all(
        types.map((type) =>
          fetchBackup(channel, ch, wanted, type).catch(() => {
            if (!ch.opened[type]) ch.failed[type] = Date.now();
            return null;
          })
        )
      ).then((results) => {
        if (ch.backup !== current || ch.candidate) return;
        let found = -1;
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (!r || !(r.height > current.height)) continue;
          if (found === -1 || r.height > results[found].height) found = i;
        }
        if (found === -1) return;
        ch.candidate = {
          playerType: types[found],
          result: results[found],
          since: Date.now()
        };
      });
    }

    function readAdFree(uri, timeoutMs) {
      return withTimeout(fetchText(uri), timeoutMs).then((text) =>
        playable(text, 'ahora ')
      );
    }

    // Resolves to the candidate, with its fresh media, once it has stayed
    // ad-free for PROBATION_MS; it is dropped as soon as it shows ads.
    function checkCandidate(ch) {
      const candidate = ch.candidate;
      if (!candidate) return Promise.resolve(null);
      return readAdFree(candidate.result.uri, CANDIDATE_TIMEOUT_MS).then(
        (media) => {
          if (Date.now() - candidate.since < PROBATION_MS) return null;
          candidate.result.media = media;
          return candidate;
        },
        () => {
          if (ch.candidate === candidate) ch.candidate = null;
          return null;
        }
      );
    }

    // A pre-roll is over in seconds, and so is a break near its announced
    // end: not worth another change of source.
    function isUpgradeWorthIt(ch) {
      if (ch.rollType === 'PREROLL') return false;
      return !(
        ch.breakEndsAt && ch.breakEndsAt - Date.now() < UPGRADE_MIN_LEFT_MS
      );
    }

    // Resolves to { media, uri, playerType }, or null without any backup.
    function getAdFreeMedia(channel, ch, wanted) {
      const backup = ch.backup;
      if (!backup || backup.resolution !== wanted.resolution) {
        ch.backup = null;
        ch.candidate = null;
        return tryBackup(channel, ch, wanted);
      }
      if (
        !ch.candidate &&
        backup.height > 0 &&
        backup.height < wanted.height &&
        Date.now() >= ch.nextUpgradeAt &&
        isUpgradeWorthIt(ch)
      ) {
        searchUpgrade(channel, ch, wanted);
      }
      const breakId = ch.breakId;
      const reading = readAdFree(backup.uri, READ_TIMEOUT_MS).then(
        (media) => ({ media }),
        (error) => ({ error })
      );
      return Promise.all([reading, checkCandidate(ch)]).then(
        ([current, better]) => {
          if (better && ch.backup === backup && ch.candidate === better) {
            ch.candidate = null;
            return useBackup(
              channel,
              ch,
              wanted,
              better.playerType,
              better.result,
              true,
              breakId
            );
          }
          const warm = ch.warm && ch.warm.uri === backup.uri ? ch.warm : null;
          if (current.media) {
            backup.lastMedia = current.media;
            backup.errors = 0;
            if (warm) {
              warm.readAt = Date.now();
              setWarmClean(warm, true);
            }
            return {
              media: current.media,
              uri: backup.uri,
              playerType: backup.playerType
            };
          }
          // One failed read is not a backup with ads: its last playlist
          // once more, and the player asks again.
          if (!current.error.ads && ch.backup === backup && backup.errors < 1) {
            backup.errors++;
            return {
              media: backup.lastMedia,
              uri: backup.uri,
              playerType: backup.playerType
            };
          }
          if (ch.backup === backup) {
            log(
              'respaldo ' +
                backup.playerType +
                ' deja de servir: ' +
                current.error.message
            );
            ch.failed[backup.playerType] = Date.now();
            ch.dropped[backup.playerType] = true;
            if (warm) setWarmClean(warm, false);
            ch.backup = null;
            ch.candidate = null;
          }
          return tryBackup(channel, ch, wanted);
        }
      );
    }

    // With nothing to show and no playlist to repeat (the channel is just
    // opening with an ad everywhere), the player's request waits, looking
    // again every HOLD_STEP_MS. One wait per playlist: the player gives up
    // on a request after 10 s and asks again, and each of its retries joins
    // the wait already going on.
    function holdRequest(key, url, stripped) {
      if (holds[key]) return holds[key];
      const since = Date.now();
      function step() {
        return delay(HOLD_STEP_MS).then(() => {
          if (Date.now() - since >= holdMs) return serve(key, url, stripped);
          return withTimeout(fetchText(url), BACKUP_TIMEOUT_MS)
            .then(
              (fresh) => processPoll(url, fresh, true),
              // A failed read doesn't end the wait.
              () => null
            )
            .then((out) => (out === null ? step() : out));
        });
      }
      const finish = (out) => {
        delete holds[key];
        return out;
      };
      holds[key] = step().then(finish, (error) => {
        finish(null);
        throw error;
      });
      return holds[key];
    }

    // Returns a Promise of the (possibly replaced) media playlist text.
    function processMediaPlaylist(url, text) {
      return processPoll(url, text, false);
    }

    // held: asked from holdRequest, which gets null while there is still
    // nothing to show.
    function processPoll(url, text, held) {
      if (typeof text !== 'string' || !isEnabled()) {
        return Promise.resolve(text);
      }
      const key = stripQuery(url);
      const info = variantsByUrl[key];
      const ch = info ? getChannel(info.channel) : null;
      const adFree = adFreeText(text);
      const ads = adFree === null;
      if (ch) ch.lastPollAt = Date.now();
      if (!seenMedia[key]) {
        seenMedia[key] = true;
        log(
          'media ' +
            (info ? info.channel + ' ' + info.resolution : 'desconocida') +
            (ads ? ' [ADS]' : '')
        );
      }

      if (ch && ch.lastRequested !== info.resolution) {
        if (ch.lastRequested) {
          log(
            'el reproductor cambia de calidad: ' +
              ch.lastRequested +
              ' -> ' +
              info.resolution
          );
        }
        ch.lastRequested = info.resolution;
      }

      if (!ads) {
        if (ch) {
          if (ch.inAd) endBreak(ch, info.channel, false);
          keepWarm(info.channel, ch, info);
        }
        return Promise.resolve(serve(key, url, adFree));
      }

      if (!info || !ch) {
        return Promise.resolve(serve(key, url, stripAds(text)));
      }

      if (!ch.inAd) startBreak(ch, info.channel, text);
      const breakId = ch.breakId;

      return getAdFreeMedia(info.channel, ch, info)
        .then((served) => {
          // An answer that comes when its break is already over tells nothing.
          const current = ch.inAd && ch.breakId === breakId;
          if (served) {
            if (current) {
              onEvent({
                type: 'adSkipped',
                channel: info.channel,
                playerType: served.playerType
              });
            }
            return serve(key, served.uri, served.media);
          }
          if (current) onEvent({ type: 'adStripped', channel: info.channel });
          const stripped = stripAds(text);
          // Its live segments, or else the playlist the player already has,
          // once more (see the stitcher): it just asks again.
          if (stripped.indexOf('#EXTINF:') !== -1 || stitcher.has(key)) {
            return serve(key, url, stripped);
          }
          if (held) return null;
          return holdMs > 0
            ? holdRequest(key, url, stripped)
            : serve(key, url, stripped);
        })
        .catch(() => (held ? null : serve(key, url, stripAds(text))));
    }

    function serve(key, sourceUrl, text) {
      try {
        const result = stitcher.stitch(key, sourceUrl, text);
        if (result.switched) log('empalme sin cortes al cambiar de fuente');
        return result.text;
      } catch (e) {
        log('ERROR empalme: ' + (e && e.message));
        return text;
      }
    }

    // The master playlist URL to really ask for: without the client's size
    // cap when the chosen quality allows more than 1080p. null = unchanged.
    function rewriteMasterUrl(url) {
      if (!isLiveMasterUrl(url) || !isQualityLockEnabled()) return null;
      const maxHeight = getMaxHeight();
      if (maxHeight > 0 && maxHeight <= 1080) return null;
      const out = withoutSizeCap(url);
      return out === url ? null : out;
    }

    // Records the variants (for ad skipping) and returns the master playlist
    // the player should get: unchanged, or reduced to the best quality.
    function processMasterPlaylist(usherUrl, text) {
      onMasterPlaylist(usherUrl, text);
      if (typeof text !== 'string' || !isQualityLockEnabled()) return text;
      const locked = lockBestVariant(text, getMaxHeight());
      if (locked.best && locked.text !== text) {
        log(
          'calidad fijada en ' +
            locked.best.resolution +
            (locked.best.frameRate
              ? ' ' + Math.round(locked.best.frameRate) + 'fps'
              : '')
        );
      }
      return locked.text;
    }

    return {
      log,
      processMasterPlaylist,
      rewriteMasterUrl,
      lockBestVariant,
      rewriteTokenRequest,
      setGqlHeaders,
      onMasterPlaylist,
      processMediaPlaylist,
      isLiveMasterUrl,
      isLiveMediaUrl,
      hasAds,
      stripAds
    };
  }

  root.__tafCreateAdSkipper = createAdSkipper;
})(typeof self !== 'undefined' ? self : globalThis);
