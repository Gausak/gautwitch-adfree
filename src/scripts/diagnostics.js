// On-screen diagnostics (BLUE remote button): a short status summary (ad
// blocking, channel, quality, source, counters, start-up times) and a log
// with only the events that matter. The ad-skipping core's detailed log lines
// are turned into status fields or folded into one line per ad break.
// Lines are kept as messages and translated when they are shown.

import { APP_VERSION } from '../constants/global.constants.js';
import { join, language, msg, show, t } from '../i18n/index.js';

const MAX_LINES = 30;
const SHOWN_LINES = 18;
const REFRESH_MS = 1000;
/** Shorter loading pauses are normal and not logged. */
const MIN_STALL_S = 1;

const lines = [];
let panel = null;
let refreshTimer = null;
let renderQueued = false;

const status = {
  channel: '',
  quality: '',
  limit: '',
  backup: null,
  adsSeen: 0,
  adsSkipped: 0,
  adsStripped: 0,
  stalls: 0,
  firstVideoS: 0
};
/** Ad breaks in progress, by channel. */
const breaks = {};
/** The player reads its playlist every few seconds: a break without news for
 * this long was left half-way (channel change), it is not in progress. */
const BREAK_SILENCE_MS = 15000;

function isLive(ad) {
  return Date.now() - ad.lastAt < BREAK_SILENCE_MS;
}

// #region Kept between sessions (localStorage)
// The event log of the last sessions, so a problem can be read afterwards
// (over the TV's remote debugging) without a photo of this panel, and the
// count of ad breaks dealt with, shown in the settings.
const SAVED_LOG_KEY = 'taf-diag-log';
const SAVED_LOG_LINES = 250;
/** The saved log is read by the developer, never shown: always the same. */
const SAVED_LOG_LANGUAGE = 'es';
const SAVE_DELAY_MS = 2000;
const AD_STATS_KEY = 'taf-ad-stats';
let saveTimer = null;
let unsaved = [];
let sessionMarked = false;

function readStored(key, fallback) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key));
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeStored(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or not available: nothing is kept */
  }
}

function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function flushSavedLog() {
  saveTimer = null;
  if (unsaved.length === 0) return;
  const stored = readStored(SAVED_LOG_KEY, []);
  const all = (Array.isArray(stored) ? stored : []).concat(unsaved);
  unsaved = [];
  writeStored(SAVED_LOG_KEY, all.slice(-SAVED_LOG_LINES));
}

function saveLine(time, text) {
  if (!window.localStorage) return;
  if (!sessionMarked) {
    sessionMarked = true;
    unsaved.push(`=== ${today()} ${time} v${APP_VERSION} ===`);
  }
  unsaved.push(`${time} ${text}`);
  if (!saveTimer) saveTimer = setTimeout(flushSavedLog, SAVE_DELAY_MS);
}

// A reload (or closing the app) must not lose the last lines.
if (typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', flushSavedLog);
}

/** Ad breaks dealt with (skipped or stripped): { today, total }. */
export function adStats() {
  const stored = readStored(AD_STATS_KEY, {});
  const total = Number(stored.total) || 0;
  return {
    today: stored.day === today() ? Number(stored.today) || 0 : 0,
    total
  };
}

