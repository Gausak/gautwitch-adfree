// "Tamaño de la interfaz de Twitch" shrinks the client (its rem base), but
// the client lays out and virtualises every row from fixed configs such as
// { cardsPerRow: 4, widthRem: 24.67 }: at 80 % the cards get smaller and the
// same 4-5 still show, leaving the right side empty until the focus moves.
// The configs live in the client's webpack modules, so each module factory
// is wrapped as its chunk is pushed, and once it has run, any exported row
// config gets its cardsPerRow scaled (4 → 5 at 80 %, 4 → 3 at 120 %...).
// The value is read at start-up: a new size applies after a reload.

import { configRead } from '../config.js';
import { UI_SCALE } from '../constants/config.constants.js';

const CHUNK_GLOBAL = 'webpackChunk_N_E';
const done = new WeakSet();

/** Cards per row for a row config made for 100 %, at `factor` (0.8 = 80 %). */
export function scaledCardsPerRow(cardsPerRow, factor) {
  if (!(factor > 0) || factor === 1) return cardsPerRow;
  return Math.max(1, Math.floor(cardsPerRow / factor + 0.01));
}

function isRowConfig(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof value.cardsPerRow === 'number' &&
    typeof value.widthRem === 'number'
  );
}

export function scaleExports(exports, factor) {
  if (!exports || typeof exports !== 'object') return;
  for (const key of Object.keys(exports)) {
    let value;
    try {
      value = exports[key];
    } catch {
      continue;
    }
    if (!isRowConfig(value) || done.has(value)) continue;
    done.add(value);
    value.cardsPerRow = scaledCardsPerRow(value.cardsPerRow, factor);
  }
}

function wrapModules(modules, factor) {
  if (!modules || typeof modules !== 'object') return;
  for (const id of Object.keys(modules)) {
    const factory = modules[id];
    if (typeof factory !== 'function' || factory.tafWrapped) continue;
    const wrapped = function (module, ...rest) {
      const result = factory.call(this, module, ...rest);
      try {
        scaleExports(module && module.exports, factor);
      } catch {
        /* never break the client's module */
      }
      return result;
    };
    wrapped.tafWrapped = true;
    modules[id] = wrapped;
  }
}

/**
 * The chunk array: webpack's runtime replaces its push, and chunks call it
 * with [chunkIds, modules, runtime]. Every push is seen first.
 */
function hookChunkArray(array, factor) {
  for (const entry of array) wrapModules(entry && entry[1], factor);
  const ownPush = array.push;
  let runtimePush = null;
  Object.defineProperty(array, 'push', {
    configurable: true,
    get() {
      // Bound at read time: the runtime reads push once and keeps it as its
      // "parent" push, so that copy must not call the runtime back.
      const target = runtimePush || ownPush;
      return function push(...entries) {
        for (const entry of entries) wrapModules(entry && entry[1], factor);
        return target.apply(array, entries);
      };
    },
    set(value) {
      runtimePush = value;
    }
  });
}

/**
 * On the TV the user script can run after the client has already loaded and
 * run its modules, so wrapping new chunks is not enough. A chunk entry with
 * a runtime callback gets webpack's require: the modules whose source holds
 * a row config are required (cached exports if already run) and scaled; the
 * rest of the factories are wrapped for later.
 */
function patchThroughRuntime(array, factor) {
  array.push([
    [`taf-layout-scale-${Date.now()}`],
    {},
    (req) => {
      if (!req || !req.m) return;
      for (const id of Object.keys(req.m)) {
        let source;
        try {
          source = String(req.m[id]);
        } catch {
          continue;
        }
        if (
          source.indexOf('cardsPerRow:') === -1 ||
          source.indexOf('widthRem:') === -1
        ) {
          continue;
        }
        try {
          scaleExports(req(id), factor);
        } catch {
          /* leave the client alone */
        }
      }
      wrapModules(req.m, factor);
    }
  ]);
}

export function initLayoutScale() {
  let factor = 1;
  try {
    factor = Number(configRead(UI_SCALE)) / 100 || 1;
  } catch {
    return;
  }
  if (factor === 1) return;
  const existing = window[CHUNK_GLOBAL];
  if (Array.isArray(existing)) {
    hookChunkArray(existing, factor);
    patchThroughRuntime(existing, factor);
    return;
  }
  let array;
  Object.defineProperty(window, CHUNK_GLOBAL, {
    configurable: true,
    get() {
      return array;
    },
    set(value) {
      array = value;
      if (Array.isArray(value)) hookChunkArray(value, factor);
    }
  });
}
