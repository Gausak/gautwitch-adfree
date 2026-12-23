// Keeps a live channel watchable without touching the remote:
// - Raids: the TV client doesn't follow them (the stream just ends), so the
//   channel's public `raid` topic is watched on Twitch's real-time socket
//   (Hermes) and the app moves to the raided channel.
// - Reconnection: when the channel's stream comes back (`stream-up`) or the
//   video stays stuck loading, the channel is loaded again.
// - Catching up: after a long pause the video can lag behind the live edge;
//   it jumps back to it (setting "Volver al directo").

import { configRead } from '../config.js';
import {
  AFTER_STREAM,
  CATCH_UP_LIVE,
  CATCH_UP_OFF
} from '../constants/config.constants.js';
import { currentChannel, getAuthToken, isChannelName } from '../utils/utils.js';
import { LIVE_TEXTS, VIEWER_TEXTS } from '../constants/twitch_texts.js';
import { msg } from '../i18n/index.js';
import { diagLog, adBreakEndsInMs, isAdBreakActive } from './diagnostics.js';

const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const HERMES_URL = `wss://hermes.twitch.tv/v1?clientId=${CLIENT_ID}`;
const GQL_URL = 'https://gql.twitch.tv/gql';
const LOGIN_PATTERN = /^\w{1,25}$/;

const CHECK_MS = 2000;
/** Hermes reconnection delays (it is only open on a channel page). */
const RECONNECT_MS = [2000, 5000, 15000, 30000, 60000];
/** Without a message for longer than Hermes' own keepalive plus this, the
 * socket is dead (typically after the TV was on standby). */
const SOCKET_GRACE_MS = 30000;
/** After stream-up, the client gets this long to start playing by itself. */
const STREAM_UP_GRACE_MS = 8000;
/** Loading longer than this reloads the channel. */
const STUCK_MS = 25000;
/** During an ad break (stripped ads also wait) it gets longer: as long as
 * Twitch says the break lasts, since a reload would only start the ads again. */
const STUCK_IN_AD_MS = 60000;
const AFTER_BREAK_MS = 20000;
const MAX_STUCK_IN_AD_MS = 270000;
/** At most this many automatic reloads per window. */
const RELOAD_LIMIT = 3;
const RELOAD_WINDOW_MS = 300000;
/** Live latency samples taken once playback settles. */
const LATENCY_SAMPLES = 4;
/** No second catch-up jump within this long. */
const CATCH_UP_COOLDOWN_MS = 20000;

let channel = null;
let channelId = null;
let socket = null;
/** When the open socket counts as dead (each message puts it off). */
let socketDeadline = 0;
let keepaliveMs = 15000;
let reconnectTimer = null;
let reconnectAttempt = 0;
let raidTimer = null;
let streamUpTimer = null;
/** Running after stream-down: then on to another followed channel. */
let streamEndTimer = null;
/** An ended stream may only be a short disconnection: wait this long. */
const STREAM_END_WAIT_MS = 30000;
/** How long the Following page gets to list the live channels. */
const FOLLOWING_WAIT_MS = 12000;
const anyOf = (texts) =>
  texts.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/** A card with its viewer count: "1,2 K viewers", "시청자 25명". */
const VIEWERS = new RegExp(
  `\\d\\D{0,12}(?:${anyOf(VIEWER_TEXTS)})|(?:${anyOf(VIEWER_TEXTS)})\\D{0,3}\\d`,
  'i'
);
/** In capitals: "En directo por última vez" is a channel that is not live. */
const LIVE_MARK = new RegExp(
  `(?:^|\\P{L})(?:${anyOf(LIVE_TEXTS)})(?!\\p{L})`,
  'u'
);
/** Set by stream-down: an ended stream is not a stuck video. */
let streamDown = false;
/** sessionStorage: the count must survive the reloads it limits. */
const RELOADS_KEY = 'taf-reloads';

// #region Helpers
function mainVideo() {
  const videos = Array.from(document.querySelectorAll('video'));
  return videos.find((v) => !v.paused) || videos[0] || null;
}

function isPlaying() {
  const v = mainVideo();
  return !!v && !v.paused && v.readyState > 2;
}

/** Soft navigation through the client's own (Next.js) router. */
function goToChannel(login) {
  const router = window.next && window.next.router;
  if (router && typeof router.push === 'function') {
    router.push(`/${login}`).catch(() => {
      window.location.assign(`/${login}`);
    });
  } else {
    window.location.assign(`/${login}`);
  }
}

/**
 * The first live channel on Twitch's own "Siguiendo" page other than `from`.
 * (Twitch rejects querying the followed live channels from outside its own
 * pages, so the client's page is used.)
 */
