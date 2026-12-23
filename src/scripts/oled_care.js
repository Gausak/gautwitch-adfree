// OLED care.
// - Burn-in protection (always on): the chat overlay is the only thing that stays
//   put while a stream plays (Twitch hides its own controls), so it is moved
//   a few pixels every few minutes, round a small square.
// - "Atenuar menús parados": a menu, the home page or a channel without video
//   left alone with the remote dims slowly to near black; any key brings it
//   back (and does nothing else).

import { configRead } from '../config.js';
import { DIM_IDLE_MENUS } from '../constants/config.constants.js';
import { currentChannel, isAnyVideoPlaying } from '../utils/utils.js';

const SHIFT_EVERY_MS = 3 * 60 * 1000;
/** Offsets in px from the chat's corner, walked in order. */
export const SHIFT_STEPS = [
  [0, 0],
  [4, 0],
  [8, 0],
  [8, 4],
  [8, 8],
  [4, 8],
  [0, 8],
  [0, 4]
];
const IDLE_MS = 2 * 60 * 1000;
const CHECK_MS = 5000;
const DIM_ID = 'taf-idle-dim';

let shiftStep = 0;
let lastKeyAt = Date.now();
let wakingKey = null;

// #region Chat shift
function applyShift() {
  const [x, y] = SHIFT_STEPS[shiftStep];
  document.body.style.setProperty('--taf-shift-x', `${x}px`);
  document.body.style.setProperty('--taf-shift-y', `${y}px`);
}

function startShift() {
  applyShift();
  setInterval(() => {
    shiftStep = (shiftStep + 1) % SHIFT_STEPS.length;
    applyShift();
  }, SHIFT_EVERY_MS);
}
// #endregion

// #region Idle dimming
export function isIdleDimmed() {
  return !!document.getElementById(DIM_ID);
}

/** Whether the screen should dim now (pure, for tests). */
export function shouldDim({ enabled, idleMs, onChannelPage, playing }) {
  if (!enabled || idleMs < IDLE_MS) return false;
  return !onChannelPage || !playing;
}

function dim() {
  if (isIdleDimmed()) return;
  const cover = document.createElement('div');
  cover.id = DIM_ID;
  (document.body || document.documentElement).appendChild(cover);
}

function undim() {
  const cover = document.getElementById(DIM_ID);
  if (cover) cover.remove();
}

function check() {
  const onChannelPage = !!currentChannel();
  const playing = isAnyVideoPlaying();
  // Watching a stream is not being idle: the 2 minutes only count from when
  // the screen shows a menu (or a channel without video).
  if (onChannelPage && playing) {
    lastKeyAt = Date.now();
    // A stream that started by itself (it came back, a raid) is not hidden.
    undim();
  }
  const want = shouldDim({
    enabled: !!configRead(DIM_IDLE_MENUS),
    idleMs: Date.now() - lastKeyAt,
    onChannelPage,
    playing
  });
  if (want) dim();
  else if (isIdleDimmed() && !configRead(DIM_IDLE_MENUS)) undim();
}

function onKey(evt) {
  lastKeyAt = Date.now();
  if (isIdleDimmed()) {
    evt.preventDefault();
    evt.stopImmediatePropagation();
    if (evt.type === 'keydown') {
      wakingKey = evt.keyCode;
      undim();
    }
    return;
  }
  // The rest of the waking key (repeats, release) reaches nothing either.
  if (wakingKey === evt.keyCode) {
    evt.preventDefault();
    evt.stopImmediatePropagation();
    if (evt.type === 'keyup') wakingKey = null;
  }
}
// #endregion

export function initOledCare() {
  startShift();
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, onKey, true);
  }
  setInterval(check, CHECK_MS);
}
