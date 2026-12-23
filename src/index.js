import { getLaunchChannel } from './launch_params.js';

const TWITCH_URL = 'https://lg.tv.twitch.tv/';

// Open a channel directly:
//   luna-send -n 1 -f luna://com.webos.applicationManager/launch '{"id":"io.github.gausak.gautwitchadfree","params":{"channel":"CHANNEL_NAME"}}'
//   npm run launch -- -p '{"channel":"CHANNEL_NAME"}'
// replace(): this launcher page stays out of the history, so going back from
// Twitch's first page doesn't load it (and Twitch) again.
const system = window.webOSSystem;
window.location.replace(
  TWITCH_URL +
    getLaunchChannel(system && system.launchParams, window.location.search)
);