export function pickFollowedLive(links, from) {
  for (const a of links) {
    const login = (a.getAttribute('href') || '').slice(1).toLowerCase();
    if (!LOGIN_PATTERN.test(login) || login === from) continue;
    if (!isChannelName(login)) continue;
    const text = a.textContent || '';
    if (VIEWERS.test(text) || LIVE_MARK.test(text)) return login;
  }
  return null;
}

function goToNextFollowed(from) {
  const router = window.next && window.next.router;
  if (!router || typeof router.push !== 'function' || !getAuthToken()) return;
  router.push('/following');
  const started = Date.now();
  const timer = setInterval(() => {
    if (window.location.pathname !== '/following') {
      clearInterval(timer);
      return;
    }
    const next = pickFollowedLive(
      Array.from(document.querySelectorAll('main a[href]')),
      from
    );
    if (next) {
      clearInterval(timer);
      diagLog(msg('log.endedNext', { from, to: next }));
      goToChannel(next);
    } else if (Date.now() - started > FOLLOWING_WAIT_MS) {
      clearInterval(timer);
      diagLog(msg('log.endedNone', { from }));
    }
  }, 500);
}

function reloadChannel(reason) {
  const now = Date.now();
  let reloads;
  try {
    reloads = JSON.parse(window.sessionStorage.getItem(RELOADS_KEY) || '[]');
  } catch {
    reloads = [];
  }
  reloads = (Array.isArray(reloads) ? reloads : []).filter(
    (t) => now - t < RELOAD_WINDOW_MS
  );
  if (reloads.length >= RELOAD_LIMIT) {
    diagLog(msg('log.noReload', { max: RELOAD_LIMIT, why: reason }));
    return;
  }
  reloads.push(now);
  try {
    window.sessionStorage.setItem(RELOADS_KEY, JSON.stringify(reloads));
  } catch {
    /* storage not available: reload anyway */
  }
  diagLog(msg('log.reload', { channel, why: reason }));
  window.location.reload();
}
// #endregion

// #region Hermes (raids and stream up/down)
function onPubsub(topic, message) {
  if (!message || !channel) return;
  if (topic.startsWith('raid.') && message.type === 'raid_go_v2') {
    const target = String((message.raid && message.raid.target_login) || '');
    if (!LOGIN_PATTERN.test(target)) return;
    const from = channel;
    diagLog(msg('log.raid', { from, to: target }));
    clearTimeout(raidTimer);
    clearTimeout(streamEndTimer);
    // A moment so the raid lands first (Twitch spreads viewers over seconds).
    raidTimer = setTimeout(() => {
      if (currentChannel() === from) goToChannel(target.toLowerCase());
    }, 1500);
  } else if (topic.startsWith('video-playback-by-id.')) {
    if (message.type === 'stream-down') {
      streamDown = true;
      diagLog(msg('log.streamDown', { channel }));
      const from = channel;
      clearTimeout(streamEndTimer);
      streamEndTimer = setTimeout(() => {
        if (
          configRead(AFTER_STREAM) &&
          currentChannel() === from &&
          streamDown &&
          !isPlaying()
        ) {
          goToNextFollowed(from);
        }
      }, STREAM_END_WAIT_MS);
    } else if (message.type === 'stream-up') {
      streamDown = false;
      clearTimeout(streamEndTimer);
      clearTimeout(streamUpTimer);
      streamUpTimer = setTimeout(() => {
        if (currentChannel() === channel && !isPlaying()) {
          reloadChannel(msg('log.streamBack'));
        }
      }, STREAM_UP_GRACE_MS);
    }
  }
}

function closeSocket() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (socket) {
    const old = socket;
    socket = null;
    try {
      old.close();
    } catch {
      /* already closed */
    }
  }
}

function openSocket() {
  if (!channelId || socket) return;
  const topics = {
    r: `raid.${channelId}`,
    v: `video-playback-by-id.${channelId}`
  };
  let ws;
  try {
    ws = new WebSocket(HERMES_URL);
  } catch {
    return;
  }
  socket = ws;
  const alive = () => {
    if (socket === ws) {
      socketDeadline = Date.now() + keepaliveMs + SOCKET_GRACE_MS;
    }
  };
  alive();
  ws.onmessage = (e) => {
    alive();
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (msg.type === 'welcome') {
      reconnectAttempt = 0;
      const seconds = Number(msg.welcome && msg.welcome.keepaliveSec);
      if (seconds > 0) keepaliveMs = seconds * 1000;
      for (const id of Object.keys(topics)) {
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            id: `taf-${id}-${Date.now()}`,
            subscribe: { id, type: 'pubsub', pubsub: { topic: topics[id] } },
            timestamp: new Date().toISOString()
          })
        );
      }
    } else if (msg.type === 'notification' && msg.notification) {
      const n = msg.notification;
      const topic = topics[n.subscription && n.subscription.id];
      if (!topic || n.type !== 'pubsub') return;
      try {
        onPubsub(topic, JSON.parse(n.pubsub));
      } catch {
        /* malformed */
      }
    } else if (msg.type === 'reconnect') {
      ws.close();
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    const delay =
      RECONNECT_MS[Math.min(reconnectAttempt++, RECONNECT_MS.length - 1)];
    reconnectTimer = setTimeout(openSocket, delay);
  };
}

