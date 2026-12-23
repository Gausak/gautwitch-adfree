// Twitch's web player (Amazon IVS) runs in a Web Worker whose code arrives as
// a blob URL. The hook rebuilds that script with the ad-skipping core and
// patch_amazon_worker.js in front of it, so the playlists fetched inside the
// worker are handled too.

import { msg } from '../i18n/index.js';

/** An old patched blob URL is only revoked once workers had time to load it. */
const BLOB_REVOKE_DELAY_MS = 60000;

/**
 * @param {object} parts
 * @param {string} parts.coreSource Text of ad_skip_core.js.
 * @param {string} parts.patchSource Text of patch_amazon_worker.js.
 * @param {{ lockBestQuality: boolean, maxHeight: number }} parts.settings
 * @param {string} parts.workerSource The original worker script.
 */
export function buildPatchedWorkerSource({
  coreSource,
  patchSource,
  settings,
  workerSource
}) {
  return `self.__tafSettings = ${JSON.stringify(settings)};
try { (function () { ${coreSource}
}).call(self); } catch (e) { console.warn('[TAF] core', e); }
try { (function () { ${patchSource}
}).call(self); } catch (e) { console.warn('[TAF] worker patch', e); }
${workerSource}`;
}

/** Synchronously reads a worker script (blob/same-origin URL), like vaft. */
export function readWorkerScript(url) {
  const req = new XMLHttpRequest();
  req.open('GET', url, false);
  req.overrideMimeType('text/javascript');
  req.send();
  return req.status === 0 || req.status === 200 ? req.responseText : '';
}

/**
 * @param {object} deps
 * @param {typeof Worker} deps.OriginalWorker
 * @param {string} deps.coreSource
 * @param {string} deps.patchSource
 * @param {() => { lockBestQuality: boolean, maxHeight: number }} deps.getSettings
 * @param {() => Record<string, string>} deps.getGqlHeaders
 * @param {(event: object) => void} deps.onAdEvent
 * @param {(count: number) => void} [deps.onPatched] Called with the number
 *   of workers patched so far.
 * @param {(text: string) => void} deps.log
 * @param {(url: string) => string} [deps.readScript]
 */
export function createWorkerHook({
  OriginalWorker,
  coreSource,
  patchSource,
  getSettings,
  getGqlHeaders,
  onAdEvent,
  onPatched = () => {},
  log,
  readScript = readWorkerScript
}) {
  const workers = new Set();
  let created = 0;
  let cached = { source: '', url: '' };

  function patchedScriptUrl(scriptUrl) {
    const workerSource = readScript(String(scriptUrl).replace(/'/g, '%27'));
    if (!workerSource) return null;
    const source = buildPatchedWorkerSource({
      coreSource,
      patchSource,
      settings: getSettings(),
      workerSource
    });
    if (source !== cached.source) {
      const previous = cached.url;
      cached = {
        source,
        url: URL.createObjectURL(new Blob([source]))
      };
      if (previous) {
        setTimeout(() => URL.revokeObjectURL(previous), BLOB_REVOKE_DELAY_MS);
      }
    }
    return cached.url;
  }

  class Worker extends OriginalWorker {
    constructor(scriptUrl, options) {
      let url = null;
      try {
        url = patchedScriptUrl(scriptUrl);
      } catch (e) {
        log(msg('error.worker', { error: e && e.message }));
      }
      super(url || scriptUrl, options);
      if (!url) return;

      this.addEventListener('message', (e) => {
        const data = e.data;
        if (data && data.tafType === 'tafAdEvent') {
          e.stopImmediatePropagation();
          onAdEvent(data.event);
        }
      });

      workers.add(this);
      created++;
      onPatched(created);
      log(msg('log.workerPatched'));
      const headers = getGqlHeaders();
      if (Object.keys(headers).length > 0) {
        this.postMessage({ tafType: 'tafGqlHeaders', headers });
      }
    }

    terminate() {
      workers.delete(this);
      return super.terminate();
    }
  }

  function broadcast(message) {
    for (const worker of workers) {
      try {
        worker.postMessage(message);
      } catch {
        workers.delete(worker);
      }
    }
  }

  return { Worker, broadcast };
}
