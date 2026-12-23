// Every text the app shows goes through here. One file per language, all with
// the same keys (test/i18n.test.js checks it): a new text needs its line in
// each of them.
//
// A text can be translated at once, t(key, params), or kept as a message,
// msg(key, params), and translated when it is shown: the diagnostics do that,
// so their old lines change language too.

import { configAddChangeListener, configRead } from '../config.js';
import { LANGUAGE } from '../constants/config.constants.js';
import {
  FALLBACK_LANGUAGE,
  LANGUAGES,
  LANGUAGE_AUTO
} from '../constants/languages.js';
import de from './de.js';
import en from './en.js';
import es from './es.js';
import fr from './fr.js';
import it from './it.js';
import ja from './ja.js';
import pl from './pl.js';
import ptBR from './pt-BR.js';
import ru from './ru.js';
import tr from './tr.js';
import zhTW from './zh-TW.js';

export const MESSAGES = {
  es,
  en,
  'pt-BR': ptBR,
  de,
  fr,
  it,
  pl,
  tr,
  ru,
  ja,
  'zh-TW': zhTW
};

/**
 * A text to translate later: a message, a plain string or a list of them,
 * shown one after another.
 * @typedef {string | number | { key: string, params?: Record<string, any> } | any[]} Text
 */

/** The app's language for a tag like "pt-PT" or "zh-Hans-CN", or null. */
function closest(tag) {
  const base = String(tag || '')
    .toLowerCase()
    .split(/[-_]/)[0];
  return (
    Object.keys(LANGUAGES).find(
      (l) => l.toLowerCase().split('-')[0] === base
    ) || null
  );
}

/** The first of the preferred languages the app has (pure, for tests). */
export function pickLanguage(preferred) {
  for (const tag of preferred) {
    const found = closest(tag);
    if (found) return found;
  }
  return FALLBACK_LANGUAGE;
}

/** Twitch's own order: its `language` cookie, then the TV's languages. */
function preferredLanguages() {
  const cookies = typeof document === 'undefined' ? '' : document.cookie || '';
  const cookie = /(?:^|;\s*)language=([^;]+)/.exec(cookies);
  const nav = typeof navigator === 'undefined' ? null : navigator;
  return [
    cookie ? cookie[1] : '',
    ...((nav && nav.languages) || []),
    (nav && nav.language) || ''
  ].filter(Boolean);
}

let current = null;

/** The language in use: the one chosen, or the TV's. */
export function language() {
  if (!current) {
    const chosen = String(configRead(LANGUAGE));
    current =
      chosen === LANGUAGE_AUTO ? pickLanguage(preferredLanguages()) : chosen;
  }
  return current;
}

configAddChangeListener(LANGUAGE, () => {
  current = null;
});

/** Forgets the language worked out (the cookie it came from has changed). */
export function refreshLanguage() {
  current = null;
}

/** A text to be translated when it is shown. */
export function msg(key, params) {
  return { key, params };
}

/** Several texts with a separator between them, as one text. */
export function join(texts, separator = ', ') {
  return texts.reduce(
    (out, text, i) => out.concat(i ? [separator, text] : [text]),
    []
  );
}

/**
 * What a text says in a language (the app's, if none is given).
 * @param {Text} text
 * @param {string} [lang]
 * @returns {string}
 */
export function show(text, lang = language()) {
  if (text === null || text === undefined) return '';
  if (Array.isArray(text)) return text.map((part) => show(part, lang)).join('');
  if (typeof text !== 'object') return String(text);
  const messages = MESSAGES[lang] || MESSAGES[FALLBACK_LANGUAGE];
  const pattern =
    messages[text.key] || MESSAGES[FALLBACK_LANGUAGE][text.key] || text.key;
  const params = text.params || {};
  return pattern.replace(/\{(\w+)\}/g, (whole, name) =>
    name in params ? show(params[name], lang) : whole
  );
}

/** The translation of a key (the key itself if it is not one). */
export function t(key, params) {
  return show({ key, params });
}
