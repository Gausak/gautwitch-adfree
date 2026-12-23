// Settings panel (RED remote button): a full-height side panel with one tab
// per section. It docks on the side away from the chat, so chat changes are
// seen live while adjusting them. Everything is driven by the remote: the
// panel keeps its own focus (no DOM focus juggling with Twitch's client).

import iconSvg from '../../assets/icon.svg?raw';
import { configAddChangeListener, configRead, configWrite } from '../config.js';
import {
  ACTION_RESET_CONFIG,
  ACTION_UPDATE,
  CHAT_POSITION,
  ENABLE_CHAT_OVERLAY,
  PANEL_SCALE,
  QUALITY,
  UI_SCALE,
  SECTIONS,
  configOptions
} from '../constants/config.constants.js';
import { APP_NAME, APP_VERSION } from '../constants/global.constants.js';
import { language, show, t } from '../i18n/index.js';
import { currentChannel } from '../utils/utils.js';
import { adStats, hookProblems } from './diagnostics.js';
import {
  checkForUpdate,
  installUpdate,
  onUpdateChange,
  updateNotes,
  updateState
} from './updater.js';

const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  OK: 13,
  BACK: 461,
  ESCAPE: 27,
  BACKSPACE: 8,
  RED: 403
};
const CLOSE_KEYS = new Set([KEY.BACK, KEY.ESCAPE, KEY.BACKSPACE, KEY.RED]);
const HANDLED_KEYS = new Set([
  KEY.LEFT,
  KEY.UP,
  KEY.RIGHT,
  KEY.DOWN,
  KEY.OK,
  ...CLOSE_KEYS
]);
/** The reset row waits this long for the confirming OK. */
const CONFIRM_MS = 3000;
/** The reset row says it is done for this long. */
const DONE_MS = 2500;

/** Chat settings that only matter with the chat over the video. */
const OVERLAY_ONLY = new Set(
  Object.keys(configOptions).filter(
    (k) => configOptions[k].section === 'chat' && k !== ENABLE_CHAT_OVERLAY
  )
);
OVERLAY_ONLY.delete('highlightMentions');
OVERLAY_ONLY.delete('hideBadges');

let panel = null;
let tabsEl = null;
let listEl = null;
let statusEl = null;
let statsEl = null;
let footEl = null;
let visible = false;
const focus = { tab: 0, row: -1 };
let resetState = null;
let resetTimer = null;
let qualityAtOpen = null;
let uiScaleAtOpen = null;
let languageAtOpen = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Node.replaceChildren() needs Chromium 86; webOS 5 has 68. */
function setChildren(parent, children) {
  while (parent.firstChild) parent.removeChild(parent.firstChild);
  for (const child of children) parent.appendChild(child);
}

function keysOf(sectionIndex) {
  const section = SECTIONS[sectionIndex][0];
  return Object.keys(configOptions).filter(
    (k) => configOptions[k].section === section
  );
}

function kindOf(key) {
  const option = configOptions[key];
  if (option.action) return 'action';
  if (typeof option.default === 'boolean') return 'toggle';
  if (option.options) return 'choice';
  return 'number';
}

function isMuted(key) {
  return OVERLAY_ONLY.has(key) && !configRead(ENABLE_CHAT_OVERLAY);
}

/** What the menu shows for a value: its label (translated), or itself. */
function optionLabel(option, value) {
  const label = option.labels && option.labels[value];
  return label ? t(label) : value;
}

// #region Values
function change(key, dir) {
  const option = configOptions[key];
  const kind = kindOf(key);
  if (kind === 'toggle') {
    configWrite(key, !configRead(key));
  } else if (kind === 'choice') {
    const { options } = option;
    const idx = Math.max(0, options.indexOf(String(configRead(key))));
    configWrite(key, options[(idx + dir + options.length) % options.length]);
  } else if (kind === 'number') {
    const step = option.step || 1;
    const min = option.min || 0;
    const max = option.max === undefined ? Infinity : option.max;
    const value = Number(configRead(key)) + dir * step;
    configWrite(key, Math.min(max, Math.max(min, value)));
  }
}

function resetAll() {
  for (const key of Object.keys(configOptions)) {
    if (configOptions[key].default !== null) {
      configWrite(key, configOptions[key].default);
    }
  }
}

function activateReset() {
  clearTimeout(resetTimer);
  if (resetState === 'confirm') {
    resetAll();
    resetState = 'done';
    resetTimer = setTimeout(() => {
      resetState = null;
      render();
    }, DONE_MS);
  } else {
    resetState = 'confirm';
    resetTimer = setTimeout(() => {
      resetState = null;
      render();
    }, CONFIRM_MS);
  }
  render();
}

function activate(key) {
  if (key === ACTION_RESET_CONFIG) activateReset();
  else if (key === ACTION_UPDATE) {
    if (updateState().phase === 'available') installUpdate();
    else checkForUpdate();
  }
}
// #endregion

