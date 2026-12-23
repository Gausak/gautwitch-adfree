import { configAddChangeListener, configRead } from '../config.js';
import {
  CHAT_OVERLAY_FONT_SIZE,
  CHAT_OVERLAY_HEIGHT,
  CHAT_OVERLAY_TRANSPARENCY,
  CHAT_OVERLAY_WIDTH,
  CHAT_POSITION,
  ENABLE_CHAT_OVERLAY,
  configOptions
} from '../constants/config.constants.js';
import { CHAT_BUTTON_TEXTS } from '../constants/twitch_texts.js';

const OVERLAY_CLASS = 'with-chat-overlay';
const POSITION_CLASSES = ['chat-left', 'chat-top', 'chat-bottom'];
const COLLAPSED_CLASS = 'taf-chat-collapsed';
const COLLAPSE_CHECK_MS = 500;
/** Twitch's own collapse/expand button for the chat (right column). */
const CHAT_TOGGLE_SELECTOR =
  '[data-a-target="right-column__toggle-collapse-btn"]';
const SIZING_KEYS = [
  CHAT_OVERLAY_WIDTH,
  CHAT_OVERLAY_HEIGHT,
  CHAT_OVERLAY_FONT_SIZE,
  CHAT_OVERLAY_TRANSPARENCY
];

function applyChatPosition() {
  const body = document.body;
  body.classList.remove(...POSITION_CLASSES);

  const index = configOptions[CHAT_POSITION].options.indexOf(
    String(configRead(CHAT_POSITION))
  );
  const vertical = ['top', 'top', 'bottom', 'bottom'][index] || 'bottom';
  const horizontal = ['left', 'right', 'left', 'right'][index] || 'right';

  if (horizontal === 'left') body.classList.add('chat-left');
  body.classList.add(vertical === 'top' ? 'chat-top' : 'chat-bottom');
}

function applyChatOverlay(enable) {
  const body = document.body;
  const active = body.classList.contains(OVERLAY_CLASS);
  if (enable && !active) {
    body.classList.add(OVERLAY_CLASS);
    applyChatPosition();
  } else if (!enable && active) {
    body.classList.remove(OVERLAY_CLASS, ...POSITION_CLASSES, COLLAPSED_CLASS);
  }
}

function applyChatSizing() {
  const style = document.body.style;
  const vars = [
    ['--taf-chat-width', Number(configRead(CHAT_OVERLAY_WIDTH))],
    ['--taf-chat-height', Number(configRead(CHAT_OVERLAY_HEIGHT))],
    ['--taf-chat-font-size', Number(configRead(CHAT_OVERLAY_FONT_SIZE))],
    // 0-100 % in the menu, 0.0-1.0 for the CSS background alpha.
    [
      '--taf-chat-transparency',
      Number(configRead(CHAT_OVERLAY_TRANSPARENCY)) / 100
    ]
  ];
  for (const [name, value] of vars) {
    if (!Number.isNaN(value)) style.setProperty(name, String(value));
  }
}

function isSlidAway(element) {
  const style = window.getComputedStyle(element);
  if (style.opacity === '0') return true;
  const transform = style.transform;
  if (!transform || transform === 'none') return false;
  try {
    return Math.abs(new DOMMatrixReadOnly(transform).m41) > 1;
  } catch {
    const m = /matrix\(([^)]*)\)/.exec(transform);
    return !!m && Math.abs(parseFloat(m[1].split(',')[4])) > 1;
  }
}

// Twitch hides the chat by sliding it to the right; anchored on the left that
// leaves an empty box in the middle of the screen, so hide it instead.
function updateChatCollapsed() {
  const body = document.body;
  if (!body.classList.contains('chat-left')) {
    body.classList.remove(COLLAPSED_CLASS);
    return;
  }
  const aside = document.querySelector('main > aside');
  body.classList.toggle(COLLAPSED_CLASS, !!aside && isSlidAway(aside));
}

/** The TV client's chat button is only named by its label ("Hide chat"). */
const CHAT_BUTTON_LABELS = new Set(
  CHAT_BUTTON_TEXTS.map((label) => label.toLowerCase())
);

/** Clicks Twitch's own chat hide/show button. */
export function toggleTwitchChat() {
  const toggleButton =
    document.querySelector(CHAT_TOGGLE_SELECTOR) ||
    Array.from(document.querySelectorAll('button, [role="button"]')).find(
      (el) =>
        CHAT_BUTTON_LABELS.has(
          (el.getAttribute('aria-label') || '').trim().toLowerCase()
        )
    );
  if (toggleButton) {
    toggleButton.click();
  }
}

export function initChatOverlay() {
  applyChatOverlay(configRead(ENABLE_CHAT_OVERLAY));
  if (configRead(ENABLE_CHAT_OVERLAY)) {
    applyChatSizing();
  }

  configAddChangeListener(ENABLE_CHAT_OVERLAY, (evt) => {
    applyChatOverlay(evt.detail.newValue);
    if (evt.detail.newValue) applyChatSizing();
  });
  configAddChangeListener(CHAT_POSITION, () => {
    if (configRead(ENABLE_CHAT_OVERLAY)) {
      applyChatPosition();
      updateChatCollapsed();
    }
  });
  for (const key of SIZING_KEYS) {
    configAddChangeListener(key, () => {
      if (configRead(ENABLE_CHAT_OVERLAY)) {
        applyChatSizing();
      }
    });
  }

  setInterval(updateChatCollapsed, COLLAPSE_CHECK_MS);
}
