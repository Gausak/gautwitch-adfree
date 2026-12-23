// Calls to the TV's own services (Luna) from the page.

/** Runs a command through the Homebrew Channel (root on a rooted TV). */
export const HB_EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
export const HB_INSTALL = 'luna://org.webosbrew.hbchannel.service/install';
const CALL_TIMEOUT_MS = 4000;

/** Subscriptions in use: a bridge nobody holds can be collected. */
const open = new Set();

/**
 * Calls a service that answers several times. `onAnswer` gets every parsed
 * answer; the returned function ends the subscription.
 */
export function lunaSubscribe(uri, params, onAnswer) {
  if (typeof window.WebOSServiceBridge !== 'function') return null;
  const bridge = new window.WebOSServiceBridge();
  open.add(bridge);
  bridge.onservicecallback = (text) => {
    if (!open.has(bridge)) return;
    let answer;
    try {
      answer = JSON.parse(text);
    } catch {
      return;
    }
    if (answer) onAnswer(answer);
  };
  bridge.call(uri, JSON.stringify({ ...params, subscribe: true }));
  return () => {
    open.delete(bridge);
    if (typeof bridge.cancel === 'function') bridge.cancel();
  };
}

/** One call, one answer (null if there is none in time). */
export function lunaCall(uri, params) {
  return new Promise((resolve) => {
    if (typeof window.WebOSServiceBridge !== 'function') {
      resolve(null);
      return;
    }
    const bridge = new window.WebOSServiceBridge();
    const timer = setTimeout(() => resolve(null), CALL_TIMEOUT_MS);
    bridge.onservicecallback = (text) => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    };
    bridge.call(uri, JSON.stringify(params));
  });
}
