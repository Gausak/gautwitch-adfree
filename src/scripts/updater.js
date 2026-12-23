// Updates from inside the app. How it is kept safe:
// - What there is to install comes in a small file signed with a key that
//   only the developer has (not GitHub): without a valid signature it does not
//   exist for the app, whoever wrote it and wherever it was changed.
// - Only a higher version of this very app counts (an old signed file cannot
//   bring back an old version), downloaded from the app's own releases.
// - The signed file carries the package's SHA-256; the Homebrew Channel, which
//   downloads and installs it, refuses a package that does not match.
// - Nothing is installed without the user's OK.

import { APP_ID, APP_VERSION } from '../constants/global.constants.js';
import {
  UPDATE_DOWNLOADS,
  UPDATE_FEED,
  UPDATE_PUBLIC_KEY
} from '../constants/update.constants.js';
import { language, msg } from '../i18n/index.js';
import { HB_EXEC, HB_INSTALL, lunaCall, lunaSubscribe } from '../utils/luna.js';
import { diagLog } from './diagnostics.js';

const STORED_KEY = 'gautwitch-update';
const FIRST_CHECK_MS = 8000;
/** The page loads again often (channels, settings): not a request each time. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
/** The Homebrew Channel answers at once; the download can take longer. */
const FIRST_ANSWER_MS = 8000;
const SILENCE_MS = 120000;
const MAX_FEED_CHARS = 60000;
const MAX_NOTES = 12;
const MAX_NOTE_CHARS = 200;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/**
 * phase: 'idle' | 'checking' | 'latest' | 'offline' | 'rejected' |
 * 'available' | 'installing'. `text` is what an installation says.
 */
let state = { phase: 'idle', update: null, text: null };
const listeners = [];
let stopInstall = null;
let silenceTimer = null;

function setState(change) {
  state = { ...state, ...change };
  for (const listener of listeners) listener(state);
}

export function updateState() {
  return state;
}

export function onUpdateChange(listener) {
  listeners.push(listener);
}

// #region Checking (pure parts exported for the tests)
/** Whether version `a` is higher than `b`. */
export function isNewer(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

function bytes(base64) {
  return Uint8Array.from(window.atob(base64), (c) => c.charCodeAt(0));
}

/** The signed text of the feed, or null if the signature is not ours. */
export async function openSigned(feedText, publicKey = UPDATE_PUBLIC_KEY) {
  try {
    if (feedText.length > MAX_FEED_CHARS) return null;
    const { payload, signature } = JSON.parse(feedText);
    const data = bytes(payload);
    const { subtle } = window.crypto;
    const key = await subtle.importKey(
      'spki',
      bytes(publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const ok = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      bytes(signature),
      data
    );
    return ok === true ? new TextDecoder().decode(data) : null;
  } catch {
    return null;
  }
}

function cleanNotes(notes) {
  const out = {};
  if (!notes || typeof notes !== 'object') return out;
  for (const lang of Object.keys(notes)) {
    if (!Array.isArray(notes[lang])) continue;
    out[lang] = notes[lang]
      .slice(0, MAX_NOTES)
      .map((line) => String(line).slice(0, MAX_NOTE_CHARS));
  }
  return out;
}

/** The update a signed text describes, or null if it is not for this app. */
export function readUpdate(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || data.id !== APP_ID) return null;
  const { version, ipkUrl, sha256 } = data;
  if (typeof version !== 'string' || !VERSION.test(version)) return null;
  if (typeof sha256 !== 'string' || !/^[\da-f]{64}$/.test(sha256)) return null;
  if (ipkUrl !== `${UPDATE_DOWNLOADS}v${version}/${APP_ID}_${version}_all.ipk`)
    return null;
  return { version, ipkUrl, sha256, notes: cleanNotes(data.notes) };
}

/** What is new, in the app's language (else English, else none). */
export function updateNotes(update) {
  if (!update) return [];
  return update.notes[language()] || update.notes.en || [];
}

async function download() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await window.fetch(UPDATE_FEED, {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal
    });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readStored() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORED_KEY));
    return stored && typeof stored === 'object' ? stored : {};
  } catch {
    return {};
  }
}

function store(change) {
  try {
    window.localStorage.setItem(
      STORED_KEY,
      JSON.stringify({ ...readStored(), ...change })
    );
  } catch {
    /* storage not available: it is asked for again next time */
  }
}

