// "Screen off, audio on" (a colour button): the stream keeps playing with the
// panel off, like the TV's own "Screen off". Apps may not call tvpower's
// turnOffScreen (not a public API), so it goes through the Homebrew
// Channel's root service, which any app may call on a rooted TV. Without it
// the screen is covered in pure black instead: on an OLED that also leaves
// the pixels off. Any key brings the picture back.

import { msg } from '../i18n/index.js';
import { HB_EXEC, lunaCall } from '../utils/luna.js';
import { diagLog } from './diagnostics.js';

const TVPOWER = 'luna://com.webos.service.tvpower/power';
const OVERLAY_ID = 'taf-screen-off';

/** null (picture on), 'screen' (panel off) or 'overlay' (black cover). */
let mode = null;
/** The key that woke the screen: its release must not reach anything. */
let wakingKey = null;

/** Runs `luna-send` as root through the Homebrew Channel; true if it worked. */
function rootLuna(method, params) {
  const command = `luna-send -n 1 -f ${TVPOWER}/${method} '${JSON.stringify(params)}'`;
  return lunaCall(HB_EXEC, { command }).then(
    (res) =>
      !!res &&
      res.returnValue === true &&
      /"returnValue"\s*:\s*true/.test(String(res.stdoutString || ''))
  );
}

function showOverlay() {
  const cover = document.createElement('div');
  cover.id = OVERLAY_ID;
  cover.style.cssText =
    'position:fixed;top:0;left:0;right:0;bottom:0;background:#000;' +
    'z-index:2147483647;cursor:none';
  (document.body || document.documentElement).appendChild(cover);
}

function wake() {
  const was = mode;
  mode = null;
  const cover = document.getElementById(OVERLAY_ID);
  if (cover) cover.remove();
  if (was === 'screen') rootLuna('turnOnScreen', {});
}

/**
 * Any key while the picture is off only brings it back (the TV itself also
 * switches the panel on with any key), and its release is swallowed too:
 * otherwise releasing the screen-off button would switch it off again.
 */
function onKey(evt) {
  if (!mode && wakingKey !== evt.keyCode) return;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  if (mode && evt.type === 'keydown') {
    wakingKey = evt.keyCode;
    wake();
  } else if (!mode && evt.type === 'keyup') {
    wakingKey = null;
  }
}

export function toggleScreenOff() {
  if (mode) {
    wake();
    return;
  }
  mode = 'pending';
  rootLuna('turnOffScreen', {})
    .then((ok) => ok || rootLuna('turnOffScreen', { standbyMode: 'active' }))
    .then((ok) => {
      if (mode !== 'pending') return;
      if (ok) {
        mode = 'screen';
        diagLog(msg('log.screenOff'));
      } else {
        mode = 'overlay';
        showOverlay();
        diagLog(msg('log.screenBlack'));
      }
    });
}

export function initScreenOff() {
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, onKey, true);
  }
}
