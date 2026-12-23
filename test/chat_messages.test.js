import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = globalThis.window || {};
const { isMention } = await import('../src/scripts/chat_messages.js');

test('a message mentions the user by name, with or without @', () => {
  assert.ok(isMention('pepe: hola @Gausak qué tal', 'gausak'));
  assert.ok(isMention('pepe: gausak, mira esto', 'gausak'));
  assert.ok(isMention('pepe: GAUSAK!!', 'gausak'));
});

test('no mention: other words, own messages, no user', () => {
  assert.ok(!isMention('pepe: gausakfan123 hola', 'gausak'));
  assert.ok(!isMention('pepe: elgausak', 'gausak'));
  assert.ok(!isMention('Gausak: hola a todos gausak', 'gausak'));
  assert.ok(!isMention('pepe: hola gausak', null));
  assert.ok(!isMention('sin separador gausak', 'gausak'));
});
