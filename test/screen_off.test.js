import assert from 'node:assert/strict';
import test from 'node:test';

// A fake webOS: the Homebrew Channel answers luna-send with `hbAnswer`.
const calls = [];
let hbAnswer = null;
class FakeBridge {
  call(uri, params) {
    calls.push({ uri, params: JSON.parse(params) });
    setImmediate(() => this.onservicecallback(JSON.stringify(hbAnswer)));
  }
}
const appended = [];
const listeners = {};
let cover = null;
globalThis.window = {
  WebOSServiceBridge: FakeBridge,
  addEventListener: (type, fn) => {
    listeners[type] = fn;
  }
};
globalThis.document = {
  body: {
    appendChild: (el) => {
      appended.push(el);
      cover = el;
    }
  },
  createElement: () => ({ style: {}, remove: () => (cover = null) }),
  getElementById: () => cover
};
globalThis.requestAnimationFrame = (fn) => fn();

const { initScreenOff, toggleScreenOff } = await import(
  '../src/scripts/screen_off.js'
);
initScreenOff();
const tick = () => new Promise((r) => setTimeout(r, 5));
const key = (type, keyCode = 405) => {
  const evt = {
    type,
    keyCode,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {}
  };
  listeners[type](evt);
  return evt;
};

test('turns the panel off through the Homebrew Channel', async () => {
  hbAnswer = { returnValue: true, stdoutString: '{ "returnValue": true }' };
  toggleScreenOff();
  await tick();
  assert.match(calls[0].uri, /hbchannel\.service\/exec$/);
  assert.match(calls[0].params.command, /tvpower\/power\/turnOffScreen '\{\}'/);
  assert.equal(appended.length, 0, 'no black cover needed');

  // Any key wakes it; that key, held and released, reaches nothing else.
  assert.ok(key('keydown', 40).prevented, 'the waking key does nothing else');
  await tick();
  assert.match(calls.at(-1).params.command, /turnOnScreen/);
  assert.ok(key('keydown', 40).prevented, 'its repeats are swallowed');
  assert.ok(key('keyup', 40).prevented, 'and so is its release');
  assert.ok(!key('keydown', 40).prevented, 'later keys work normally');
});

test('without the Homebrew Channel it covers the screen in black', async () => {
  hbAnswer = { returnValue: false };
  calls.length = 0;
  toggleScreenOff();
  await tick();
  assert.equal(calls.length, 2, 'tries both forms of the call');
  assert.equal(appended.length, 1);
  assert.equal(appended[0].style.cssText.includes('background:#000'), true);
  key('keydown');
  assert.equal(cover, null, 'any key brings the picture back');
  assert.ok(
    key('keyup').prevented,
    'releasing the screen-off button does not switch it off again'
  );
  assert.ok(!key('keydown').prevented, 'later keys work normally');
});
