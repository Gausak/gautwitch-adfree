// "Volver a la misma tarjeta": coming back from a channel, Twitch's client
// puts the focus on the first card again. The client's own focus manager
// (one "broadcaster" per page, found through React's context) can focus any
// element by its id ("ROOT.0.0.1.0.2.3": row 2, card 3), so the id is noted
// when OK opens a card and focused again on the way back: the focus simply
// appears there, in one frame, without walking along the rows.
// Twitch often reorders a list when it loads it again, so the channel is
// looked for in the list's own data (the React props of the shelves hold
// every row's channels, rendered or not, in focus order): its row and card
// are known at once, without rendering or walking anything. A rendered card
// of the channel is the second choice, the old position the last.

import { configRead } from '../config.js';
import { FOCUS_MEMORY } from '../constants/config.constants.js';
import { currentChannel, isChannelName } from '../utils/utils.js';

const OK_KEY = 13;
const WATCH_MS = 200;
/** How long the list gets to load before giving up. */
const RESTORE_WAIT_MS = 6000;
/** Frames the found row and card get to be created and focused. */
const FOCUS_FRAMES = 40;
const POSITION_FRAMES = 20;
/** Twitch refreshes the rows just after showing them: the focus stays with
 * the channel's card for this long if it gets moved. */
const KEEP_MS = 2500;
const HIDE_CLASS = 'taf-restoring-focus';
const FIBER_DEPTH = 40;

/** { from, id, href, channelId, shelfId } of the card opened, or null. */
let saved = null;
let lastPath = '';
let restoring = false;

/** The client's focus manager, from the React context above `node`. */
function broadcasterFrom(node) {
  if (!node) return null;
  const key = Object.keys(node).find((k) => k.startsWith('__reactFiber'));
  let fiber = key ? node[key] : null;
  while (fiber) {
    const value = fiber.memoizedProps && fiber.memoizedProps.value;
    const broadcaster = value && value.broadcaster;
    if (
      broadcaster &&
      typeof broadcaster.focusElement === 'function' &&
      typeof broadcaster.getCurrentFocusId === 'function'
    ) {
      return broadcaster;
    }
    fiber = fiber.return;
  }
  return null;
}

/**
 * The focus id of a rendered card: its own focusIndex under the nearest
 * focus area above it ("ROOT.0.0.1.0.2" + 3). null if the props changed.
 */
export function cardFocusId(link) {
  const key = Object.keys(link).find((k) => k.startsWith('__reactFiber'));
  let fiber = key ? link[key] : null;
  let index = null;
  for (let depth = 0; fiber && depth < FIBER_DEPTH; depth++) {
    const props = fiber.memoizedProps || {};
    if (index === null && typeof props.focusIndex === 'number') {
      index = props.focusIndex;
    }
    const parent = props.value && props.value.parentFocusId;
    if (index !== null && typeof parent === 'string') {
      return `${parent}.${index}`;
    }
    fiber = fiber.return;
  }
  return null;
}

/** Among the focus ids of a channel's cards, the one in the row of `id`. */
export function pickCardId(ids, id) {
  const row = id.slice(0, id.lastIndexOf('.'));
  return (
    ids.find((x) => x === id) ||
    ids.find((x) => x.slice(0, x.lastIndexOf('.')) === row) ||
    ids[0] ||
    null
  );
}

function channelCardId(target) {
  const ids = Array.from(document.querySelectorAll('main a[href]'))
    .filter((a) => a.getAttribute('href') === target.href)
    .map(cardFocusId)
    .filter(Boolean);
  return pickCardId(ids, target.id);
}

function fiberOf(node) {
  const key = node
    ? Object.keys(node).find((k) => k.startsWith('__reactFiber'))
    : null;
  return key ? node[key] : null;
}

function isChannelItem(item) {
  return !!(item && item.broadcaster && item.broadcaster.id);
}

/**
 * The data above a rendered card: `row`, the channels of its own row (or
 * grid), and `shelves`, the rows of the page ({ cards } each), if it has rows.
 */