function countAd() {
  const stats = adStats();
  writeStored(AD_STATS_KEY, {
    day: today(),
    today: stats.today + 1,
    total: stats.total + 1
  });
}
// #endregion

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function queueRender() {
  if (renderQueued || !panel) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

/** Adds a line to the event log: a message (src/i18n) or plain text. */
export function diagLog(message) {
  const text = show(message, SAVED_LOG_LANGUAGE);
  if (lines.length > 0 && lines[lines.length - 1].text === text) {
    lines[lines.length - 1].repeat++;
  } else {
    const time = timestamp();
    lines.push({ time, text, message, repeat: 1 });
    if (lines.length > MAX_LINES) lines.shift();
    saveLine(time, text);
  }
  queueRender();
}

function seconds(ms) {
  const s = ms / 1000;
  if (s < 60) return msg('time.seconds', { s: s.toFixed(1) });
  return msg('time.minutes', {
    m: Math.floor(s / 60),
    s: Math.round(s % 60)
  });
}

function shortQuality(resolution) {
  const m = /x(\d+)/.exec(resolution || '');
  return m ? `${m[1]}p` : resolution || '?';
}

// Detail lines of the core: status fields, the ad break summary, or dropped.
const LEVEL_NAMES = {
  HD: '720p',
  FULL_HD: '1080p',
  QUAD_HD: '2K',
  ULTRA_HD: '4K'
};
const REASON_TEXT = { AUTHZ_NOT_LOGGED_IN: msg('why.loggedOut') };

/** "FULL_HD", "QUAD_HD: AUTHZ_NOT_LOGGED_IN; ULTRA_HD: …" → readable text. */
export function describeLimit(max, reasons) {
  const name = (level) => LEVEL_NAMES[level] || level;
  const why = {};
  for (const part of (reasons || '').split('; ').filter(Boolean)) {
    const [level, codes] = part.split(': ');
    const code = codes || '';
    (why[code] = why[code] || []).push(name(level));
  }
  const details = Object.keys(why).map((code) => [
    `${why[code].join(', ')}: `,
    join(code.split('+').map((c) => REASON_TEXT[c] || c))
  ]);
  return details.length
    ? [name(max), ' (', join(details, '; '), ')']
    : name(max);
}

/** Why a backup failed, as the core says it → its message. */
const WHY_TEXT = {
  'con anuncios': 'why.ads',
  'con anuncios de entrada': 'why.preroll',
  'con anuncios a mitad de directo': 'why.midroll',
  'sin respuesta': 'why.noAnswer',
  'sin token': 'why.noToken',
  'sin datos del cliente': 'why.noClient',
  'lista sin segmentos': 'why.noSegments',
  'sin calidad con el mismo códec': 'why.noCodec'
};

function whyText(reason) {
  const now = /^ahora (.+)$/.exec(reason);
  if (now) return msg('why.now', { why: whyText(now[1]) });
  return WHY_TEXT[reason] ? msg(WHY_TEXT[reason]) : reason;
}

/** "popout-anónimo": the one asked for without the user's session. */
function backupName(playerType) {
  const anonymous = /^(.+)-anónimo$/.exec(playerType);
  return anonymous ? msg('ad.anonymous', { name: anonymous[1] }) : playerType;
}

function backupText(playerType, resolution) {
  return [backupName(playerType), ' ', shortQuality(resolution)];
}

/** Every different failure of an ad break, once. */
function failures(ad) {
  return join(
    Array.from(new Set(ad.failed)).map((entry) => {
      const at = entry.indexOf(': ');
      return [
        backupName(entry.slice(0, at)),
        ': ',
        whyText(entry.slice(at + 2))
      ];
    }),
    '; '
  );
}

const CORE_LOGS = [
  [
    /^master (\w+):/,
    (m) => {
      const limit = /, máx=([A-Z_]+)(?: \(([^)]*)\))?/.exec(m.input);
      if (limit) status.limit = describeLimit(limit[1], limit[2]);
      // Channel change (or back to the same one): a break left half-way
      // never ended here.
      const changed = status.channel !== m[1];
      for (const name of Object.keys(breaks)) {
        if (!changed && isLive(breaks[name])) continue;
        if (breaks[name].reported && isLive(breaks[name])) {
          diagLog(msg('ad.left', { channel: name }));
        }
        delete breaks[name];
      }
      if (changed || !breaks[m[1]]) status.backup = null;
      status.channel = m[1];
      return null;
    }
  ],
  [/^calidad fijada en (.+)$/, (m) => (status.quality = m[1]) && null],
  [/^(?:token|media|empalme|reserva) /, () => null],
  [
    /^respaldo (\S+) (OK|MEJORA) \(([^,]+), ([^,)]+)/,
    (m) => {
      status.backup = {
        playerType: m[1],
        resolution: m[4],
        reserve: /en reserva/.test(m.input)
      };
      const ad = breaks[m[3]];
      if (ad) ad.backup = status.backup;
      if (m[2] === 'MEJORA') {
        return msg('backup.better', { backup: backupText(m[1], m[4]) });
      }
      // The first backup of a break is already in its "SALTADO" line.
      if (!ad || !ad.reported) return null;
      return msg(/peor que/.test(m.input) ? 'backup.worse' : 'backup.next', {
        backup: backupText(m[1], m[4])
      });
    }
  ],
  [
    /^respaldo (\S+) falla: (.+)$/,
    (m) => {
      for (const ad of Object.values(breaks))
        ad.failed.push(`${m[1]}: ${m[2]}`);
      return null;
    }
  ],
  [
    /^respaldo (\S+) deja de servir: (.+)$/,
    (m) => msg('backup.dropped', { name: backupName(m[1]), why: whyText(m[2]) })
  ],
  [
    /^el reproductor cambia de calidad: (\S+) -> (\S+)$/,
    (m) =>
      msg('log.quality', { from: shortQuality(m[1]), to: shortQuality(m[2]) })
  ],
  [/^ERROR empalme: (.+)$/, (m) => msg('error.join', { error: m[1] })]
];

const ROLL_TEXT = { PREROLL: 'ad.preroll', MIDROLL: 'ad.midroll' };

