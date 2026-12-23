import assert from 'node:assert/strict';
import test from 'node:test';

// Minimal page for the panel: a <pre> whose text the test reads.
const panel = { style: {}, textContent: '', remove() {} };
globalThis.requestAnimationFrame = (fn) => fn();
globalThis.HTMLVideoElement = class {};
globalThis.XMLHttpRequest = class {};
globalThis.window = globalThis;
globalThis.document = {
  cookie: 'language=es',
  body: { appendChild() {} },
  createElement: () => panel,
  querySelectorAll: () => [],
  addEventListener() {}
};

const { diagAdEvent, diagLog, toggleDiagnostics } = await import(
  '../src/scripts/diagnostics.js'
);

function shown() {
  toggleDiagnostics();
  const text = panel.textContent;
  toggleDiagnostics();
  return text;
}

test('core detail lines become status fields, not log lines', () => {
  diagAdEvent({
    type: 'log',
    text: 'master ibai: 6 calidades, player_type=embed, máx=FULL_HD (QUAD_HD: AUTHZ_NOT_LOGGED_IN)'
  });
  diagAdEvent({ type: 'log', text: 'calidad fijada en 1920x1080 60fps' });
  diagAdEvent({ type: 'log', text: 'token ibai: site -> embed' });
  diagAdEvent({ type: 'log', text: 'media ibai 1920x1080' });
  const text = shown();
  assert.match(text, /Canal: ibai {3}Calidad fijada: 1920x1080 60fps/);
  assert.match(text, /Tope de Twitch: 1080p \(2K: sin sesión iniciada\)/);
  assert.match(text, /\(nada todavía\)/);
  assert.doesNotMatch(text, /token|media ibai/);
});

test('one line per ad break with the backup used and what failed', () => {
  diagAdEvent({
    type: 'adStart',
    channel: 'ibai',
    rollType: 'MIDROLL',
    seconds: 180,
    tokenType: 'pulsar'
  });
  diagAdEvent({
    type: 'log',
    text: 'respaldo popout falla: con anuncios a mitad de directo'
  });
  diagAdEvent({ type: 'log', text: 'respaldo embed OK (ibai, 1920x1080)' });
  diagAdEvent({ type: 'adSkipped', channel: 'ibai', playerType: 'embed' });
  diagAdEvent({ type: 'adSkipped', channel: 'ibai', playerType: 'embed' });
  let text = shown();
  assert.match(text, /Fuente: respaldo embed 1080p/);
  const skipped = text.split('\n').filter((l) => l.includes('SALTADO'));
  assert.equal(skipped.length, 1, text);
  assert.match(
    skipped[0],
    /Corte de 180 s en ibai \[pulsar\] SALTADO con embed 1080p en .* s \(fallaron: popout: con anuncios a mitad de directo\)/
  );
  assert.match(text, /Anuncios: 1 · saltados 1 · quitados 0/);

  // A change of backup within the break is told too.
  diagAdEvent({
    type: 'log',
    text: 'respaldo popout-anónimo OK (ibai, 1920x1080)'
  });
  assert.match(shown(), /Se sigue con popout-anónimo 1080p/);

  diagAdEvent({ type: 'adEnd', channel: 'ibai' });
  text = shown();
  assert.match(text, /Fin del corte en ibai/);
  assert.match(text, /Fuente: emisión normal/);
});

test('repeated lines are grouped and the hook failures are named', () => {
  diagLog('ERROR prueba');
  diagLog('ERROR prueba');
  const text = shown();
  assert.match(text, /ERROR prueba \(×2\)/);
  assert.match(text, /Bloqueo de anuncios: FALLO en fetch, XHR, Worker/);
});

test('ad breaks are counted and the log is kept between sessions', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };
  const { adStats } = await import('../src/scripts/diagnostics.js');
  const before = adStats().total;
  diagAdEvent({ type: 'adStart', channel: 'otro' });
  diagAdEvent({ type: 'adSkipped', channel: 'otro', playerType: 'embed' });
  diagAdEvent({ type: 'adSkipped', channel: 'otro', playerType: 'embed' });
  assert.deepEqual(adStats(), { today: before + 1, total: before + 1 });
  await new Promise((r) => setTimeout(r, 2100));
  const saved = JSON.parse(store.get('taf-diag-log'));
  assert.match(saved[0], /^=== \d{4}-\d\d-\d\d .* v/);
  assert.ok(saved.some((l) => l.includes('Anuncio en otro SALTADO')));
  delete globalThis.localStorage;
});

test('the break line tells the reserve, and the end how many sessions it took', () => {
  diagAdEvent({
    type: 'log',
    text: 'master zeta: 6 calidades, player_type=pulsar'
  });
  diagAdEvent({
    type: 'log',
    text: 'reserva popout-anónimo lista (zeta, 1920x1080)'
  });
  diagAdEvent({
    type: 'adStart',
    channel: 'zeta',
    rollType: 'PREROLL',
    seconds: 15
  });
  diagAdEvent({
    type: 'log',
    text: 'respaldo popout-anónimo OK (zeta, 1920x1080, en reserva)'
  });
  diagAdEvent({
    type: 'adSkipped',
    channel: 'zeta',
    playerType: 'popout-anónimo'
  });
  diagAdEvent({ type: 'adEnd', channel: 'zeta', sessions: 2 });
  const text = shown();
  assert.match(
    text,
    /Anuncio de entrada de 15 s en zeta SALTADO con popout-anónimo 1080p en reserva en/
  );
  assert.match(
    text,
    /Fin del corte en zeta \(.*, sesiones nuevas: 2\), vuelve la emisión normal/
  );
  assert.doesNotMatch(text, /reserva popout-anónimo lista/);
});

test('a break left by changing channel is closed in the log', () => {
  diagAdEvent({
    type: 'log',
    text: 'master uno: 6 calidades, player_type=pulsar'
  });
  diagAdEvent({
    type: 'adStart',
    channel: 'uno',
    rollType: 'MIDROLL',
    seconds: 180
  });
  diagAdEvent({
    type: 'log',
    text: 'respaldo popout-anónimo OK (uno, 1920x1080)'
  });
  diagAdEvent({
    type: 'adSkipped',
    channel: 'uno',
    playerType: 'popout-anónimo'
  });
  diagAdEvent({
    type: 'log',
    text: 'master dos: 6 calidades, player_type=pulsar'
  });
  assert.match(shown(), /Corte en uno sin terminar: se salió del canal/);
});

test('the lines already shown change with the language', async () => {
  const { configWrite } = await import('../src/config.js');
  configWrite('language', 'en');
  const text = shown();
  assert.match(text, /DIAGNOSTICS v/);
  assert.match(text, /Ad blocking: FAILURE in fetch, XHR, Worker/);
  assert.match(text, /Twitch limit: 1080p \(2K: not logged in\)/);
  assert.match(
    text,
    /Ad break of 180 s on ibai \[pulsar\] SKIPPED with embed 1080p in .* s \(failed: popout: with mid-stream ads\)/
  );
  assert.match(text, /Continuing with popout-anonymous 1080p/);
  assert.doesNotMatch(text, /[áéíóúñ¿¡]|anuncio|corte/i);
  configWrite('language', 'auto');
});
