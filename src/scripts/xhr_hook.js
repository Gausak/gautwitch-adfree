// The LG TV client (lg.tv.twitch.tv) plays through Twitch's "Pulsar" hls.js
// player, which may load playlists with XMLHttpRequest on the main thread.
// XMLHttpRequest.prototype is patched (not window.XMLHttpRequest) so requests
// made through constructor references captured before this ran are covered.

import { buildFakeVodPlaylist, vodIdFromUsherUrl } from './vod_playlist.js';

const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';

function respondWith(xhr, status, body, contentType) {
  Object.defineProperties(xhr, {
    readyState: { value: 4, configurable: true },
    status: { value: status, configurable: true },
    statusText: { value: 'OK', configurable: true },
    responseText: { value: body, configurable: true },
    response: { value: body, configurable: true },
    responseURL: { value: xhr._tafUrl, configurable: true }
  });

  xhr.getResponseHeader = (name) =>
    name.toLowerCase() === 'content-type' ? contentType : null;
  xhr.getAllResponseHeaders = () => `content-type: ${contentType}\r\n`;

  queueMicrotask(() => {
    xhr.dispatchEvent(new Event('readystatechange'));
    xhr.dispatchEvent(new Event('load'));
    xhr.dispatchEvent(new Event('loadend'));
  });
}

function failSilently(xhr) {
  queueMicrotask(() => {
    xhr.dispatchEvent(new Event('error'));
    xhr.dispatchEvent(new Event('loadend'));
  });
}

/**
 * Answers `xhr` with the playlist `makeBody` builds from the network copy of
 * `url`; any failure hands the request back to the real XMLHttpRequest.
 */
function servePlaylist(xhr, url, nativeFetch, makeBody, fallback, kind) {
  nativeFetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response
        .text()
        .then(makeBody)
        .then((body) => {
          respondWith(xhr, kind.status || response.status, body, PLAYLIST_TYPE);
        });
    })
    .catch((err) => {
      console.warn(`[TAF] Failed to process ${kind.name}`, err);
      fallback();
    });
}

const MASTER = { name: 'master playlist' };
const MEDIA = { name: 'live media playlist', status: 200 };

/**
 * @param {object} deps
 * @param {object} deps.adSkipper Instance from ad_skip_core.js.
 * @param {typeof fetch} deps.nativeFetch The page's own fetch.
 * @param {(headers: Record<string, string>) => void} deps.onGqlHeaders
 */
export function installXhrHook({ adSkipper, nativeFetch, onGqlHeaders }) {
  const proto = XMLHttpRequest.prototype;
  const origOpen = proto.open;
  const origSend = proto.send;
  const origSetRequestHeader = proto.setRequestHeader;

  proto.open = function (method, url, ...rest) {
    this._tafUrl = url instanceof URL ? url.href : url;
    return origOpen.call(this, method, url, ...rest);
  };

  proto.setRequestHeader = function (name, value) {
    try {
      if (
        typeof this._tafUrl === 'string' &&
        this._tafUrl.includes('gql.twitch.tv')
      ) {
        onGqlHeaders({ [name]: value });
      }
    } catch {
      /* ignore */
    }
    return origSetRequestHeader.call(this, name, value);
  };

  proto.send = function (body) {
    const xhr = this;
    const url = xhr._tafUrl;
    const nativeSend = (b = body) => origSend.call(xhr, b);

    if (typeof url !== 'string') {
      return nativeSend();
    }

    if (url.includes('gql.twitch.tv')) {
      const rewritten = adSkipper.rewriteTokenRequest(body);
      return nativeSend(rewritten || body);
    }

    if (url.includes('ingest.sentry.io')) {
      failSilently(xhr);
      return;
    }

    if (adSkipper.isLiveMasterUrl(url)) {
      const masterUrl =
        (adSkipper.rewriteMasterUrl && adSkipper.rewriteMasterUrl(url)) || url;
      servePlaylist(
        xhr,
        masterUrl,
        nativeFetch,
        (text) => adSkipper.processMasterPlaylist(masterUrl, text),
        () => nativeSend(),
        MASTER
      );
      return;
    }

    if (adSkipper.isLiveMediaUrl(url)) {
      servePlaylist(
        xhr,
        url,
        nativeFetch,
        (text) => adSkipper.processMediaPlaylist(url, text),
        () => nativeSend(),
        MEDIA
      );
      return;
    }

    if (url.includes('cloudfront') && url.includes('.m3u8')) {
      nativeFetch(url)
        .then((response) => response.text())
        .then((playlist) => {
          respondWith(
            xhr,
            200,
            playlist.replace(/-unmuted/g, '-muted'),
            PLAYLIST_TYPE
          );
        })
        .catch((err) => {
          console.warn('[TAF] Failed to patch muted playlist', err);
          nativeSend();
        });
      return;
    }

    const vodId = vodIdFromUsherUrl(url);
    if (vodId) {
      buildFakeVodPlaylist(vodId, nativeFetch)
        .then((playlist) => {
          if (playlist) {
            respondWith(xhr, 200, playlist, PLAYLIST_TYPE);
          } else {
            nativeSend();
          }
        })
        .catch((err) => {
          console.warn('[TAF] Failed to build fake VOD playlist', err);
          nativeSend();
        });
      return;
    }

    return nativeSend();
  };
}
