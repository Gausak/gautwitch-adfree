// "New version" card: once per version, when the app shows a menu. Never over
// a stream, nor with the settings open.

import { APP_NAME } from '../constants/global.constants.js';
import { language, t } from '../i18n/index.js';
import { currentChannel, isAnyVideoPlaying } from '../utils/utils.js';
import { isIdleDimmed } from './oled_care.js';
import { isSettingsPanelOpen, showUpdateRow } from './settings_panel.js';
import {
  installUpdate,
  markSeen,
  onUpdateChange,
  updateNotes,
  updateState,
  wasSeen
} from './updater.js';

const LEFT = 37;
const RIGHT = 39;
const OK = 13;
const CLOSE_KEYS = new Set([461, 27, 8]);
const CHECK_MS = 2000;

let card = null;
/** 0: update, 1: not now. */
let focused = 0;
let waitTimer = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawFocus() {
  card.querySelectorAll('.taf-card__button').forEach((b, i) => {
    b.classList.toggle('is-focused', i === focused);
  });
}

function close() {
  if (!card) return;
  card.remove();
  card = null;
}

function show(update) {
  markSeen(update.version);
  focused = 0;
  card = el('div', 'taf-card');
  card.lang = language();
  const box = el('div', 'taf-card__box');
  box.append(
    el('div', 'taf-card__app', APP_NAME),
    el('div', 'taf-card__title', t('card.title', { version: update.version }))
  );
  const notes = el('ul', 'taf-card__notes');
  for (const line of updateNotes(update)) notes.appendChild(el('li', '', line));
  if (notes.firstChild) box.appendChild(notes);
  const buttons = el('div', 'taf-card__buttons');
  buttons.append(
    el('span', 'taf-card__button', t('update.install')),
    el('span', 'taf-card__button', t('card.later'))
  );
  box.append(buttons, el('div', 'taf-card__hint', t('card.hint')));
  card.appendChild(box);
  document.body.appendChild(card);
  drawFocus();
}

/** Whether the card may show now. */
function isFree() {
  return (
    !document.hidden &&
    !currentChannel() &&
    !isAnyVideoPlaying() &&
    !isSettingsPanelOpen() &&
    !isIdleDimmed()
  );
}

function tryToShow() {
  const { phase, update } = updateState();
  if (phase !== 'available' || !update || wasSeen(update.version)) {
    clearInterval(waitTimer);
    waitTimer = null;
    return;
  }
  if (!card && isFree()) show(update);
}

function onState() {
  if (waitTimer || updateState().phase !== 'available') return;
  waitTimer = setInterval(tryToShow, CHECK_MS);
}

// The card keeps every key to itself while it is on screen.
function onKey(evt) {
  if (!card) return;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  if (evt.type !== 'keydown' || evt.repeat) return;
  if (evt.keyCode === LEFT) focused = 0;
  else if (evt.keyCode === RIGHT) focused = 1;
  else if (CLOSE_KEYS.has(evt.keyCode)) {
    close();
    return;
  } else if (evt.keyCode === OK) {
    const accepted = focused === 0;
    close();
    // The settings show how it goes.
    if (accepted) {
      showUpdateRow();
      installUpdate();
    }
    return;
  }
  drawFocus();
}

export function initUpdateCard() {
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, onKey, true);
  }
  onUpdateChange(onState);
}