function listsAbove(card) {
  let fiber = fiberOf(card);
  let row = null;
  for (let depth = 0; fiber && depth < 3 * FIBER_DEPTH; depth++) {
    const items = fiber.memoizedProps && fiber.memoizedProps.items;
    if (Array.isArray(items) && items.length) {
      if (items[0] && Array.isArray(items[0].cards))
        return { row, shelves: items };
      if (!row && items.some(isChannelItem)) row = items;
    }
    fiber = fiber.return;
  }
  return { row, shelves: null };
}

function sameChannel(item, target) {
  if (!isChannelItem(item)) return false;
  if (target.channelId) return item.broadcaster.id === target.channelId;
  const name = String(item.broadcaster.displayName || '').toLowerCase();
  return `/${name}` === target.href;
}

/**
 * Where the channel is now, from the data: the focus id of its card, or
 * null. `cardId` is the focus id of the rendered card the data was read
 * from (its row is `row`; its row's list is `shelves`).
 */
export function locateInData({ row, shelves }, cardId, target) {
  if (!cardId) return null;
  const parts = cardId.split('.');
  if (shelves) {
    // A channel can be in several rows: the row it was opened from (by its
    // id: Twitch may have moved the row), else the nearest to where it was.
    const listId = parts.slice(0, -2).join('.');
    const oldRow = Number(String(target.id).split('.').slice(-2)[0]) || 0;
    const rows = shelves
      .map((shelf, r) => ({ shelf, r }))
      .sort(
        (a, b) =>
          (b.shelf && b.shelf.id === target.shelfId) -
            (a.shelf && a.shelf.id === target.shelfId) ||
          Math.abs(a.r - oldRow) - Math.abs(b.r - oldRow)
      );
    for (const { shelf, r } of rows) {
      const cards = (shelf && shelf.cards) || [];
      const i = cards.findIndex((item) => sameChannel(item, target));
      if (i >= 0) return `${listId}.${r}.${i}`;
    }
    return null;
  }
  if (row) {
    const i = row.findIndex((item) => sameChannel(item, target));
    if (i >= 0) return `${parts.slice(0, -1).join('.')}.${i}`;
  }
  return null;
}

/** The channel's place in the current list, read from any rendered card. */
function locateNow(target) {
  const card = Array.from(document.querySelectorAll('main a[href]')).find(
    (a) => CHANNEL_CARD.test(a.getAttribute('href') || '') && cardFocusId(a)
  );
  return card
    ? locateInData(listsAbove(card), cardFocusId(card), target)
    : null;
}

function findBroadcaster() {
  return (
    broadcasterFrom(document.activeElement) ||
    broadcasterFrom(document.querySelector('main'))
  );
}

/**
 * Focuses `id`, or as deep towards it as exists yet (a row is only created
 * once the list has scrolled to it). True once `id` itself is focused.
 */
export function focusTowards(broadcaster, id) {
  try {
    broadcaster.focusElement(id);
    return broadcaster.getCurrentFocusId() === id;
  } catch {
    /* not there yet: its row first */
  }
  const parts = id.split('.');
  for (let n = parts.length - 1; n > 1; n--) {
    try {
      broadcaster.focusElement(parts.slice(0, n).join('.'));
      return false;
    } catch {
      /* a level higher */
    }
  }
  return false;
}

const CHANNEL_CARD = /^\/\w+$/;

function hasChannelCards() {
  return Array.from(document.querySelectorAll('main a[href]')).some((a) =>
    CHANNEL_CARD.test(a.getAttribute('href') || '')
  );
}

const frame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });

function focusChannelCard(broadcaster, target) {
  const id = channelCardId(target);
  if (!id) return false;
  broadcaster.focusElement(id);
  return true;
}

/**
 * Focuses `id` (its row first if needed) until the channel's card is the
 * focused one. True if it got there.
 */
