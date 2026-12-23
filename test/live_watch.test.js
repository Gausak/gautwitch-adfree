import assert from 'node:assert/strict';
import test from 'node:test';

// A fake page: the channel URL, the client's router, one <video> and a fake
// Hermes socket the test drives.
const sockets = [];
class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    sockets.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {}
  deliver(msg) {
    this.onmessage({ data: JSON.stringify(msg) });
  }
}

const video = {
  paused: false,
  seeking: false,
  readyState: 4,
  currentTime: 100,
  seekable: { length: 1, end: () => 106 }
};
const pushed = [];
let reloads = 0;
globalThis.WebSocket = FakeSocket;
globalThis.window = {
  location: {
    href: 'https://lg.tv.twitch.tv/fuente',
    reload: () => reloads++,
    assign: (u) => pushed.push(u)
  },
  next: { router: { push: (u) => (pushed.push(u), Promise.resolve()) } },
  fetch: () =>
    Promise.resolve({ json: () => ({ data: { user: { id: '42' } } }) }),
  localStorage: { getItem: () => null, setItem() {} }
};
globalThis.document = {
  hidden: false,
  querySelectorAll: () => [video],
  addEventListener() {}
};

const { check, initLiveWatch, pickFollowedLive } = await import(
  '../src/scripts/live_watch.js'
);

function notify(socket, subId, payload) {
  socket.deliver({
    type: 'notification',
    notification: {
      subscription: { id: subId },
      type: 'pubsub',
      pubsub: JSON.stringify(payload)
    }
  });
}

test('follows raids, reloads when the stream is back, catches up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  initLiveWatch();
  await new Promise((r) => setImmediate(r));
  const socket = sockets[0];
  assert.ok(socket, 'opens the Hermes socket for the channel');
  socket.deliver({ type: 'welcome' });
  const topics = socket.sent.map((m) => m.subscribe.pubsub.topic).sort();
  assert.deepEqual(topics, ['raid.42', 'video-playback-by-id.42']);

  // Raid: moves to the raided channel through the client's router.
  notify(socket, 'r', {
    type: 'raid_go_v2',
    raid: { target_login: 'Destino' }
  });
  t.mock.timers.tick(1500);
  assert.deepEqual(pushed, ['/destino']);
  notify(socket, 'r', { type: 'raid_go_v2', raid: { target_login: '../x' } });
  t.mock.timers.tick(1500);
  assert.equal(pushed.length, 1, 'ignores malformed logins');

  // Stream back while nothing plays: reload the channel.
  video.paused = true;
  notify(socket, 'v', { type: 'stream-up' });
  t.mock.timers.tick(8000);
  assert.equal(reloads, 1);
  video.paused = false;

  // Catching up: 4 samples of the normal 6 s latency, then 16 s behind.
  for (let i = 0; i < 4; i++) t.mock.timers.tick(2000);
  video.currentTime = 90;
  t.mock.timers.tick(2000);
  assert.equal(video.currentTime, 100, 'jumps back to its normal latency');
});

test('a socket gone silent is opened again', (t) => {
  t.mock.timers.enable({
    apis: ['Date', 'setTimeout', 'setInterval'],
    now: Date.now() + 10 * 60 * 1000
  });
  const before = sockets.length;
  check();
  assert.equal(sockets.length, before + 1);
  sockets[sockets.length - 1].deliver({
    type: 'welcome',
    welcome: { keepaliveSec: 15 }
  });
  check();
  assert.equal(sockets.length, before + 1, 'a live one is kept');
});

test('after the stream: the first live followed channel, not the one that ended', () => {
  const card = (href, text) => ({
    getAttribute: () => href,
    textContent: text
  });
  const links = [
    card('/fuente', 'Fuente EN DIRECTO 1200 espectadores'),
    card('/directory', 'Explorar'),
    card('/apagado', 'Apagado Hace 3 días'),
    card('/otro', 'Otro EN DIRECTO 300 espectadores')
  ];
  assert.equal(pickFollowedLive(links, 'fuente'), 'otro');
  assert.equal(pickFollowedLive(links.slice(0, 3), 'fuente'), null);
});

test('live cards are told apart in every language', () => {
  const card = (login, textContent) => ({
    getAttribute: () => `/${login}`,
    textContent
  });
  const live = [
    'EN DIRECTOIbai1,2 mil espectadores',
    'LIVE Title 25 viewers',
    'Kanał 3,4 tys. widzów',
    'チャンネル120人が視聴中',
    '頻道 88 位觀眾',
    'В ЭФИРЕ Канал'
  ];
  for (const text of live)
    assert.equal(pickFollowedLive([card('uno', text)], 'otro'), 'uno', text);
  const off = [
    'Ibai En directo por última vez: hace 2 días',
    'Last live 3 hours ago',
    'LIVERPOOL fans',
    'seerfan 3'
  ];
  for (const text of off)
    assert.equal(pickFollowedLive([card('uno', text)], 'otro'), null, text);
});
