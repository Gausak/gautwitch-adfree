import assert from 'node:assert/strict';
import test from 'node:test';

import { getLaunchChannel } from '../src/launch_params.js';
import {
  getAuthToken,
  getTwitchUsername,
  isChannelName
} from '../src/utils/utils.js';

test('reads the channel name of single-segment Twitch URLs', () => {
  assert.equal(getTwitchUsername('https://lg.tv.twitch.tv/canal'), 'canal');
  assert.equal(getTwitchUsername('https://www.twitch.tv/Canal_1/'), 'Canal_1');
  assert.equal(getTwitchUsername('https://lg.tv.twitch.tv/'), null);
  assert.equal(getTwitchUsername('https://lg.tv.twitch.tv/videos/123'), null);
  assert.equal(getTwitchUsername('https://example.com/canal'), null);
});

test('tells channels from Twitch pages', () => {
  assert.equal(isChannelName('canal'), true);
  for (const page of [
    'search',
    'Directory',
    'following',
    'login',
    'settings'
  ]) {
    assert.equal(isChannelName(page), false, page);
  }
  assert.equal(isChannelName(null), false);
});

test('builds the OAuth header from the auth-token cookie', (t) => {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = { cookie: 'a=1; auth-token=abc123; b=2' };
  assert.equal(getAuthToken(), 'OAuth abc123');
  globalThis.document = { cookie: 'a=1; b=2' };
  assert.equal(getAuthToken(), undefined);
  globalThis.document = { cookie: '' };
  assert.equal(getAuthToken(), undefined);
});

test('takes the launch channel from webOS params or the page URL', () => {
  assert.equal(getLaunchChannel({ channel: 'canal' }, ''), 'canal');
  assert.equal(getLaunchChannel('{"channel":"canal"}', ''), 'canal');
  assert.equal(getLaunchChannel('not json', '?channel=otro'), 'otro');
  assert.equal(getLaunchChannel({}, '?x=1&channel=otro'), 'otro');
  assert.equal(getLaunchChannel(undefined, ''), '');
  assert.equal(getLaunchChannel(null, undefined), '');
});
