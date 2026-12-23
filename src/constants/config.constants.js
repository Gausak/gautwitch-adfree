import { LANGUAGES, LANGUAGE_AUTO } from './languages.js';

export const CONFIG_KEY = 'gautwitch-configuration';
/**
 * The original app (adamff-dev's) keeps its settings under this key, and both
 * run on the same Twitch page: ours must not write there. Read once, to bring
 * over what earlier versions of this app saved.
 */
export const SHARED_CONFIG_KEY = 'taf-configuration';
export const LANGUAGE = 'language';
export const UI_THEME = 'uiTheme';
export const UI_THEME_OLED = 'OLED (pure black)';
export const UI_THEME_ORIGINAL = 'Original';
export const UI_THEME_TRANSPARENT = 'Transparent';
export const UI_SCALE = 'uiScale';
export const PANEL_SCALE = 'panelScale';
export const START_PAGE = 'startPage';
export const SMOOTH_NAVIGATION = 'smoothNavigation';
export const FOCUS_MEMORY = 'focusMemory';
export const DIM_IDLE_MENUS = 'dimIdleMenus';
export const QUALITY = 'quality';
export const QUALITY_BEST = 'Best';
export const QUALITY_AUTO = 'Auto';
export const CATCH_UP_LIVE = 'catchUpLive';
export const CATCH_UP_OFF = 'Off';
export const AFTER_STREAM = 'afterStreamNext';
export const ENABLE_CHAT_OVERLAY = 'enableChatOverlay';
export const CHAT_POSITION = 'chatPosition';
export const CHAT_OVERLAY_WIDTH = 'chatOverlayWidth';
export const CHAT_OVERLAY_HEIGHT = 'chatOverlayHeight';
export const CHAT_OVERLAY_FONT_SIZE = 'chatOverlayFontSize';
export const CHAT_OVERLAY_TRANSPARENCY = 'chatOverlayTransparency';
export const CHAT_FADE = 'chatFade';
export const CHAT_FADE_OFF = 'Off';
export const HIDE_BADGES = 'hideBadges';
export const HIGHLIGHT_MENTIONS = 'highlightMentions';
export const GREEN_ACTION = 'greenAction';
export const YELLOW_ACTION = 'yellowAction';
export const BLUE_ACTION = 'blueAction';
export const ACTION_RESET_CONFIG = 'actionResetConfig';
export const ACTION_UPDATE = 'actionUpdate';

/**
 * What a colour button can do (RED always opens the settings). Here and
 * below, names are keys of src/i18n (a plain text stands for itself).
 */
export const BUTTON_ACTIONS = {
  chat: 'action.chat',
  chatPosition: 'action.chatPosition',
  screenOff: 'action.screenOff',
  diagnostics: 'action.diagnostics',
  reload: 'action.reload',
  none: 'action.none'
};

/** Start pages: the stored value is the path. */
export const START_PAGES = {
  '/': 'startPage.home',
  '/following': 'startPage.following',
  '/directory': 'startPage.browse',
  '/search': 'startPage.search'
};

const SIZES = {
  80: '80 %',
  90: '90 %',
  100: 'value.normalSize',
  110: '110 %',
  120: '120 %',
  130: '130 %'
};

const LANGUAGE_LABELS = { [LANGUAGE_AUTO]: 'language.auto' };
for (const code of Object.keys(LANGUAGES)) {
  LANGUAGE_LABELS[code] = LANGUAGES[code].name;
}

/**
 * Maximum video height for a quality setting. "The best" stops at 1080p:
 * Twitch's 2K qualities are HEVC/AV1 and, in some ad breaks, no backup
 * stream has them ad-free, so the video would stop (H.264 up to 1080p always
 * has a backup, at a lower quality if need be). 2K is chosen explicitly.
 */
export function qualityMaxHeight(value) {
  if (value === QUALITY_BEST) return 1080;
  const m = /^(\d+)p$/.exec(String(value));
  return m ? Number(m[1]) : 0;
}

/** The menu's sections, in order. */
export const SECTIONS = [
  ['look', 'tab.look'],
  ['playback', 'tab.playback'],
  ['chat', 'tab.chat'],
  ['misc', 'tab.misc']
];

const buttonOption = (fallback, title) => ({
  default: fallback,
  options: Object.keys(BUTTON_ACTIONS),
  labels: BUTTON_ACTIONS,
  section: 'misc',
  title
});

/**
 * Every setting of the app, in menu order. `options` makes a value cycle
 * through a list (shown with `labels`, or as it is); numbers move by `step`
 * between `min` (default 0) and `max`; `action` rows do something on OK.
 */
