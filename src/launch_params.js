/**
 * The channel to open at launch: `params.channel` from the webOS launch
 * parameters (an object or a JSON string, depending on the webOS version),
 * else `?channel=` in the page URL. Empty string for the home page.
 * @param {unknown} launchParams `webOSSystem.launchParams`
 * @param {string} search `location.search`
 */
export function getLaunchChannel(launchParams, search) {
  let params = launchParams;
  if (typeof params === 'string') {
    try {
      params = JSON.parse(params);
    } catch {
      params = null;
    }
  }
  if (params && typeof params === 'object' && params.channel) {
    return String(params.channel);
  }
  return new URLSearchParams(search || '').get('channel') || '';
}
