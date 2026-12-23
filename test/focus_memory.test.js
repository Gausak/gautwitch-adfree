import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
const { focusTowards } = await import('../src/scripts/focus_memory.js');

// A focus manager where only some ids exist yet.
function fakeBroadcaster(existing) {
  let current = 'ROOT.0.0';
  return {
    calls: [],
    getCurrentFocusId: () => current,
    focusElement(id) {
      this.calls.push(id);
      if (!existing.has(id)) throw new Error(`No area found for ${id}`);
      current = id;
    }
  };
}

test('focuses the card at once when its row exists', () => {
  const b = fakeBroadcaster(new Set(['ROOT.0.2.3']));
  assert.equal(focusTowards(b, 'ROOT.0.2.3'), true);
  assert.deepEqual(b.calls, ['ROOT.0.2.3']);
});

test('focuses the row first when the card is not created yet', () => {
  const existing = new Set(['ROOT.0.2']);
  const b = fakeBroadcaster(existing);
  assert.equal(focusTowards(b, 'ROOT.0.2.3'), false);
  assert.equal(b.getCurrentFocusId(), 'ROOT.0.2');
  existing.add('ROOT.0.2.3');
  assert.equal(focusTowards(b, 'ROOT.0.2.3'), true);
});

test('nothing reachable: leaves the focus alone', () => {
  const b = fakeBroadcaster(new Set());
  assert.equal(focusTowards(b, 'ROOT.0.2.3'), false);
  assert.equal(b.getCurrentFocusId(), 'ROOT.0.0');
});

const { cardFocusId, pickCardId } = await import(
  '../src/scripts/focus_memory.js'
);

test("a card's focus id comes from its React props", () => {
  const fiber = {
    memoizedProps: {},
    return: {
      memoizedProps: { focusIndex: 3 },
      return: {
        memoizedProps: { focusIndex: 9 },
        return: { memoizedProps: { value: { parentFocusId: 'ROOT.0.2' } } }
      }
    }
  };
  assert.equal(cardFocusId({ __reactFiber$x: fiber }), 'ROOT.0.2.3');
  assert.equal(cardFocusId({}), null);
});

test('the same channel in several rows: the row it was opened from', () => {
  assert.equal(
    pickCardId(['ROOT.0.0.4', 'ROOT.0.2.1'], 'ROOT.0.2.3'),
    'ROOT.0.2.1'
  );
  assert.equal(pickCardId(['ROOT.0.0.4'], 'ROOT.0.2.3'), 'ROOT.0.0.4');
  assert.equal(pickCardId([], 'ROOT.0.2.3'), null);
});

const { locateInData } = await import('../src/scripts/focus_memory.js');

const ch = (id, name) => ({ broadcaster: { id, displayName: name } });

test('the channel is found in the page data, in any row', () => {
  const shelves = [
    { cards: [ch('1', 'A'), ch('2', 'B')] },
    { cards: [{ name: 'game' }, ch('3', 'C'), ch('4', 'D')] }
  ];
  const target = { href: '/d', channelId: '4' };
  assert.equal(
    locateInData({ row: null, shelves }, 'ROOT.0.1.0.3', target),
    'ROOT.0.1.1.2'
  );
  assert.equal(
    locateInData({ row: null, shelves }, 'ROOT.0.1.0.3', {
      href: '/z',
      channelId: '9'
    }),
    null
  );
});

test('a grid page: the channel in its own list; by name without an id', () => {
  const row = [ch('1', 'A'), ch('2', 'Bee')];
  assert.equal(
    locateInData({ row, shelves: null }, 'ROOT.0.4.0', {
      href: '/bee',
      channelId: null
    }),
    'ROOT.0.4.1'
  );
});

test('in several rows: the row it was opened from, even if it moved', () => {
  const shelves = [
    { id: 'top', cards: [ch('4', 'D')] },
    { id: 'game', cards: [ch('1', 'A'), ch('4', 'D')] },
    { id: 'other', cards: [ch('4', 'D')] }
  ];
  // Opened from row "game" (it was row 2 then).
  assert.equal(
    locateInData({ row: null, shelves }, 'R.L.0.0', {
      id: 'R.L.2.5',
      href: '/d',
      channelId: '4',
      shelfId: 'game'
    }),
    'R.L.1.1'
  );
  // Row unknown: the nearest to the old position.
  assert.equal(
    locateInData({ row: null, shelves }, 'R.L.0.0', {
      id: 'R.L.2.5',
      href: '/d',
      channelId: '4',
      shelfId: null
    }),
    'R.L.2.0'
  );
});
