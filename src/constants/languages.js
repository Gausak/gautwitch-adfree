/** Follows the language Twitch's client shows (the TV's, normally). */
export const LANGUAGE_AUTO = 'auto';

/**
 * The languages of the app, in menu order: the name each one gives itself and
 * Twitch's own code for it (its `language` cookie).
 */
export const LANGUAGES = {
  es: { name: 'Español', twitch: 'es' },
  en: { name: 'English', twitch: 'en' },
  'pt-BR': { name: 'Português (Brasil)', twitch: 'pt-br' },
  de: { name: 'Deutsch', twitch: 'de' },
  fr: { name: 'Français', twitch: 'fr' },
  it: { name: 'Italiano', twitch: 'it' },
  pl: { name: 'Polski', twitch: 'pl' },
  tr: { name: 'Türkçe', twitch: 'tr' },
  ru: { name: 'Русский', twitch: 'ru' },
  ja: { name: '日本語', twitch: 'ja' },
  'zh-TW': { name: '繁體中文', twitch: 'zh-tw' }
};

/** Shown when the TV is in a language the app does not have. */
export const FALLBACK_LANGUAGE = 'en';
