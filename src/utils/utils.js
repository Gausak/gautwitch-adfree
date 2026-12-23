/** Twitch pages that look like `/<name>` but are not channels. */
const NON_CHANNEL_PAGES = new Set([
  'search',
  'directory',
  'following',
  'login',
  'logout',
  'signup',
  'settings',
  'videos',
  'subscriptions',
  'inventory',
  'wallet',
  'drops',
  'downloads',
  'activate'
]);

export function getAuthToken() {
  const match = document.cookie.match(/auth-token=([^;]+)/);
  return match ? `OAuth ${match[1]}` : undefined;
}

/** The `<name>` of a `https://*.twitch.tv/<name>` URL, or null. */
export function getTwitchUsername(url) {
  const match = url.match(/^https?:\/\/([a-z0-9.-]+\.)?twitch\.tv\/(\w+)\/?$/i);
  return match ? match[2] : null;
}

/** The channel of the page being shown (lower case), or null on a menu. */
export function currentChannel() {
  const name = getTwitchUsername(window.location.href);
  return name && isChannelName(name) ? name.toLowerCase() : null;
}

/** True while some <video> on the page is really playing. */
export function isAnyVideoPlaying() {
  return Array.from(document.querySelectorAll('video')).some(
    (v) => !v.paused && v.readyState > 2
  );
}

export function isChannelName(name) {
  return !!name && !NON_CHANNEL_PAGES.has(name.toLowerCase());
}