export const configOptions = {
  [LANGUAGE]: {
    default: LANGUAGE_AUTO,
    options: [LANGUAGE_AUTO, ...Object.keys(LANGUAGES)],
    labels: LANGUAGE_LABELS,
    section: 'look',
    title: 'language.title',
    help: 'language.help'
  },
  [UI_THEME]: {
    default: UI_THEME_OLED,
    options: [UI_THEME_OLED, UI_THEME_ORIGINAL, UI_THEME_TRANSPARENT],
    labels: {
      [UI_THEME_OLED]: 'theme.oled',
      [UI_THEME_ORIGINAL]: 'theme.original',
      [UI_THEME_TRANSPARENT]: 'theme.transparent'
    },
    section: 'look',
    title: 'theme.title'
  },
  [UI_SCALE]: {
    default: '100',
    options: Object.keys(SIZES),
    labels: SIZES,
    section: 'look',
    title: 'uiScale.title'
  },
  [PANEL_SCALE]: {
    default: '100',
    options: Object.keys(SIZES),
    labels: SIZES,
    section: 'look',
    title: 'panelScale.title'
  },
  [SMOOTH_NAVIGATION]: {
    default: false,
    section: 'look',
    title: 'smooth.title',
    help: 'smooth.help'
  },
  [FOCUS_MEMORY]: {
    default: true,
    section: 'look',
    title: 'focusMemory.title',
    help: 'focusMemory.help'
  },
  [DIM_IDLE_MENUS]: {
    default: true,
    section: 'look',
    title: 'dim.title',
    help: 'dim.help'
  },
  [START_PAGE]: {
    default: '/',
    options: Object.keys(START_PAGES),
    labels: START_PAGES,
    section: 'look',
    title: 'startPage.title'
  },
  [ACTION_RESET_CONFIG]: {
    default: null,
    action: true,
    section: 'look',
    title: 'reset.title',
    help: 'reset.help'
  },
  [QUALITY]: {
    default: QUALITY_BEST,
    options: [
      QUALITY_BEST,
      '1440p',
      '720p',
      '480p',
      '360p',
      '160p',
      QUALITY_AUTO
    ],
    labels: {
      [QUALITY_BEST]: 'quality.best',
      '1440p': '2K (1440p)',
      [QUALITY_AUTO]: 'quality.auto'
    },
    section: 'playback',
    title: 'quality.title',
    help: 'quality.help'
  },
  [CATCH_UP_LIVE]: {
    default: '10',
    options: [CATCH_UP_OFF, '5', '10', '20'],
    labels: {
      [CATCH_UP_OFF]: 'value.never',
      5: 'catchUp.5',
      10: 'catchUp.10',
      20: 'catchUp.20'
    },
    section: 'playback',
    title: 'catchUp.title',
    help: 'catchUp.help'
  },
  [AFTER_STREAM]: {
    default: true,
    section: 'playback',
    title: 'afterStream.title'
  },
  [ENABLE_CHAT_OVERLAY]: {
    default: true,
    section: 'chat',
    title: 'overlay.title',
    help: 'overlay.help'
  },
  [CHAT_FADE]: {
    default: CHAT_FADE_OFF,
    options: [CHAT_FADE_OFF, '10', '20', '30', '60'],
    labels: {
      [CHAT_FADE_OFF]: 'value.never',
      10: 'fade.10',
      20: 'fade.20',
      30: 'fade.30',
      60: 'fade.60'
    },
    section: 'chat',
    title: 'fade.title'
  },
  [CHAT_POSITION]: {
    default: 'Bottom Right',
    options: ['Top Left', 'Top Right', 'Bottom Left', 'Bottom Right'],
    labels: {
      'Top Left': 'position.topLeft',
      'Top Right': 'position.topRight',
      'Bottom Left': 'position.bottomLeft',
      'Bottom Right': 'position.bottomRight'
    },
    section: 'chat',
    title: 'position.title'
  },
  [CHAT_OVERLAY_WIDTH]: {
    default: 380,
    step: 10,
    min: 200,
    max: 900,
    unit: 'px',
    section: 'chat',
    title: 'width.title'
  },
  [CHAT_OVERLAY_HEIGHT]: {
    default: 100,
    step: 5,
    min: 20,
    max: 100,
    unit: '%',
    section: 'chat',
    title: 'height.title'
  },
  [CHAT_OVERLAY_FONT_SIZE]: {
    default: 25,
    step: 1,
    min: 12,
    max: 48,
    unit: 'px',
    section: 'chat',
    title: 'fontSize.title'
  },
  [CHAT_OVERLAY_TRANSPARENCY]: {
    default: 50,
    step: 5,
    max: 100,
    unit: '%',
    section: 'chat',
    title: 'darkness.title'
  },
  [HIDE_BADGES]: {
    default: false,
    section: 'chat',
    title: 'badges.title',
    help: 'badges.help'
  },
  [HIGHLIGHT_MENTIONS]: {
    default: true,
    section: 'chat',
    title: 'mentions.title',
    help: 'mentions.help'
  },
  [GREEN_ACTION]: buttonOption('chat', 'button.green'),
  [YELLOW_ACTION]: buttonOption('screenOff', 'button.yellow'),
  [BLUE_ACTION]: buttonOption('diagnostics', 'button.blue'),
  // Its texts depend on the state of the update (settings_panel.js).
  [ACTION_UPDATE]: {
    default: null,
    action: true,
    section: 'misc',
    title: 'update.title'
  }
};
