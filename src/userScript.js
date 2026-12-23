// Order matters: the network hooks go first so ads are skipped even if a
// later module fails while starting.
import './scripts/network_hooks.js';
import './scripts/ui.js';
import './scripts/claim_community_points.js';
import './scripts/screen_saver_responder.js';
import { initLayoutScale } from './scripts/layout_scale.js';

// Before the client's own scripts run (the user script is injected first).
try {
  initLayoutScale();
} catch (e) {
  console.warn('[TAF] layout scale', e);
}
