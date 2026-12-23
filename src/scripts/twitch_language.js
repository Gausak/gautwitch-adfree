// Twitch's own menus follow the language chosen in the settings: its client
// reads a `language` cookie before the TV's languages. The user script starts
// after the client on the TV, so a change shows the next time the page loads
// (the settings panel reloads it when it closes).
// In automatic nothing is touched: what was there before is put back.

import { configAddChangeListener, configRead } from '../config.js';
import { LANGUAGE } from '../constants/config.constants.js';
import { LANGUAGES } from '../constants/languages.js';
import { refreshLanguage } from '../i18n/index.js';

/** { previous }: the cookie Twitch had before the app wrote its own. */
const SAVED_KEY = 'gautwitch-language-before';
const YEAR_S = 31536000;

function readCookie() {
  const m = /(?:^|;\s*)language=([^;]*)/.exec(document.cookie || '');
  return m ? m[1] : '';
}

function writeCookie(value) {
  const age = value ? YEAR_S : 0;
  document.cookie = `language=${value}; domain=.twitch.tv; path=/; max-age=${age}; Secure; SameSite=None`;
}

function readSaved() {
  try {
    return JSON.parse(window.localStorage.getItem(SAVED_KEY));
  } catch {
    return null;
  }
}

function applyLanguage() {
  const chosen = LANGUAGES[String(configRead(LANGUAGE))];
  const saved = readSaved();
  const cookie = readCookie();
  if (chosen) {
    if (!saved) {
      window.localStorage.setItem(
        SAVED_KEY,
        JSON.stringify({ previous: cookie })
      );
    }
    if (cookie !== chosen.twitch) writeCookie(chosen.twitch);
  } else if (saved) {
    writeCookie(String(saved.previous || ''));
    window.localStorage.removeItem(SAVED_KEY);
  }
  refreshLanguage();
}

export function initTwitchLanguage() {
  applyLanguage();
  configAddChangeListener(LANGUAGE, applyLanguage);
}
