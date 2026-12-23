import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
const { SHIFT_STEPS, shouldDim } = await import('../src/scripts/oled_care.js');

test('menus left alone dim; a playing stream never does', () => {
  const base = { enabled: true, idleMs: 3 * 60 * 1000 };
  assert.equal(
    shouldDim({ ...base, onChannelPage: false, playing: true }),
    true
  );
  assert.equal(
    shouldDim({ ...base, onChannelPage: true, playing: false }),
    true
  );
  assert.equal(
    shouldDim({ ...base, onChannelPage: true, playing: true }),
    false
  );
  assert.equal(
    shouldDim({ ...base, idleMs: 60000, onChannelPage: false, playing: false }),
    false
  );
  assert.equal(
    shouldDim({
      ...base,
      enabled: false,
      onChannelPage: false,
      playing: false
    }),
    false
  );
});

test('the chat moves round a small square, never off screen', () => {
  for (const [x, y] of SHIFT_STEPS) {
    assert.ok(x >= 0 && x <= 8 && y >= 0 && y <= 8);
  }
  assert.equal(new Set(SHIFT_STEPS.map(String)).size, SHIFT_STEPS.length);
});
