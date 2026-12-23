import { readFileSync } from 'node:fs';

export function readScript(name) {
  return readFileSync(
    new URL(`../../src/scripts/${name}`, import.meta.url),
    'utf8'
  );
}

/**
 * Evaluates ad_skip_core.js the way the player Worker does (plain script text,
 * not a module) and returns its factory without touching the real globals.
 */
export function loadAdSkipCore() {
  const scope = {};
  new Function('self', readScript('ad_skip_core.js'))(scope);
  return scope.__tafCreateAdSkipper;
}

export function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(body),
    json: () => Promise.resolve(JSON.parse(body))
  };
}

export const rejectingFetch = () => Promise.reject(new Error('offline'));