/** Takes a feed as good (or not): returns the resulting phase. */
async function useFeed(feedText) {
  const signed = await openSigned(feedText);
  const update = signed === null ? null : readUpdate(signed);
  if (state.phase === 'installing') return state.phase;
  if (!update) setState({ phase: 'rejected', update: null });
  else if (isNewer(update.version, APP_VERSION))
    setState({ phase: 'available', update });
  else setState({ phase: 'latest', update: null });
  return state.phase;
}

/** Looks for a new version now. */
export async function checkForUpdate() {
  if (state.phase === 'checking' || state.phase === 'installing') return;
  setState({ phase: 'checking', text: null });
  const feedText = await download();
  if (feedText === null) {
    setState({ phase: 'offline', update: null });
    return;
  }
  const phase = await useFeed(feedText);
  if (phase === 'rejected') diagLog(updateLog(msg('update.rejected')));
  else store({ at: Date.now(), feed: feedText });
}

/** At start-up: the last answer (checked again) if it is recent. */
async function automaticCheck() {
  const { at, feed } = readStored();
  const age = Date.now() - Number(at);
  if (typeof feed === 'string' && age >= 0 && age < CHECK_EVERY_MS) {
    if ((await useFeed(feed)) !== 'rejected') return;
  }
  await checkForUpdate();
  // Nobody asked: a failure is not news.
  if (state.phase === 'offline') setState({ phase: 'idle' });
}
// #endregion

// #region "Seen": the card on start-up is shown once per version
export function wasSeen(version) {
  return readStored().seen === version;
}

export function markSeen(version) {
  store({ seen: version });
}
// #endregion

// #region Installing
function updateLog(text) {
  return msg('log.update', { text });
}

function endInstall(text) {
  if (stopInstall) stopInstall();
  stopInstall = null;
  clearTimeout(silenceTimer);
  setState({ phase: 'available', text });
  diagLog(updateLog(text));
}

/**
 * The TV closes the app to install it: a small wait left running opens it
 * again once the new version is in (nothing from the feed goes in the command
 * except the version, digits and dots).
 */
function openAgainAfter(version) {
  const info = `/media/developer/apps/usr/palm/applications/${APP_ID}/appinfo.json`;
  const command =
    `(i=0; while [ $i -lt 90 ]; do sleep 2; i=$((i+1)); ` +
    `if grep -q '"version": *"${version}"' ${info}; then sleep 3; ` +
    `luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"${APP_ID}"}'; ` +
    `exit; fi; done) >/dev/null 2>&1 </dev/null &`;
  return lunaCall(HB_EXEC, { command });
}

function waitForAnswer(ms, text) {
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => endInstall(text), ms);
}

function onInstallAnswer(answer) {
  if (state.phase !== 'installing') return;
  if (answer.returnValue === false || answer.errorText) {
    const error = String(answer.errorText || '?');
    const missing =
      /does not exist|unknown service|denied|not (?:allowed|permitted)/i;
    endInstall(
      missing.test(error)
        ? msg('update.needsHomebrew')
        : msg('update.failed', { error })
    );
    return;
  }
  waitForAnswer(SILENCE_MS, msg('update.failed', { error: 'timeout' }));
  const step = String(answer.statusText || '');
  if (/^Downloading/.test(step)) {
    const percent = Math.round(Number(answer.progress) || 0);
    setState({ text: msg('update.downloading', { percent }) });
  } else if (/^Verifying/.test(step)) {
    setState({ text: msg('update.verifying') });
  } else if (/^Installing/.test(step)) {
    setState({ text: msg('update.installing') });
  }
}

/** Installs the update found (only ever called by the user's OK). */
export async function installUpdate() {
  const { phase, update } = state;
  if (phase !== 'available' || !update) return;
  setState({
    phase: 'installing',
    text: msg('update.downloading', { percent: 0 })
  });
  await openAgainAfter(update.version);
  waitForAnswer(FIRST_ANSWER_MS, msg('update.needsHomebrew'));
  stopInstall = lunaSubscribe(
    HB_INSTALL,
    { ipkUrl: update.ipkUrl, ipkHash: update.sha256, id: APP_ID },
    onInstallAnswer
  );
  if (!stopInstall) endInstall(msg('update.needsHomebrew'));
}
// #endregion

export function initUpdater() {
  setTimeout(automaticCheck, FIRST_CHECK_MS);
}
