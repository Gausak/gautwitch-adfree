// One MutationObserver for everything that reacts to the page: leftover ad
// UI, the cookie and mature-content dialogs, the channel's video preview and
// Twitch's playback error screen. The work runs at most every CHECK_GAP_MS
// (the chat and the menus mutate the DOM many times per second).

import { RELOAD_TEXTS } from '../constants/twitch_texts.js';
import { msg } from '../i18n/index.js';
import { isAnyVideoPlaying } from '../utils/utils.js';
import { diagLog, isWaitingForAd } from './diagnostics.js';

/**
 * Twitch's ad UI. Ads are skipped at the playlist level (ad_skip_core.js),
 * so this only hides leftovers, never the video. `data-a-target` markers
 * survive Twitch deploys (unlike hashed classes); the class selectors are
 * fallbacks for older player builds.
 */
const AD_UI_SELECTORS = [
  '[data-a-target="video-ad-label"]',
  '[data-a-target="video-ad-countdown"]',
  '[data-a-target="ad-countdown-progress-bar"]',
  '[data-test-selector="ad-banner-default-text"]',
  '[data-a-target="player-ad-countdown"]',
  '[data-a-target="spectating-ad-banner"]',
  '.player-ad-overlay',
  '.video-player__ad--overlay',
  '.r-2dbvay'
];
const AD_UI_SELECTOR = AD_UI_SELECTORS.join(', ');
/** Ad UI, or a banner ad inside the player: an ad break is on screen. */
const AD_SIGNAL_SELECTOR = [
  ...AD_UI_SELECTORS,
  '[data-a-target="video-player"] [data-a-target="banner-ad-container"]'
].join(', ');
/** Ad UI is hidden again this often while it may come back. */
const AD_REAPPLY_MS = 350;
/** No ad UI for this long ends the ad break. */
const AD_END_HOLD_MS = 3000;

// Don't use Twitch's class names here: they change on every deployment.
// Our own settings panel is a modal dialog too, so it is left out.
const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"]:not(.taf-panel)';
const REJECT_COOKIES_SELECTOR = `${MODAL_SELECTOR} > div:last-child button:first-child`;
const MODAL_SVG_SELECTOR = `${MODAL_SELECTOR} svg`;
const MATURE_CONTENT_SELECTOR = 'a[href*="tt_medium=content_classification"]';
/** The channel home's latest-video preview (a known Twitch crash source). */
const PREVIEW_VIDEO_SELECTOR = 'nav[role="navigation"] + main video';
const PAGE_ACTION_SELECTOR = [
  MODAL_SELECTOR,
  MATURE_CONTENT_SELECTOR,
  PREVIEW_VIDEO_SELECTOR
].join(', ');

const RELOAD_BUTTON_TEXTS = new Set(
  RELOAD_TEXTS.map((label) => label.toLowerCase())
);
const ERROR_CHECK_DELAY_MS = 1500;
/** Loading again starts the ad again: with an ad everywhere, not so often. */
const RELOAD_GAP_IN_AD_MS = 15000;
const AUTO_RELOAD_LIMIT = 3;
const AUTO_RELOAD_WINDOW_MS = 120000;

/** Least time between two page checks; the first one runs at once. */
const CHECK_GAP_MS = 150;

let adUiShown = false;
let endHoldTimer = null;
let reapplyTimer = null;
let checkScheduled = false;
let lastCheckAt = 0;
let errorCheckTimer = null;
let autoReloads = [];

function hideAdUi() {
  for (const el of document.querySelectorAll(AD_UI_SELECTOR)) {
    if (el instanceof HTMLElement) el.style.display = 'none';
  }
}

function stopReapplying() {
  if (reapplyTimer) {
    clearInterval(reapplyTimer);
    reapplyTimer = null;
  }
}

function startReapplying() {
  if (reapplyTimer) return;
  reapplyTimer = setInterval(() => {
    if (adUiShown) hideAdUi();
  }, AD_REAPPLY_MS);
}

