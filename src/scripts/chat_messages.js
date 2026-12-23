// Works on each chat message as it arrives. The TV client's chat has no
// stable attributes: each message is a `div[dir="auto"]` whose text starts
// with "name: ", with the badges (divs with an <img>) before the name.
// - Mentions of the signed-in user are highlighted.
// - Badges get a class so they can be hidden.
// - Fading: messages fade out after N seconds; once none is left the whole
//   overlay hides (body class), and the next message brings it back.

import { configAddChangeListener, configRead } from '../config.js';
import {
  CHAT_FADE,
  CHAT_FADE_OFF,
  ENABLE_CHAT_OVERLAY,
  HIDE_BADGES,
  HIGHLIGHT_MENTIONS
} from '../constants/config.constants.js';
import {
  tvClientId,
  twitchGraphQLEndpoint
} from '../constants/requests.constants.js';
import { getAuthToken } from '../utils/utils.js';

// Marks on Twitch's own nodes are data attributes, not classes: React
// rewrites className when it renders a message again, and would drop them.
const MENTION_ATTR = 'data-taf-mention';
const BADGE_ATTR = 'data-taf-badge';
const FADED_ATTR = 'data-taf-faded';
/** Faded out and removed from the layout, so it leaves no gap. */
const GONE_ATTR = 'data-taf-gone';
/** The fade-out animation (ui.css) lasts this long before the row goes. */
const FADE_OUT_MS = 900;
const IDLE_CLASS = 'taf-chat-idle';
const HIDE_BADGES_CLASS = 'taf-hide-badges';
const CHAT_SELECTOR = 'main > aside';
const MESSAGE_SELECTOR = 'div[dir="auto"]';
const TICK_MS = 1000;

let login = null;
let loginRequestedFor = null;
let chat = null;
let observer = null;
/** When each message row arrived (for fading). */
let arrivedAt = new WeakMap();

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whether a "name: text" message mentions the user (not their own). */
export function isMention(messageText, userLogin) {
  if (!userLogin) return false;
  const sep = messageText.indexOf(': ');
  if (sep < 0) return false;
  const author = messageText.slice(0, sep).trim().toLowerCase();
  if (author === userLogin) return false;
  const re = new RegExp(`(^|[^\\w])@?${escapeRegExp(userLogin)}(?!\\w)`, 'i');
  return re.test(messageText.slice(sep + 2));
}

function fadeSeconds() {
  const value = configRead(CHAT_FADE);
  if (value === CHAT_FADE_OFF || !configRead(ENABLE_CHAT_OVERLAY)) return 0;
  return Number(value) || 0;
}

// #region Each message
function setMark(el, attr, on) {
  // Unchanged marks are left alone: they are checked every second.
  if (el.hasAttribute(attr) === on) return;
  if (on) el.setAttribute(attr, '');
  else el.removeAttribute(attr);
}

// A badge is a labelled element without text ("Suscriptor", "Moderador"...)
// placed before the author's "name:"; emotes, also labelled, come after it.
// Its image is not required: on the TV it often loads after the message is
// added, so the badge would be missed.
function markBadges(message) {
  const name = Array.from(message.querySelectorAll('span')).find((s) =>
    /:\s*$/.test(s.textContent || '')
  );
  if (!name) return;
  for (const el of message.querySelectorAll('[aria-label]')) {
    if ((el.textContent || '').trim()) continue;
    if (
      !(el.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)
    ) {
      continue;
    }
    let box = el;
    while (box.parentElement && box.parentElement !== message) {
      box = box.parentElement;
    }
    setMark(box, BADGE_ATTR, true);
  }
}

function markMention(message, row) {
  if (!login || !configRead(HIGHLIGHT_MENTIONS)) return;
  if (row.hasAttribute(MENTION_ATTR)) return;
  if (isMention(message.textContent || '', login)) {
    setMark(row, MENTION_ATTR, true);
  }
}

function handleMessage(message, isNew) {
  const row = message.parentElement;
  if (!row) return;
  markBadges(message);
  markMention(message, row);
  if (!arrivedAt.has(row)) arrivedAt.set(row, Date.now());
  if (isNew) document.body.classList.remove(IDLE_CLASS);
}
// #endregion