/** "Corte de 180 s en canal [pulsar]": the break and the token it came in. */
function adTitle(channel, ad) {
  let label = msg(ROLL_TEXT[ad.rollType] || 'ad.other');
  if (ad.seconds) label = msg('ad.length', { ad: label, seconds: ad.seconds });
  const title = msg('ad.where', { ad: label, channel });
  return ad.tokenType ? [title, ` [${ad.tokenType}]`] : title;
}

function adSkippedText(channel, ad) {
  const backup = ad.backup || status.backup;
  let used = msg('ad.anyBackup');
  if (backup) used = backupText(backup.playerType, backup.resolution);
  if (backup && backup.reserve) used = msg('ad.reserve', { backup: used });
  const skipped = msg('ad.skipped', {
    ad: adTitle(channel, ad),
    backup: used,
    time: seconds(Date.now() - ad.startedAt)
  });
  return ad.failed.length
    ? [skipped, msg('ad.failed', { list: failures(ad) })]
    : skipped;
}

/**
 * Event from the ad-skipping core (main thread or player Worker):
 * adStart, adSkipped, adStripped, adEnd or a detail `log`.
 */
export function diagAdEvent(event) {
  if (!event) return;
  const channel = event.channel || status.channel || '?';
  if (event.type === 'log') {
    const text = String(event.text || '');
    for (const [pattern, handle] of CORE_LOGS) {
      const m = pattern.exec(text);
      if (m) {
        const line = handle(m);
        if (line) diagLog(line);
        queueRender();
        return;
      }
    }
    diagLog(text);
    return;
  }

  let ad = breaks[channel];
  if (event.type === 'adStart' || (!ad && event.type !== 'adEnd')) {
    if (ad) return;
    ad = breaks[channel] = {
      startedAt: Date.now(),
      lastAt: Date.now(),
      backup: null,
      failed: [],
      reported: false,
      waiting: false,
      rollType: event.rollType || '',
      seconds: Number(event.seconds) || 0,
      tokenType: event.tokenType || ''
    };
    status.adsSeen++;
  }
  if (ad) ad.lastAt = Date.now();
  if (ad && event.type === 'adSkipped') ad.waiting = false;
  if (event.type === 'adSkipped' && !ad.reported) {
    ad.reported = true;
    status.adsSkipped++;
    countAd();
    diagLog(adSkippedText(channel, ad));
  } else if (event.type === 'adStripped' && !ad.reported) {
    ad.reported = true;
    ad.waiting = true;
    status.adsStripped++;
    countAd();
    diagLog(
      msg('ad.stripped', {
        ad: adTitle(channel, ad),
        why: ad.failed.length ? [' (', failures(ad), ')'] : ''
      })
    );
  } else if (event.type === 'adStripped' && !ad.waiting) {
    ad.waiting = true;
    diagLog(msg('ad.allBackups'));
  } else if (event.type === 'adEnd' && ad) {
    delete breaks[channel];
    status.backup = null;
    const count = Number(event.sessions) || 0;
    let time = seconds(Date.now() - ad.startedAt);
    if (count > 0) time = msg('ad.sessions', { time, count });
    diagLog(msg(event.abandoned ? 'ad.left' : 'ad.end', { channel, time }));
  }
  queueRender();
}

let stallStartedAt = 0;
let stalledVideo = null;
/** Videos that have shown a picture: one still starting is not a stall. */
const startedVideos = new WeakSet();

export function initStallWatch() {
  document.addEventListener(
    'waiting',
    (e) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      if (stallStartedAt && stalledVideo === e.target) return;
      stallStartedAt = performance.now();
      stalledVideo = e.target;
    },
    true
  );
  document.addEventListener(
    'playing',
    (e) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      if (!status.firstVideoS) status.firstVideoS = performance.now() / 1000;
      const isStart = !startedVideos.has(e.target);
      startedVideos.add(e.target);
      if (!stallStartedAt || stalledVideo !== e.target) return;
      const s = (performance.now() - stallStartedAt) / 1000;
      stallStartedAt = 0;
      stalledVideo = null;
      if (isStart || s < MIN_STALL_S) return;
      status.stalls++;
      diagLog(msg('log.stall', { seconds: s.toFixed(1) }));
    },
    true
  );
  // A new video (channel change) waits for its first frame without it
  // counting as a stall.
  document.addEventListener(
    'emptied',
    (e) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      startedVideos.delete(e.target);
      if (stalledVideo !== e.target) return;
      stallStartedAt = 0;
      stalledVideo = null;
    },
    true
  );
}