function checkAdUi() {
  if (document.querySelector(AD_SIGNAL_SELECTOR)) {
    if (endHoldTimer) {
      clearTimeout(endHoldTimer);
      endHoldTimer = null;
    }
    if (!adUiShown) {
      adUiShown = true;
      diagLog(msg('log.adLabel'));
    }
    hideAdUi();
    startReapplying();
    return;
  }

  if (!adUiShown) return;
  if (!endHoldTimer) {
    endHoldTimer = setTimeout(() => {
      endHoldTimer = null;
      adUiShown = false;
      stopReapplying();
    }, AD_END_HOLD_MS);
  }
  hideAdUi();
  startReapplying();
}

function handlePageActions() {
  // One cheap query answers "nothing to do" in the common case.
  if (!document.querySelector(PAGE_ACTION_SELECTOR)) return;

  const rejectCookies = document.querySelector(REJECT_COOKIES_SELECTOR);
  if (rejectCookies && document.querySelector(MODAL_SVG_SELECTOR)) {
    rejectCookies.click();
  }

  const matureContent = document.querySelector(MATURE_CONTENT_SELECTOR);
  if (matureContent && matureContent.previousElementSibling) {
    matureContent.previousElementSibling.click();
  }

  const previewVideo = document.querySelector(PREVIEW_VIDEO_SELECTOR);
  if (previewVideo) {
    previewVideo.remove();
  }
}

function runChecks() {
  checkScheduled = false;
  lastCheckAt = Date.now();
  for (const check of [checkAdUi, handlePageActions]) {
    try {
      check();
    } catch (e) {
      console.warn('[TAF] page check failed', e);
    }
  }
}

function scheduleChecks() {
  if (checkScheduled) return;
  checkScheduled = true;
  const wait = lastCheckAt + CHECK_GAP_MS - Date.now();
  if (wait > 0) setTimeout(() => requestAnimationFrame(runChecks), wait);
  else requestAnimationFrame(runChecks);
}

// Twitch's "Vaya rollo… / Volver a cargar" screen: press its reload button,
// at most AUTO_RELOAD_LIMIT times per AUTO_RELOAD_WINDOW_MS.
function retryPlaybackError() {
  if (isAnyVideoPlaying()) return;
  const button = Array.from(
    document.querySelectorAll('button, [role="button"]')
  ).find((el) =>
    RELOAD_BUTTON_TEXTS.has((el.textContent || '').trim().toLowerCase())
  );
  if (!button) return;
  const now = Date.now();
  autoReloads = autoReloads.filter((t) => now - t < AUTO_RELOAD_WINDOW_MS);
  if (autoReloads.length >= AUTO_RELOAD_LIMIT) return;
  const last = autoReloads[autoReloads.length - 1] || 0;
  if (isWaitingForAd() && now - last < RELOAD_GAP_IN_AD_MS) {
    // The error screen may not change by itself: look at it again later.
    scheduleErrorCheck();
    return;
  }
  autoReloads.push(now);
  diagLog(
    msg('log.playbackError', {
      count: autoReloads.length,
      max: AUTO_RELOAD_LIMIT
    })
  );
  button.click();
}

function scheduleErrorCheck() {
  if (errorCheckTimer) return;
  errorCheckTimer = setTimeout(() => {
    errorCheckTimer = null;
    retryPlaybackError();
  }, ERROR_CHECK_DELAY_MS);
}

/** The player swaps <video> nodes mid-ad; re-hide ad UI when they load. */
function onVideoEvent(e) {
  if (adUiShown && e.target instanceof HTMLVideoElement) hideAdUi();
}

export function initPageWatch() {
  for (const name of [
    'playing',
    'volumechange',
    'loadedmetadata',
    'loadeddata',
    'emptied'
  ]) {
    document.addEventListener(name, onVideoEvent, true);
  }

  new MutationObserver(() => {
    scheduleChecks();
    scheduleErrorCheck();
  }).observe(document.body, { childList: true, subtree: true });

  scheduleChecks();
}
