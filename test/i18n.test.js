import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

globalThis.window = {
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }
};
const { MESSAGES, join, msg, pickLanguage, show } = await import(
  '../src/i18n/index.js'
);
const { LANGUAGES } = await import('../src/constants/languages.js');
const { SECTIONS, configOptions } = await import(
  '../src/constants/config.constants.js'
);
const { CHAT_BUTTON_TEXTS, LIVE_TEXTS, RELOAD_TEXTS } = await import(
  '../src/constants/twitch_texts.js'
);

const params = (text) => (text.match(/\{\w+\}/g) || []).sort().join();
const sources = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((name) => `${dir}/${String(name).replace(/\\/g, '/')}`)
    .filter((name) => name.endsWith('.js'));

test('every language has every text, with the same parameters', () => {
  assert.deepEqual(Object.keys(MESSAGES), Object.keys(LANGUAGES));
  const keys = Object.keys(MESSAGES.es).sort();
  for (const [lang, messages] of Object.entries(MESSAGES)) {
    assert.deepEqual(Object.keys(messages).sort(), keys, lang);
    for (const key of keys) {
      assert.ok(messages[key].trim(), `${lang} ${key}`);
      assert.equal(
        params(messages[key]),
        params(MESSAGES.es[key]),
        `${lang} ${key}`
      );
    }
  }
});

test('every text the code asks for exists, and every text is used', () => {
  const code = sources('src')
    .filter((name) => !/src\/i18n\/(?!index)/.test(name))
    .map((name) => fs.readFileSync(name, 'utf8'))
    .join('\n');
  const known = new Set(Object.keys(MESSAGES.es));
  const groups = new Set(Array.from(known, (key) => key.split('.')[0]));
  const asked = new Set();
  for (const m of code.matchAll(/'([a-z]\w*)\.(\w+)'/gi)) {
    const key = `${m[1]}.${m[2]}`;
    if (!groups.has(m[1]) || m[2] === 'js') continue;
    asked.add(key);
    assert.ok(known.has(key), `unknown text: ${key}`);
  }
  // Built from the state of the reset row.
  asked.add('panel.confirm').add('panel.done');
  assert.deepEqual(
    Array.from(known).filter((key) => !asked.has(key)),
    []
  );
});

test('no text on screen is written in the code itself', () => {
  for (const name of sources('src/scripts')) {
    if (/ad_skip_core|patch_amazon_worker/.test(name)) continue;
    const code = fs.readFileSync(name, 'utf8');
    assert.doesNotMatch(code, /diagLog\(\s*['"`]/, name);
    assert.doesNotMatch(code, /textContent = ['"`]\w/, name);
  }
});

test('every setting and section has its texts', () => {
  for (const [, title] of SECTIONS) assert.ok(MESSAGES.es[title], title);
  for (const [key, option] of Object.entries(configOptions)) {
    assert.ok(MESSAGES.es[option.title], key);
    if (option.help) assert.ok(MESSAGES.es[option.help], key);
  }
  assert.deepEqual(
    SECTIONS.map(([section]) => section),
    ['look', 'playback', 'chat', 'misc']
  );
  assert.deepEqual(Object.keys(configOptions).slice(0, 2), [
    'language',
    'uiTheme'
  ]);
  assert.equal(configOptions.burnInShift, undefined);
});

test('the language of the TV, or the closest one, or English', () => {
  assert.equal(pickLanguage(['es-MX', 'en-US']), 'es');
  assert.equal(pickLanguage(['pt-PT']), 'pt-BR');
  assert.equal(pickLanguage(['pt-br']), 'pt-BR');
  assert.equal(pickLanguage(['zh-Hant-HK']), 'zh-TW');
  assert.equal(pickLanguage(['ko-KR', 'de']), 'de');
  assert.equal(pickLanguage(['ko-KR']), 'en');
  assert.equal(pickLanguage([]), 'en');
});

test('messages inside messages are translated together', () => {
  const text = [msg('time.seconds', { s: 3 }), ' ', join(['a', 'b'])];
  assert.equal(show(text, 'ja'), '3秒 a, b');
  const why = msg('why.now', { why: msg('why.ads') });
  assert.equal(show(why, 'es'), 'ahora con anuncios');
  assert.equal(show(why, 'en'), 'now with ads');
});

test("Twitch's own texts cover the languages of the app", () => {
  for (const text of ['Volver a cargar', 'Erneut laden', '再読み込み'])
    assert.ok(RELOAD_TEXTS.includes(text));
  for (const text of ['Ocultar chat', 'Скрыть чат', '隱藏聊天'])
    assert.ok(CHAT_BUTTON_TEXTS.includes(text));
  for (const text of ['EN DIRECTO', 'NA ŻYWO', 'CANLI'])
    assert.ok(LIVE_TEXTS.includes(text));
});