function rows() {
  if (!chat) return [];
  return Array.from(chat.querySelectorAll(MESSAGE_SELECTOR))
    .map((m) => m.parentElement)
    .filter(Boolean);
}

function clearFade(row) {
  setMark(row, FADED_ATTR, false);
  setMark(row, GONE_ATTR, false);
}

function fadeTick() {
  const seconds = fadeSeconds();
  if (!seconds || !chat) {
    rows().forEach(clearFade);
    document.body.classList.remove(IDLE_CLASS);
    return;
  }
  const now = Date.now();
  const limit = now - seconds * 1000;
  let visible = 0;
  for (const row of rows()) {
    if (!arrivedAt.has(row)) arrivedAt.set(row, now);
    const at = arrivedAt.get(row);
    const faded = at < limit;
    setMark(row, FADED_ATTR, faded);
    // Once faded out it leaves the layout: newer messages move up instead
    // of appearing below an empty gap.
    setMark(row, GONE_ATTR, at < limit - FADE_OUT_MS);
    if (!faded) visible++;
  }
  document.body.classList.toggle(IDLE_CLASS, visible === 0);
}

/** Shows the faded chat again (e.g. when the chat button is pressed). */
export function wakeChat() {
  arrivedAt = new WeakMap();
  rows().forEach(clearFade);
  document.body.classList.remove(IDLE_CLASS);
}

function onMutations(mutations) {
  for (const m of mutations) {
    for (const node of m.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches(MESSAGE_SELECTOR)) handleMessage(node, true);
      else {
        node.querySelectorAll(MESSAGE_SELECTOR).forEach((msg) => {
          handleMessage(msg, true);
        });
      }
    }
  }
}

function loadLogin() {
  const token = getAuthToken();
  if (!token || token === loginRequestedFor) return;
  loginRequestedFor = token;
  window
    .fetch(twitchGraphQLEndpoint, {
      method: 'POST',
      headers: { 'Client-Id': tvClientId, Authorization: token },
      body: JSON.stringify({ query: 'query { currentUser { login } }' })
    })
    .then((r) => r.json())
    .then((json) => {
      const name =
        json && json.data && json.data.currentUser
          ? json.data.currentUser.login
          : null;
      if (!name) return;
      login = name.toLowerCase();
      if (chat) {
        chat.querySelectorAll(MESSAGE_SELECTOR).forEach((msg) => {
          handleMessage(msg, false);
        });
      }
    })
    .catch(() => {
      loginRequestedFor = null;
    });
}

function findChat() {
  if (configRead(HIGHLIGHT_MENTIONS)) loadLogin();
  const aside = document.querySelector(CHAT_SELECTOR);
  if (aside !== chat) {
    if (observer) observer.disconnect();
    chat = aside;
    observer = null;
    if (aside) {
      observer = new MutationObserver(onMutations);
      observer.observe(aside, { childList: true, subtree: true });
      aside.querySelectorAll(MESSAGE_SELECTOR).forEach((msg) => {
        handleMessage(msg, false);
      });
    }
  }
  // Messages are checked again every second: Twitch fills them in (badges,
  // images) after adding them, and re-renders them.
  if (chat && configRead(HIDE_BADGES)) {
    chat.querySelectorAll(MESSAGE_SELECTOR).forEach(markBadges);
  }
  fadeTick();
}

function applyBadges() {
  document.body.classList.toggle(HIDE_BADGES_CLASS, !!configRead(HIDE_BADGES));
}

export function initChatMessages() {
  applyBadges();
  configAddChangeListener(HIDE_BADGES, applyBadges);
  configAddChangeListener(HIGHLIGHT_MENTIONS, (evt) => {
    if (evt.detail.newValue || !chat) return;
    chat.querySelectorAll(`[${MENTION_ATTR}]`).forEach((row) => {
      setMark(row, MENTION_ATTR, false);
    });
  });
  // A new fade time (or switching it off) starts from a full chat.
  configAddChangeListener(CHAT_FADE, wakeChat);
  setInterval(findChat, TICK_MS);
}
