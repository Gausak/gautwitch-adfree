const PLAYLIST_HEADERS = { 'Content-Type': 'application/vnd.apple.mpegurl' };

export function headersToObject(headers) {
  const result = {};
  if (!headers) return result;
  if (typeof headers.forEach === 'function' && !Array.isArray(headers)) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const pair of headers) result[pair[0]] = pair[1];
  } else {
    Object.assign(result, headers);
  }
  return result;
}

function requestUrl(input) {
  if (typeof input === 'string') return input;
  if (input && typeof input.url === 'string') return input.url;
  return '';
}

/**
 * Builds the window.fetch replacement used on the main thread: it lets the
 * ad-skipping core rewrite Twitch's playback token requests and process the
 * live HLS playlists the TV player ("Pulsar", hls.js) loads with fetch.
 * @param {object} deps
 * @param {typeof fetch} deps.originalFetch The page's own fetch.
 * @param {object} deps.adSkipper Instance from ad_skip_core.js.
 * @param {(headers: Record<string, string>) => void} deps.onGqlHeaders
 */
export function createFetchHook({ originalFetch, adSkipper, onGqlHeaders }) {
  function rewriteGqlRequest(input, init) {
    if (init && typeof init.body === 'string') {
      const body = adSkipper.rewriteTokenRequest(init.body);
      return Promise.resolve([input, body ? { ...init, body } : init]);
    }
    if (input instanceof Request && (!init || init.body === undefined)) {
      return input
        .clone()
        .text()
        .then((text) => {
          const body = adSkipper.rewriteTokenRequest(text);
          return body ? [new Request(input, { body }), init] : [input, init];
        })
        .catch(() => [input, init]);
    }
    return Promise.resolve([input, init]);
  }

  function replaceBody(response, makeBody, status) {
    if (!response.ok) return response;
    return response
      .clone()
      .text()
      .then(makeBody)
      .then(
        (body) =>
          new Response(body, {
            status: status === undefined ? response.status : status,
            headers: PLAYLIST_HEADERS
          })
      )
      .catch(() => response);
  }

  return function fetch(input, init) {
    const url = requestUrl(input);

    if (url.includes('gql.twitch.tv')) {
      try {
        onGqlHeaders(
          headersToObject(
            (init && init.headers) ||
              (input instanceof Request && input.headers)
          )
        );
      } catch {
        /* ignore */
      }
      return rewriteGqlRequest(input, init).then(([newInput, newInit]) =>
        originalFetch(newInput, newInit)
      );
    }

    if (adSkipper.isLiveMasterUrl(url)) {
      const wider = adSkipper.rewriteMasterUrl
        ? adSkipper.rewriteMasterUrl(url)
        : null;
      let request = input;
      if (wider) {
        request = typeof input === 'string' ? wider : new Request(wider, input);
      }
      const masterUrl = wider || url;
      return originalFetch(request, init).then((response) =>
        replaceBody(response, (text) =>
          adSkipper.processMasterPlaylist(masterUrl, text)
        )
      );
    }

    if (adSkipper.isLiveMediaUrl(url)) {
      return originalFetch(input, init).then((response) =>
        replaceBody(
          response,
          (text) => adSkipper.processMediaPlaylist(url, text),
          200
        )
      );
    }

    return originalFetch(input, init);
  };
}