// #region Rendering
/** The update row: { title, help, button } for the state it is in. */
function updateRow() {
  const { phase, update, text } = updateState();
  const version = APP_VERSION;
  const row = {
    title: t('update.title'),
    help: t('update.installed', { version }),
    button: t('update.search')
  };
  if (phase === 'checking') row.help = t('update.checking');
  else if (phase === 'latest') row.help = t('update.latest', { version });
  else if (phase === 'offline') row.help = t('update.offline');
  else if (phase === 'rejected') row.help = t('update.rejected');
  else if (update) {
    row.title = t('update.titleNew', { version: update.version });
    row.help = text ? show(text) : updateNotes(update).join(' · ');
    row.button = phase === 'installing' ? '…' : t('update.install');
  }
  return row;
}

function control(key) {
  const option = configOptions[key];
  const kind = kindOf(key);
  const box = el('div', `taf-ctl taf-ctl--${kind}`);

  if (kind === 'toggle') {
    const on = configRead(key) === true;
    const sw = el('span', `taf-switch${on ? ' is-on' : ''}`);
    sw.appendChild(el('i'));
    box.append(
      sw,
      el('span', 'taf-ctl__label', t(on ? 'panel.yes' : 'panel.no'))
    );
  } else if (kind === 'choice') {
    const value = String(configRead(key));
    const dots = el('span', 'taf-dots');
    for (const o of option.options) {
      dots.appendChild(el('i', o === value ? 'is-on' : ''));
    }
    box.append(
      el('b', 'taf-arrow', '‹'),
      el('span', 'taf-ctl__value', optionLabel(option, value)),
      el('b', 'taf-arrow', '›'),
      dots
    );
  } else if (kind === 'number') {
    const value = Number(configRead(key));
    const min = option.min || 0;
    const max = option.max === undefined ? value : option.max;
    const bar = el('span', 'taf-bar');
    const fill = el('i');
    fill.style.width = `${max > min ? ((value - min) / (max - min)) * 100 : 100}%`;
    bar.appendChild(fill);
    box.append(
      el('b', 'taf-arrow', '‹'),
      el('span', 'taf-ctl__value', `${value} ${option.unit || ''}`.trim()),
      el('b', 'taf-arrow', '›'),
      bar
    );
  } else {
    const state = key === ACTION_RESET_CONFIG ? resetState : null;
    let text = 'OK';
    if (key === ACTION_UPDATE) text = updateRow().button;
    else if (state) text = t(`panel.${state}`);
    box.appendChild(el('span', `taf-button${state ? ' is-armed' : ''}`, text));
  }
  return box;
}

function row(key, index) {
  const option = configOptions[key];
  const classes = ['taf-row'];
  if (focus.row === index) classes.push('is-focused');
  if (isMuted(key)) classes.push('is-muted');
  const node = el('div', classes.join(' '));
  const text = el('div', 'taf-row__text');
  let title = t(option.title);
  let help = option.help ? t(option.help) : '';
  if (key === ACTION_UPDATE) ({ title, help } = updateRow());
  if (isMuted(key)) help = t('panel.overlayOnly');
  text.appendChild(el('div', 'taf-row__title', title));
  if (help) text.appendChild(el('div', 'taf-row__help', help));
  node.append(text, control(key));
  return node;
}

function statusText() {
  const broken = hookProblems();
  statusEl.classList.toggle('is-bad', broken.length > 0);
  statusEl.textContent =
    broken.length === 0
      ? t('panel.blocking')
      : t('panel.blockingBroken', { list: broken.join(', ') });
  const stats = adStats();
  statsEl.textContent = t('panel.stats', stats);
}

function dockSide() {
  // Away from the chat: Twitch's own chat column and the overlay default to
  // the right; only an overlay on the left sends the panel right.
  const leftChat =
    configRead(ENABLE_CHAT_OVERLAY) &&
    /Left$/.test(String(configRead(CHAT_POSITION)));
  panel.classList.toggle('taf-panel--right', leftChat);
}

// zoom scales the whole panel (it is sized in vh/vw) and keeps it full height.
function applyScale() {
  panel.style.zoom = String(Number(configRead(PANEL_SCALE)) / 100 || 1);
}

function footer() {
  const items = [
    ['▲▼', 'keys.move'],
    ['◀▶', 'keys.change'],
    ['OK', 'keys.ok'],
    ['', 'keys.close']
  ].map(([keyText, what]) => {
    const item = el('span', 'taf-keys__item');
    item.append(el('kbd', keyText ? '' : 'taf-kbd-red', keyText), t(what));
    return item;
  });
  items.push(el('span', 'taf-keys__ver', `v${APP_VERSION}`));
  setChildren(footEl, items);
}

