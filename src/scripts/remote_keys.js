import { configRead, configWrite } from '../config.js';
import {
  BLUE_ACTION,
  CHAT_POSITION,
  GREEN_ACTION,
  YELLOW_ACTION,
  configOptions
} from '../constants/config.constants.js';
import { wakeChat } from './chat_messages.js';
import { toggleTwitchChat } from './chat_overlay.js';
import { toggleDiagnostics } from './diagnostics.js';
import { toggleScreenOff } from './screen_off.js';
import { toggleSettingsPanel } from './settings_panel.js';

const HOME_SELECTOR = 'a[href="/"]';
const LOGIN_SELECTOR = 'a[href="/login"]';
const FOLLOWING_SELECTOR = 'a[href="/following"]';
const DIRECTORY_SELECTOR = 'a[href="/directory"]';
const SEARCH_SELECTOR = 'a[href="/search"]';

/** Number keys 1-4 jump to the top navigation entries. */
const LOGGED_IN_NAVIGATION_MAP = {
  49: HOME_SELECTOR,
  50: FOLLOWING_SELECTOR,
  51: DIRECTORY_SELECTOR,
  52: SEARCH_SELECTOR
};
const LOGGED_OUT_NAVIGATION_MAP = {
  49: LOGIN_SELECTOR,
  50: HOME_SELECTOR,
  51: DIRECTORY_SELECTOR,
  52: SEARCH_SELECTOR
};

const COLOR_KEYS = new Map([
  [403, 'red'],
  [404, 'green'],
  [172, 'green'],
  [405, 'yellow'],
  [170, 'yellow'],
  [406, 'blue'],
  [191, 'blue']
]);

/** RED is always the settings; the others are chosen in the settings. */
const COLOR_SETTINGS = {
  green: GREEN_ACTION,
  yellow: YELLOW_ACTION,
  blue: BLUE_ACTION
};

/** Moves the chat to the next corner (top left, top right, bottom...). */
function cycleChatPosition() {
  const { options } = configOptions[CHAT_POSITION];
  const at = options.indexOf(String(configRead(CHAT_POSITION)));
  configWrite(CHAT_POSITION, options[(at + 1) % options.length]);
}

const ACTIONS = {
  chatPosition: cycleChatPosition,
  chat: () => {
    wakeChat();
    toggleTwitchChat();
  },
  screenOff: toggleScreenOff,
  diagnostics: toggleDiagnostics,
  reload: () => window.location.reload()
};

/** The function a colour key runs, or null to leave the key to Twitch. */
function colorAction(color) {
  if (color === 'red') return toggleSettingsPanel;
  const setting = COLOR_SETTINGS[color];
  return (setting && ACTIONS[String(configRead(setting))]) || null;
}

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'number',
  'password',
  'tel',
  'url'
]);

/** True while the user is typing somewhere (digits must reach the field). */
function isTyping() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return (
    el.tagName === 'INPUT' &&
    TEXT_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase())
  );
}

function navigateWithNumberKey(keyCode) {
  const map = document.querySelector(LOGIN_SELECTOR)
    ? LOGGED_OUT_NAVIGATION_MAP
    : LOGGED_IN_NAVIGATION_MAP;
  const link = document.querySelector(map[keyCode]);
  if (link) {
    link.click();
  }
}

/** A screen-off key waiting for its release (see onKey). */
let releaseKey = null;
/** After the release, before switching the panel off. */
const RELEASE_DELAY_MS = 250;

// keydown, keypress and keyup are all swallowed for the keys we own, but the
// action only runs once, on keydown. Screen off is the exception: it runs on
// the release, because the TV switches the panel back on with any key event
// (releasing the button included).
function onKey(evt) {
  if (evt.keyCode in LOGGED_IN_NAVIGATION_MAP && !isTyping()) {
    evt.preventDefault();
    evt.stopPropagation();
    if (evt.type === 'keydown') navigateWithNumberKey(evt.keyCode);
    return false;
  }

  const color = COLOR_KEYS.get(evt.keyCode);
  const action = color ? colorAction(color) : null;
  if (action) {
    evt.preventDefault();
    evt.stopPropagation();
    if (action === toggleScreenOff) {
      if (evt.type === 'keydown' && !evt.repeat) releaseKey = evt.keyCode;
      if (evt.type === 'keyup' && releaseKey === evt.keyCode) {
        releaseKey = null;
        setTimeout(toggleScreenOff, RELEASE_DELAY_MS);
      }
    } else if (evt.type === 'keydown') {
      action();
    }
    return false;
  }
  return true;
}

export function initRemoteKeys() {
  for (const type of ['keydown', 'keypress', 'keyup']) {
    document.addEventListener(type, onKey, true);
  }
}
