// Interface settings that change Twitch's own client:
// - Size: the TV client sizes everything in rem from `html { font-size:
//   0.9375vw !important }`; scaling that base scales its text and menus
//   (not the video, nor our panel, which is sized in vh).
// - Start page: on a fresh start at Twitch's home, go to the chosen page.

import { configAddChangeListener, configRead } from '../config.js';
import { START_PAGE, UI_SCALE } from '../constants/config.constants.js';

const SCALE_CLASS = 'taf-ui-scale';
const STARTED_KEY = 'taf-started';
const ROUTER_WAIT_MS = 10000;

function applyScale() {
  const factor = Number(configRead(UI_SCALE)) / 100;
  const root = document.documentElement;
  const scaled = factor > 0 && factor !== 1;
  root.classList.toggle(SCALE_CLASS, scaled);
  if (scaled) root.style.setProperty('--taf-ui-scale', String(factor));
  else root.style.removeProperty('--taf-ui-scale');
}

/** True only for the first page of this app session. */
function isFreshStart() {
  try {
    if (window.sessionStorage.getItem(STARTED_KEY)) return false;
    window.sessionStorage.setItem(STARTED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

function goToStartPage() {
  const path = String(configRead(START_PAGE));
  if (!isFreshStart() || path === '/' || window.location.pathname !== '/') {
    return;
  }
  const started = Date.now();
  const timer = setInterval(() => {
    const router = window.next && window.next.router;
    if (router && typeof router.replace === 'function') {
      clearInterval(timer);
      // The user may have moved on while Twitch was loading.
      if (window.location.pathname === '/') router.replace(path);
    } else if (Date.now() - started > ROUTER_WAIT_MS) {
      clearInterval(timer);
    }
  }, 200);
}

// Left behind by removed features (home filter, settings sync).
const OBSOLETE_KEYS = ['taf-home-seen', 'taf-sync-stamp'];

export function initInterfacePrefs() {
  for (const key of OBSOLETE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* storage not available */
    }
  }
  applyScale();
  configAddChangeListener(UI_SCALE, applyScale);
  goToStartPage();
}