function render() {
  if (!panel || !visible) return;
  applyScale();
  dockSide();
  statusText();
  footer();
  // The right letters for the language (Chinese and Japanese share some).
  panel.lang = language();
  panel.setAttribute('aria-label', t('panel.name'));

  setChildren(
    tabsEl,
    SECTIONS.map(([section, title], i) => {
      const classes = ['taf-tab'];
      if (i === focus.tab) classes.push('is-active');
      if (i === focus.tab && focus.row < 0) classes.push('is-focused');
      if (section === 'misc' && updateState().update) classes.push('has-news');
      return el('span', classes.join(' '), t(title));
    })
  );

  const keys = keysOf(focus.tab);
  const rows = keys.map(row);
  if (SECTIONS[focus.tab][0] === 'misc') {
    rows.push(el('div', 'taf-credit', t('about.credit')));
  }
  setChildren(listEl, rows);
  const focused = listEl.querySelector('.is-focused');
  if (focused && focused.scrollIntoView) {
    focused.scrollIntoView({ block: 'nearest' });
  }
}
// #endregion

// #region Remote
function onKey(evt) {
  if (!visible) return;
  // The number keys (Twitch's menu shortcuts) do nothing behind the panel.
  if (evt.keyCode >= 48 && evt.keyCode <= 57) {
    evt.preventDefault();
    evt.stopImmediatePropagation();
    return;
  }
  if (!HANDLED_KEYS.has(evt.keyCode)) return;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  if (evt.type !== 'keydown') return;

  if (CLOSE_KEYS.has(evt.keyCode)) {
    showSettingsPanel(false);
    return;
  }
  const keys = keysOf(focus.tab);
  const key = keys[focus.row];

  switch (evt.keyCode) {
    case KEY.UP:
      focus.row = Math.max(-1, focus.row - 1);
      break;
    case KEY.DOWN:
      focus.row = Math.min(keys.length - 1, focus.row + 1);
      break;
    case KEY.LEFT:
    case KEY.RIGHT: {
      const dir = evt.keyCode === KEY.RIGHT ? 1 : -1;
      if (focus.row < 0) {
        focus.tab = (focus.tab + dir + SECTIONS.length) % SECTIONS.length;
      } else if (key && kindOf(key) !== 'action') {
        change(key, dir);
      }
      break;
    }
    case KEY.OK:
      if (focus.row < 0) focus.row = 0;
      else if (key && kindOf(key) === 'action') activate(key);
      else if (key) change(key, 1);
      break;
    default:
      break;
  }
  render();
}
// #endregion

/**
 * Show or hide the settings panel.
 * @param {boolean} [show=true]
 */
export function showSettingsPanel(show = true) {
  if (!panel || show === visible) return;
  visible = show;
  panel.classList.toggle('is-open', show);
  if (show) {
    qualityAtOpen = configRead(QUALITY);
    uiScaleAtOpen = configRead(UI_SCALE);
    languageAtOpen = language();
    focus.row = -1;
    render();
    return;
  }
  resetState = null;
  clearTimeout(resetTimer);
  // The quality only applies when the player loads the stream again.
  // How many cards fit in a row is read when Twitch loads (layout_scale.js),
  // and so is the language of its menus (twitch_language.js).
  if (configRead(UI_SCALE) !== uiScaleAtOpen || language() !== languageAtOpen) {
    window.location.reload();
    return;
  }
  if (configRead(QUALITY) !== qualityAtOpen && currentChannel()) {
    window.location.reload();
  }
}

export function isSettingsPanelOpen() {
  return visible;
}

/** Opens the settings on the update's row. */
export function showUpdateRow() {
  showSettingsPanel(true);
  focus.tab = SECTIONS.findIndex(([section]) => section === 'misc');
  focus.row = keysOf(focus.tab).indexOf(ACTION_UPDATE);
  render();
}

export function toggleSettingsPanel() {
  showSettingsPanel(!visible);
}

export function initSettingsPanel() {
  if (panel) return;
  panel = el('div', 'taf-panel');
  panel.setAttribute('role', 'dialog');

  const head = el('header', 'taf-panel__head');
  const mark = el('div', 'taf-mark');
  mark.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(iconSvg.trim())}")`;
  const brand = el('div', 'taf-brand');
  brand.appendChild(el('div', 'taf-brand__name', APP_NAME));
  statusEl = el('div', 'taf-status');
  brand.appendChild(statusEl);
  statsEl = el('div', 'taf-stats');
  brand.appendChild(statsEl);
  head.append(mark, brand);

  tabsEl = el('nav', 'taf-tabs');
  listEl = el('div', 'taf-list');

  footEl = el('footer', 'taf-keys');

  panel.append(head, tabsEl, listEl, footEl);
  document.body.appendChild(panel);

  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, onKey, true);
  }
  for (const key of Object.keys(configOptions)) {
    configAddChangeListener(key, () => render());
  }
  onUpdateChange(() => render());
}