/** Network hooks that are not installed (empty when ad blocking works). */
export function hookProblems() {
  const state = window.__tafHookState || {};
  const broken = [];
  const fetchOk =
    state.fetchUsed || (state.fetch && window.fetch === state.fetch);
  const xhrOk =
    state.xhrUsed ||
    (state.xhrSend && XMLHttpRequest.prototype.send === state.xhrSend);
  if (!fetchOk) broken.push('fetch');
  if (!xhrOk) broken.push('XHR');
  if (!(state.worker && window.Worker === state.worker)) broken.push('Worker');
  return broken;
}

/** How long until the ad break in progress ends, going by what Twitch
 * announced (0: no break, or it did not say). */
export function adBreakEndsInMs(marginMs = 0) {
  let left = 0;
  for (const ad of Object.values(breaks)) {
    if (!isLive(ad) || !ad.seconds) continue;
    left = Math.max(
      left,
      ad.startedAt + ad.seconds * 1000 + marginMs - Date.now()
    );
  }
  return left;
}

/** True while an ad runs and there is no ad-free stream to show instead. */
export function isWaitingForAd() {
  return Object.values(breaks).some((ad) => ad.waiting && isLive(ad));
}

/** True while an ad break is being skipped or stripped. */
export function isAdBreakActive() {
  return Object.values(breaks).some(isLive);
}

function hookLine() {
  const broken = hookProblems();
  return broken.length === 0
    ? t('diag.blocking')
    : t('diag.blockingBroken', { list: broken.join(', ') });
}

function mainVideo() {
  const videos = Array.from(document.querySelectorAll('video'));
  return (
    videos.find((v) => !v.paused) ||
    videos.find((v) => v.getBoundingClientRect().width > 0) ||
    null
  );
}

function videoLine() {
  const v = mainVideo();
  if (!v) return t('diag.noVideo');
  let state = msg(v.paused ? 'diag.paused' : 'diag.playing');
  if (stallStartedAt && stalledVideo === v) {
    state = msg('diag.loading', {
      seconds: ((performance.now() - stallStartedAt) / 1000).toFixed(0)
    });
  }
  const size = v.videoWidth ? ` ${v.videoWidth}x${v.videoHeight}` : '';
  const sound = v.muted
    ? msg('diag.muted')
    : msg('diag.volume', { percent: Math.round(v.volume * 100) });
  return t('diag.video', { state, size, sound });
}

function startupLine() {
  const parts = [];
  const nav = performance.getEntriesByType
    ? performance.getEntriesByType('navigation')[0]
    : null;
  if (nav && nav.domContentLoadedEventEnd > 0) {
    parts.push(
      msg('diag.pageReady', { time: seconds(nav.domContentLoadedEventEnd) })
    );
  }
  if (status.firstVideoS) {
    parts.push(
      msg('diag.firstVideo', { time: seconds(status.firstVideoS * 1000) })
    );
  }
  return parts.length ? t('diag.startup', { parts: join(parts) }) : '';
}

function render() {
  if (!panel) return;
  panel.lang = language();
  const source = status.backup
    ? msg('diag.sourceBackup', {
        backup: backupText(status.backup.playerType, status.backup.resolution)
      })
    : msg('diag.sourceNormal');
  const out = [
    t('diag.title', { version: APP_VERSION }),
    hookLine(),
    t('diag.channel', {
      channel: status.channel || '—',
      quality: status.quality || msg('diag.notFixed')
    }),
    status.limit ? t('diag.limit', { limit: status.limit }) : '',
    t('diag.source', { source }),
    videoLine(),
    t('diag.counters', {
      seen: status.adsSeen,
      skipped: status.adsSkipped,
      stripped: status.adsStripped,
      stalls: status.stalls
    }),
    startupLine()
  ].filter(Boolean);
  out.push(t('diag.events'));
  const shown = lines.slice(-SHOWN_LINES);
  if (shown.length === 0) out.push(t('diag.nothing'));
  for (const l of shown) {
    out.push(
      `${l.time} ${show(l.message)}${l.repeat > 1 ? ` (×${l.repeat})` : ''}`
    );
  }
  panel.textContent = out.join('\n');
}

export function toggleDiagnostics() {
  if (panel) {
    panel.remove();
    panel = null;
    clearInterval(refreshTimer);
    refreshTimer = null;
    return;
  }
  panel = document.createElement('pre');
  panel.style.cssText =
    'position:fixed;top:10px;left:10px;z-index:2147483647;margin:0;' +
    'max-width:60vw;max-height:90vh;overflow:hidden;padding:12px;' +
    'background:rgba(0,0,0,0.85);color:#7CFC00;font:16px/1.35 monospace,sans-serif;' +
    'white-space:pre-wrap;pointer-events:none;border:2px solid #9146FF';
  (document.body || document.documentElement).appendChild(panel);
  render();
  refreshTimer = setInterval(render, REFRESH_MS);
}