function checkSocket() {
  if (!socket || Date.now() < socketDeadline) return;
  closeSocket();
  openSocket();
}

function lookUpChannelId(login) {
  return window
    .fetch(GQL_URL, {
      method: 'POST',
      headers: { 'Client-ID': CLIENT_ID },
      body: JSON.stringify({
        query: `query { user(login: ${JSON.stringify(login)}) { id } }`
      })
    })
    .then((r) => r.json())
    .then(
      (json) =>
        (json && json.data && json.data.user && json.data.user.id) || null
    )
    .catch(() => null);
}

/** Without the id there are no raids: it is asked for again if it fails. */
function findChannelId(login, attempt) {
  lookUpChannelId(login).then((id) => {
    if (channel !== login) return;
    if (id) {
      channelId = id;
      openSocket();
    } else if (attempt < RECONNECT_MS.length) {
      reconnectTimer = setTimeout(
        () => findChannelId(login, attempt + 1),
        RECONNECT_MS[attempt]
      );
    }
  });
}

function watchChannel(login) {
  closeSocket();
  channelId = null;
  reconnectAttempt = 0;
  if (login) findChannelId(login, 0);
}
// #endregion

// #region Stuck video and catching up with the live edge
let stuckSince = 0;
const latency = {
  samples: [],
  base: 0,
  video: null,
  played: false,
  lastJumpAt: 0
};

function resetLatency(video) {
  latency.samples = [];
  latency.base = 0;
  latency.video = video;
  latency.played = false;
}

function liveEdge(video) {
  const s = video.seekable;
  return s && s.length ? s.end(s.length - 1) : 0;
}

function catchUp(video) {
  const setting = configRead(CATCH_UP_LIVE);
  if (setting === CATCH_UP_OFF || video.paused || video.seeking) return;
  if (video.readyState < 3) return;
  const edge = liveEdge(video);
  if (!edge) return;
  const behind = edge - video.currentTime;

  // The player's normal distance to the edge, measured once it settles.
  if (latency.samples.length < LATENCY_SAMPLES) {
    latency.samples.push(behind);
    if (latency.samples.length === LATENCY_SAMPLES) {
      const sorted = latency.samples.slice().sort((a, b) => a - b);
      latency.base = sorted[Math.floor(sorted.length / 2)];
    }
    return;
  }

  const extra = behind - latency.base;
  if (extra < Number(setting)) return;
  if (Date.now() - latency.lastJumpAt < CATCH_UP_COOLDOWN_MS) return;
  latency.lastJumpAt = Date.now();
  video.currentTime = edge - latency.base;
  diagLog(msg('log.catchUp', { seconds: extra.toFixed(0) }));
}

/** One round of checks (exported for the tests). */
export function check() {
  const name = currentChannel();
  if (name !== channel) {
    channel = name;
    stuckSince = 0;
    streamDown = false;
    resetLatency(null);
    watchChannel(name);
  }
  if (!channel || document.hidden) return;
  checkSocket();

  const video = mainVideo();
  if (!video) return;
  if (video !== latency.video) resetLatency(video);

  if (!video.paused && video.readyState > 2) latency.played = true;
  // Only a video that was already playing can get stuck (not one still
  // starting, nor an offline channel).
  const loading = latency.played && !video.paused && video.readyState < 3;
  const inBreak = isAdBreakActive();
  const limit = inBreak ? STUCK_IN_AD_MS : STUCK_MS;
  const stuckFor = stuckSince ? Date.now() - stuckSince : 0;
  // Twitch says how long an ad break lasts: until it is over (and a little
  // more) a reload would only start the ads again.
  const breakGoesOn =
    inBreak &&
    adBreakEndsInMs(AFTER_BREAK_MS) > 0 &&
    stuckFor < MAX_STUCK_IN_AD_MS;
  if (!loading || streamDown) {
    stuckSince = 0;
  } else if (!stuckSince) {
    stuckSince = Date.now();
  } else if (stuckFor > limit && !breakGoesOn) {
    stuckSince = 0;
    reloadChannel(msg('log.stuck'));
    return;
  }

  catchUp(video);
}
// #endregion

export function initLiveWatch() {
  // A new stream (channel change, reload) measures its latency again.
  document.addEventListener(
    'emptied',
    (e) => {
      if (e.target === latency.video) resetLatency(null);
    },
    true
  );
  setInterval(check, CHECK_MS);
  check();
}
