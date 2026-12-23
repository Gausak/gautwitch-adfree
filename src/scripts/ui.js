import '../style/ui.css';
import { configAddChangeListener, configRead } from '../config.js';
import { SMOOTH_NAVIGATION } from '../constants/config.constants.js';
import { msg } from '../i18n/index.js';
import { initChatMessages } from './chat_messages.js';
import { initFocusMemory } from './focus_memory.js';
import { initChatOverlay } from './chat_overlay.js';
import { diagLog } from './diagnostics.js';
import { initInterfacePrefs } from './interface_prefs.js';
import { initLiveWatch } from './live_watch.js';
import { initOledCare } from './oled_care.js';
import { initOledMode } from './oled_mode.js';
import { initPageWatch } from './page_watch.js';
import { initRemoteKeys } from './remote_keys.js';
import { initScreenOff } from './screen_off.js';
import { initSettingsPanel } from './settings_panel.js';
import { initTwitchLanguage } from './twitch_language.js';
import { initUpdateCard } from './update_card.js';
import { initUpdater } from './updater.js';

/** Waits this many frames for <body> before giving up. */
const BODY_WAIT_FRAMES = 300;

// Twitch's client animates the focus and the rows as they scroll. Without
// its CSS transitions it feels much faster on the TV, so they are off unless
// "Smooth navigation" is switched on.
function applyTransitions() {
  const id = 'taf-no-transitions';
  let style = document.getElementById(id);
  if (configRead(SMOOTH_NAVIGATION)) {
    if (style) style.remove();
    return;
  }
  if (style) return;
  style = document.createElement('style');
  style.id = id;
  style.textContent = '* { transition: none !important; }';
  document.head.appendChild(style);
}

function initTransitions() {
  applyTransitions();
  configAddChangeListener(SMOOTH_NAVIGATION, applyTransitions);
}

function init() {
  const steps = [
    // First: while the screen is off it swallows every key.
    ['screen', initScreenOff],
    // Before the settings panel: a key that wakes a dimmed screen does nothing else.
    ['OLED care', initOledCare],
    // Before the panel: it draws its texts again when the language changes.
    ['language', initTwitchLanguage],
    // Its keys go before the panel's and the remote's.
    ['update card', initUpdateCard],
    ['settings', initSettingsPanel],
    ['interface', initInterfacePrefs],
    ['transitions', initTransitions],
    ['focus', initFocusMemory],
    ['page', initPageWatch],
    ['remote', initRemoteKeys],
    ['chat', initChatOverlay],
    ['chat messages', initChatMessages],
    ['live', initLiveWatch],
    ['OLED theme', initOledMode],
    ['updates', initUpdater]
  ];
  for (const [name, step] of steps) {
    try {
      step();
    } catch (e) {
      diagLog(msg('error.interface', { name, error: e && e.message }));
    }
  }
}

/**
 * webOS can inject the user script before <body> exists, so the UI starts as
 * soon as it does (the network hooks don't wait for it).
 */
function scheduleUIInit() {
  let ran = false;
  const tryRun = () => {
    if (ran || !document.body) return;
    ran = true;
    init();
  };

  tryRun();
  document.addEventListener('DOMContentLoaded', tryRun, { once: true });

  let frames = 0;
  function tick() {
    tryRun();
    if (ran || ++frames >= BODY_WAIT_FRAMES) {
      if (!ran) {
        console.warn(
          '[gautwitch-adfree] UI init deferred: document.body did not appear in time'
        );
      }
      return;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

scheduleUIInit();
