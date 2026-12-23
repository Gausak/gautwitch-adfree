// Installs the network hooks that skip ads: window.fetch, XMLHttpRequest and
// Worker. This module must not depend on the UI, so ad skipping keeps working
// even if the interface fails to start.

import { configAddChangeListener, configRead } from '../config.js';
import {
  QUALITY,
  QUALITY_AUTO,
  qualityMaxHeight
} from '../constants/config.constants.js';
import { msg } from '../i18n/index.js';
import './ad_skip_core.js';
import adSkipCoreSrc from './ad_skip_core.js?raw';
import patchAmazonWorkerSrc from './patch_amazon_worker.js?raw';
import { diagAdEvent, diagLog, initStallWatch } from './diagnostics.js';
import { createFetchHook } from './fetch_hook.js';
import { createWorkerHook } from './worker_hook.js';
import { installXhrHook } from './xhr_hook.js';

const passthroughSkipper = {
  log: () => {},
  rewriteTokenRequest: () => null,
  setGqlHeaders: () => {},
  onMasterPlaylist: () => {},
  processMasterPlaylist: (_url, text) => text,
  processMediaPlaylist: (_url, text) => Promise.resolve(text),
  isLiveMasterUrl: () => false,
  isLiveMediaUrl: () => false
};

function createSkipper(options) {
  try {
    if (typeof window.__tafCreateAdSkipper !== 'function') {
      diagLog(msg('error.core', { error: msg('error.coreMissing') }));
      return passthroughSkipper;
    }
    return window.__tafCreateAdSkipper(options);
  } catch (e) {
    diagLog(msg('error.core', { error: e && e.message }));
    return passthroughSkipper;
  }
}

function isQualityLockEnabled() {
  return configRead(QUALITY) !== QUALITY_AUTO;
}

function getMaxHeight() {
  return qualityMaxHeight(configRead(QUALITY));
}

function qualitySettings() {
  return {
    lockBestQuality: isQualityLockEnabled(),
    maxHeight: getMaxHeight()
  };
}

const originalFetch = window.fetch.bind(window);

const adSkipper = createSkipper({
  fetch: (url, init) => originalFetch(url, init),
  isQualityLockEnabled,
  getMaxHeight,
  onEvent: diagAdEvent,
  source: 'main'
});

const gqlHeaders = {};
let workerHook = null;

function broadcastToWorkers(message) {
  if (workerHook) workerHook.broadcast(message);
}

// Twitch's own GraphQL headers (Authorization, Client-Integrity...) are
// reused for the backup playback token requests.
function rememberGqlHeaders(headers) {
  let changed = false;
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (gqlHeaders[lower] !== headers[key]) {
      gqlHeaders[lower] = headers[key];
      changed = true;
    }
  }
  if (!changed) return;
  adSkipper.setGqlHeaders(gqlHeaders);
  broadcastToWorkers({ tafType: 'tafGqlHeaders', headers: gqlHeaders });
}

// Twitch's client wraps fetch and XHR again on top of ours; requests that
// go through our hooks prove they still work (see hookProblems()).
const hookState = { workers: 0, fetchUsed: false, xhrUsed: false };
window.__tafHookState = hookState;

const fetchHook = createFetchHook({
  originalFetch,
  adSkipper,
  onGqlHeaders: rememberGqlHeaders
});
window.fetch = function fetch(input, init) {
  hookState.fetchUsed = true;
  return fetchHook.call(this, input, init);
};
hookState.fetch = window.fetch;

try {
  installXhrHook({
    adSkipper,
    nativeFetch: originalFetch,
    onGqlHeaders: rememberGqlHeaders
  });
  const patchedSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function send(...args) {
    hookState.xhrUsed = true;
    return patchedSend.apply(this, args);
  };
  hookState.xhrSend = XMLHttpRequest.prototype.send;
} catch (e) {
  diagLog(msg('error.hook', { name: 'XHR', error: e && e.message }));
}

try {
  workerHook = createWorkerHook({
    OriginalWorker: window.Worker,
    coreSource: adSkipCoreSrc,
    patchSource: patchAmazonWorkerSrc,
    getSettings: qualitySettings,
    getGqlHeaders: () => gqlHeaders,
    onAdEvent: diagAdEvent,
    onPatched: (count) => {
      hookState.workers = count;
    },
    log: diagLog
  });
  window.Worker = workerHook.Worker;
  hookState.worker = window.Worker;
} catch (e) {
  diagLog(msg('error.hook', { name: 'Worker', error: e && e.message }));
}

configAddChangeListener(QUALITY, () => {
  broadcastToWorkers({ tafType: 'tafSettings', ...qualitySettings() });
});

initStallWatch();