async function focusFound(broadcaster, id, target, aborted) {
  for (let i = 0; i < FOCUS_FRAMES && !aborted(); i++) {
    if (focusTowards(broadcaster, id) && focusedHref() === target.href) {
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await frame();
  }
  return false;
}

/** Data first, then a rendered card of the channel. */
async function focusChannel(broadcaster, target, aborted) {
  const id = locateNow(target);
  if (id && (await focusFound(broadcaster, id, target, aborted))) return true;
  return focusChannelCard(broadcaster, target);
}

function focusedHref() {
  const el = document.activeElement;
  const card = el && el.closest ? el.closest('main a[href]') : null;
  return card ? card.getAttribute('href') : null;
}

/**
 * The rows may be refreshed under the focus (Twitch reloads them just after
 * showing them, often in another order): the focus follows the channel.
 */
async function keepOnChannel(broadcaster, target, aborted) {
  const until = Date.now() + KEEP_MS;
  while (Date.now() < until && !aborted()) {
    // eslint-disable-next-line no-await-in-loop
    await frame();
    if (focusedHref() === target.href) continue;
    document.documentElement.classList.add(HIDE_CLASS);
    try {
      // eslint-disable-next-line no-await-in-loop
      await focusChannel(broadcaster, target, aborted);
    } catch {
      /* that card is gone again */
    } finally {
      document.documentElement.classList.remove(HIDE_CLASS);
    }
  }
}

async function restore(target) {
  restoring = true;
  let userKey = false;
  const onUserKey = (evt) => {
    if (evt.isTrusted) userKey = true;
  };
  window.addEventListener('keydown', onUserKey, true);
  const root = document.documentElement;
  const started = Date.now();
  const aborted = () =>
    userKey ||
    window.location.pathname !== target.from ||
    Date.now() - started > RESTORE_WAIT_MS;
  try {
    // Until the list shows its cards the rows are not registered and the
    // client is still placing its own focus.
    let broadcaster = null;
    while (!broadcaster) {
      if (aborted()) return;
      // (channel cards: right after going back the channel's own page, with
      // its other links, is still on screen)
      if (hasChannelCards()) broadcaster = findBroadcaster();
      // eslint-disable-next-line no-await-in-loop
      if (!broadcaster) await frame();
    }
    // The list stays hidden while the card is looked for, so nothing is
    // seen moving: it shows up with the focus already in place.
    root.classList.add(HIDE_CLASS);
    const found = await focusChannel(broadcaster, target, aborted);
    if (found) {
      root.classList.remove(HIDE_CLASS);
      await keepOnChannel(broadcaster, target, aborted);
      return;
    }
    // The channel is not in the list any more: the old position.
    for (let i = 0; i < POSITION_FRAMES && !aborted(); i++) {
      if (focusTowards(broadcaster, target.id)) return;
      // eslint-disable-next-line no-await-in-loop
      await frame();
    }
  } catch {
    /* the client changed under us: leave its own focus */
  } finally {
    root.classList.remove(HIDE_CLASS);
    window.removeEventListener('keydown', onUserKey, true);
    restoring = false;
  }
}

function onKey(evt) {
  if (evt.keyCode !== OK_KEY || !evt.isTrusted || currentChannel()) return;
  const el = document.activeElement;
  const card = el && el.closest ? el.closest('main a[href]') : null;
  if (!card || !CHANNEL_CARD.test(card.getAttribute('href') || '')) return;
  try {
    const broadcaster = findBroadcaster();
    const id = broadcaster ? broadcaster.getCurrentFocusId() : null;
    const { row, shelves } = listsAbove(card);
    const parts = String(id).split('.');
    const item = row ? row[Number(parts[parts.length - 1])] : null;
    const shelf = shelves ? shelves[Number(parts[parts.length - 2])] : null;
    saved = id
      ? {
          from: window.location.pathname,
          id,
          href: card.getAttribute('href'),
          channelId: isChannelItem(item) ? item.broadcaster.id : null,
          shelfId: shelf && shelf.id ? shelf.id : null
        }
      : null;
  } catch {
    saved = null;
  }
}

function isChannelPath(path) {
  const m = /^\/(\w+)$/.exec(path);
  return !!m && isChannelName(m[1]);
}

function watch() {
  const path = window.location.pathname;
  if (path === lastPath) return;
  const leftChannel = isChannelPath(lastPath);
  lastPath = path;
  if (!saved || restoring || isChannelPath(path)) return;
  const target = saved;
  // Back on the list the channel was opened from: restore; any other menu
  // page: the noted card no longer applies.
  saved = null;
  if (path === target.from && leftChannel && configRead(FOCUS_MEMORY)) {
    restore(target);
  }
}

export function initFocusMemory() {
  lastPath = window.location.pathname;
  window.addEventListener('keydown', onKey, true);
  setInterval(watch, WATCH_MS);
}
