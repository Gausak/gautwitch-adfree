import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
const { scaledCardsPerRow, scaleExports } = await import(
  '../src/scripts/layout_scale.js'
);

test('cards per row grow when the interface shrinks, and the other way', () => {
  assert.equal(scaledCardsPerRow(4, 0.8), 5);
  assert.equal(scaledCardsPerRow(8, 0.8), 10);
  assert.equal(scaledCardsPerRow(4, 0.9), 4);
  assert.equal(scaledCardsPerRow(8, 0.9), 8);
  assert.equal(scaledCardsPerRow(4, 1.2), 3);
  assert.equal(scaledCardsPerRow(4, 1), 4);
  assert.equal(scaledCardsPerRow(1, 3), 1);
});

test('only row configs in a module exports are scaled, once', () => {
  const row = { cardsPerRow: 4, horizontalPaddingRem: 1, widthRem: 24.6 };
  const other = { cardsPerRow: 4 };
  const exports = {};
  Object.defineProperty(exports, 'Po', { enumerable: true, get: () => row });
  Object.defineProperty(exports, 'x', { enumerable: true, get: () => other });
  Object.defineProperty(exports, 'bad', {
    enumerable: true,
    get: () => {
      throw new Error('tdz');
    }
  });
  scaleExports(exports, 0.8);
  scaleExports(exports, 0.8);
  assert.equal(row.cardsPerRow, 5);
  assert.equal(other.cardsPerRow, 4);
});
