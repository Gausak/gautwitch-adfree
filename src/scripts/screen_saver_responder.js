// This script prevents the screen saver from activating while a video is playing.
// Source: https://blog.illixion.com/2022/10/webos-prevent-screensaver/
// Source: https://github.com/webosbrew/apps-repo/issues/60#issuecomment-1133907357

import { APP_ID } from '../constants/global.constants.js';

function registerScreenSaver() {
  if (window.__tafScreenSaver) return;

  // webOS can retain the previous document's client name after navigation.
  // Keep both native bridges alive for the lifetime of this document.
  const state = (window.__tafScreenSaver = {
    clientName: `${APP_ID}.${Date.now().toString(36)}`,
    subscription: new window.WebOSServiceBridge(),
    response: new window.WebOSServiceBridge()
  });
  state.response.onservicecallback = () => {};

  state.subscription.onservicecallback = (msg) => {
    let message;
    try {
      message = JSON.parse(msg);
    } catch {
      return;
    }
    // webOS 4.x sends { returnValue, timestamp, instantBoot }, without state.
    // The initial subscription acknowledgement has no timestamp.
    if (
      message?.returnValue === false ||
      message?.timestamp == null ||
      document.hidden
    ) {
      return;
    }

    const playing = Array.from(document.querySelectorAll('video')).some(
      (video) => !video.paused && !video.ended && video.readyState >= 2
    );
    if (!playing) return;

    // Do not reuse the subscribing bridge for one-shot responses.
    state.response.call(
      'luna://com.webos.service.tvpower/power/responseScreenSaverRequest',
      JSON.stringify({
        clientName: state.clientName,
        ack: false,
        timestamp: message.timestamp
      })
    );
  };

  state.subscription.call(
    'luna://com.webos.service.tvpower/power/registerScreenSaverRequest',
    JSON.stringify({
      subscribe: true,
      clientName: state.clientName
    })
  );

  window.addEventListener('unload', () => {
    state.subscription.cancel();
    state.response.cancel();
  });
}

// Only webOS has the service bridge (not a desktop browser or test page).
if (typeof window.WebOSServiceBridge === 'function') {
  registerScreenSaver();
}
