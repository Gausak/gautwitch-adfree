# AGENTS.md

Guía para trabajar en este proyecto (personas o agentes). El README explica
qué hace la app; aquí está cómo está hecha y cómo cambiarla sin romperla.

## Proyecto

- App webOS `io.github.gausak.gautwitchadfree` («GauTwitch AdFree»): fork de
  [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), de
  adamff-dev, que ya no está en desarrollo. **El crédito a adamff-dev se mantiene siempre** en el README, en la
  ficha de la tienda y en los ajustes (Varios). El identificador, el nombre y las
  claves de `localStorage` son distintos para poder convivir con la original.
- JavaScript (módulos ES) empaquetado con webpack + Babel; ESLint, Prettier y
  `tsc -b` (solo comprueba los scripts de `tools/` y la configuración).
- Todo lo que se ve está traducido a 11 idiomas (ver «Textos e idiomas»). Los
  valores guardados de las opciones están en inglés (`'Bottom Right'`).

## Textos e idiomas

**Regla: todo texto nuevo lleva su traducción a los 11 idiomas en el mismo
cambio.** `test/i18n.test.js` falla si falta una, si no coinciden los
parámetros, si sobra una clave o si se escribe un texto visible en el código.

- `src/i18n/<idioma>.js`: un archivo por idioma, mismas claves y mismo orden.
  `t(clave, parámetros)` traduce al momento; `msg(clave, parámetros)` guarda el
  mensaje para traducirlo al mostrarlo (así el diagnóstico cambia de idioma con
  las líneas ya escritas). `diagLog()` recibe siempre un `msg`.
- El registro guardado en la tele (`taf-diag-log`) va siempre en español.
- El núcleo escribe su registro en español y `diagnostics.js` lo traduce
  (`CORE_LOGS`, `WHY_TEXT`): un motivo de fallo nuevo en el núcleo necesita su
  línea en `WHY_TEXT`.
- Añadir un idioma: su archivo, `src/constants/languages.js`, la importación en
  `src/i18n/index.js` y sus notas en `updates/notes.json`.
- `twitch_language.js`: los menús de Twitch siguen la cookie `language` de
  `.twitch.tv`. Con «Automático» no se toca y se repone la que hubiera.
- `src/constants/twitch_texts.js`: textos del cliente de Twitch en sus 29
  idiomas, para reconocer su botón de recargar, el del chat y las tarjetas en
  directo. **No buscar nunca un texto de Twitch en un solo idioma.** Se genera
  con `medicion/textos-twitch.cjs` de la carpeta de herramientas.
- `medicion/idiomas.mjs` (misma carpeta) saca una lámina de los ajustes en cada
  idioma con el cliente real y avisa de lo que no cabe.

## Actualizaciones

`updater.js` (lógica), `update_card.js` (tarjeta en los menús, una vez por
versión) y la fila de «Varios». Lo que las hace seguras, y no hay que quitar:

- `updates/latest.json` va firmado (ECDSA P-256). La clave privada está fuera del
  proyecto y no se sube nunca; la pública, en `update.constants.js`. **Si se
  pierde la privada, las apps ya instaladas no aceptarán más actualizaciones.**
- Solo vale para este identificador, con versión más alta y con el paquete en las
  descargas del propio repositorio. El SHA-256 firmado lo comprueba Homebrew
  Channel (`hbchannel.service/install`) antes de instalar.
- Solo se instala con el OK del usuario. Lo único del archivo que entra en una
  orden de la tele es la versión, ya validada (cifras y puntos).

Publicar una versión: `npm version <x.y.z> --no-git-tag-version` y
`node tools/sync-version.cjs`, novedades en `updates/notes.json` (los 11
idiomas), `npm run check`, `npm run package`, `npm run release`. Después, y en
este orden: subir los dos archivos de `release/` a la versión `v<x.y.z>` de
GitHub y, cuando ya se puedan bajar, `updates/latest.json` a la rama `main`.
Nunca antes: la app ofrecería algo que no existe.

La «carpeta de herramientas» que se cita aquí (`..\twitch-adfree-herramientas`,
simuladores y scripts de medición) es del autor y no está en este repositorio.

## Cómo funciona

`src/index.js` es la página de la app: lee el canal de los parámetros de
arranque (`src/launch_params.js`) y redirige a `https://lg.tv.twitch.tv/`.
webOS inyecta entonces `dist/webOSUserScripts/userScript.js` en esa página.

`src/userScript.js` importa, en este orden:

1. `scripts/network_hooks.js`: instala los ganchos de red. **No debe importar
   nada de la interfaz**: así los anuncios se siguen saltando aunque la
   interfaz falle al arrancar.
   - `ad_skip_core.js`: el núcleo (detectar anuncios, pedir emisiones de
     respaldo, quitar segmentos, fijar la calidad, empalmar cambios de
     fuente, elegir el tipo de reproductor del token).
   - `fetch_hook.js`: sustituto de `window.fetch` (el reproductor «Pulsar»
     de la TV pide las listas así).
   - `xhr_hook.js`: parche de `XMLHttpRequest.prototype` (listas por XHR,
     Sentry, VOD silenciados y VOD solo para suscriptores con
     `vod_playlist.js`).
   - `worker_hook.js`: reconstruye el script de los Worker con el núcleo y
     `patch_amazon_worker.js` delante (reproductor Amazon IVS de la web).
   - `diagnostics.js` guarda además en `localStorage` el registro de las
     últimas sesiones (`taf-diag-log`, 250 líneas, legible por la depuración
     remota de la tele: túnel SSH a `127.0.0.1:9998`) y el contador de
     anuncios (`taf-ad-stats`).
   - `diagnostics.js`: panel del botón azul. Convierte el registro detallado
     del núcleo (`log`) en campos de estado o en una línea por corte
     publicitario (`CORE_LOGS`); si cambias un texto de `log()` en el núcleo,
     revisa esos patrones.
2. `scripts/ui.js`: arranca la interfaz cuando existe `<body>`, cada parte
   protegida con su propio `try/catch`: `settings_panel.js` (botón rojo:
   panel lateral con foco propio; escucha las teclas en `window` en fase de
   captura mientras está abierto),
   `page_watch.js` (un único MutationObserver: restos de anuncios, cookies,
   contenido adulto, vista previa del canal y recarga automática),
   `remote_keys.js` (los botones verde, amarillo y azul hacen lo que diga su
   ajuste; el rojo siempre abre los ajustes), `chat_overlay.js` (el botón de
   chat del cliente de TV solo se reconoce por su `aria-label`, en cualquier
   idioma), `chat_messages.js` (cada mensaje del chat es un
   `div[dir="auto"]` con «nombre: texto» e insignias delante: menciones,
   insignias y desvanecimiento), `screen_off.js`, `interface_prefs.js`
   (tamaño: Twitch mide todo en rem desde `html { font-size: 0.9375vw
!important }`; página de inicio con `router.replace` solo en el primer
   arranque de la sesión, `sessionStorage`), `live_watch.js` y
   `oled_mode.js` (también el tema transparente).
   - Marcas en nodos de Twitch: atributos `data-taf-*`, nunca clases (React
     reescribe `className` al volver a pintar).
   - `layout_scale.js`: el cliente decide cuántas tarjetas pinta por fila con
     configs fijas exportadas en sus módulos (`{ cardsPerRow, widthRem }`).
     Se intercepta `self.webpackChunk_N_E` (antes de que exista) para envolver
     cada módulo y escalar `cardsPerRow` según «Tamaño de la interfaz».
   - `focus_memory.js`: el cliente tiene un gestor de foco por página (el
     «broadcaster» del contexto de React, accesible desde `__reactFiber…` de
     un nodo) con `getCurrentFocusId()` y `focusElement(id)` (ids como
     `ROOT.0.0.1.0.2.3`: fila 2, tarjeta 3). Se anota el id al pulsar OK y se
     enfoca al volver; si la fila aún no existe, primero se enfoca la fila.
     Twitch reordena las listas al recargarlas (y las refresca ~0,5 s después
     de pintarlas): el canal se localiza en los datos de React, no en el DOM.
     `VerticalShelfList.props.items` (filas `{ id, title, cards }`) y
     `HorizontalShelfBase.props.items` (canales con `broadcaster.id`) siguen
     el mismo orden que los ids de foco (fila r, tarjeta i). Se prefiere la
     fila de origen por su `id`. Durante 2,5 s el foco sigue al canal.
     Comprobado en la tele 8 de 8 (2026-12-20).
     Nunca simular pulsaciones para mover el foco: el usuario no quiere que
     el menú se mueva solo.
   - `oled_care.js`: protección contra marcas (siempre activa: desplaza el
     chat con `--taf-shift-x/y`) y atenuar menús parados.
   - `screen_off.js`: `turnOffScreen` de tvpower no es pública para apps;
     se llama con `luna-send` a través de
     `luna://org.webosbrew.hbchannel.service/exec` (servicio root del
     Homebrew Channel, público). Si falla, tapa la pantalla de negro. Se
     registra la primera en `ui.js`: mientras la pantalla está apagada se
     traga todas las teclas.
   - `live_watch.js`: abre un WebSocket anónimo con Hermes
     (`wss://hermes.twitch.tv/v1`, el tiempo real de Twitch) solo en páginas
     de canal y se suscribe a `raid.<id>` (sigue la raid con
     `window.next.router.push`, el router de Next.js del cliente) y a
     `video-playback-by-id.<id>` (`stream-up` recarga si no hay vídeo).
     También recarga si el vídeo que ya se reproducía se queda cargando más
     de 25 s fuera de un corte publicitario, y vuelve al directo según el
     ajuste. El cliente de TV no sigue las raids por sí mismo.
3. `scripts/claim_community_points.js`: canje de puntos cada minuto.
4. `scripts/screen_saver_responder.js`: evita el salvapantallas mientras hay
   vídeo.

La configuración vive en `src/config.js` y `src/constants/config.constants.js`
(`configOptions` define también el orden del menú).

## Cortes publicitarios: lo medido (2026-12-21)

- Twitch deja los segmentos del anuncio en la lista unos 30 s después de que
  acabe. `adFreeText()` da la emisión por buena con 3 segmentos «live»
  detrás del último anuncio.
- Un respaldo recién abierto suele empezar con su propio anuncio (15-30 s).
  Se conserva abierto (`ch.opened`) y se relee; pedir otro reinicia el
  anuncio.
- El popout anónimo salió limpio en 41 de 42 cortes; embed y
  picture-by-picture fallan a menudo.
- Abrir cientos de sesiones de prueba desde la misma IP hace que Twitch meta
  anuncio a casi todas las nuevas: medir poco y con canales distintos.
- Con anuncio en todas partes al entrar, la petición del reproductor se
  retiene (`HOLD_MS`): una lista vacía le hace dar error.

### Añadido el 2026-12-23

Lo que hace Twitch (medido con sesiones reales; scripts en
`..\twitch-adfree-herramientas\medicion`):

- Decide los anuncios por el tipo de reproductor del token **y por quién
  pregunta**. El cliente de tele pide `Channel_Query` con `platform:
lg_web_tv`, `playerType: pulsar` y su propio Client-Id. Con Node, `pulsar`
  y `popout` salieron sin anuncios en 16 canales (3 cortes incluidos) y
  `embed` con anuncio de entrada en 11 y todos los cortes. Con el cliente
  real en Chrome sin interfaz, en cambio, **todo** recibe anuncio de entrada
  (también `pulsar`, 25-27 s). Ninguno de los dos entornos equivale a la
  tele: lo que vale es el registro guardado de la tele.
- La línea `#EXT-X-DATERANGE` de un anuncio cosido trae
  `X-TV-TWITCH-AD-ROLL-TYPE` (PREROLL/MIDROLL) y
  `X-TV-TWITCH-AD-POD-FILLED-DURATION` (segundos de todo el corte: acaba unos
  4 s después).
- `CLASS="twitch-maf-ad"` no es un anuncio en el vídeo: es un aviso para el
  reproductor oficial (las sesiones popout lo reciben cada 4-5 minutos) y los
  segmentos siguen siendo el directo. Solo se quita la línea. El cliente de
  tele ni la mira (solo usa `twitch-stitched-ad`).
- `EXT-X-TWITCH-LIVE-SEQUENCE` es igual en todas las sesiones de un canal
  (mismo número, misma fecha); una sesión con anuncio numera desde 0 y no la
  trae hasta que el anuncio sale de la lista.
- Una sesión abierta antes de un corte sigue limpia durante el corte; una
  pedida en mitad recibe su propio anuncio a los 4-8 s (también lo miden
  Purple AdBlock y los derivados de TwitchAdSolutions, diciembre de 2026).
- `quasar` es el tipo «Max480pNoAds» del cliente de tele (sus vistas
  previas): 480p y sin anuncio de entrada solo si se pide con el Client-Id y
  la plataforma de la tele; con los de la web sí trae anuncios.

Cómo responde el núcleo (`ad_skip_core.js`):

- `tokenPlayerType()`: el token se deja como lo pide el cliente, o se pide
  `popout`, el que lleve más tiempo sin recibir un anuncio cosido. Los tipos
  auxiliares del cliente (`quasar`, `picture-by-picture`) no se tocan.
- Reserva (`ch.warm`, `keepWarm`, `useWarm`): un respaldo popout anónimo
  abierto 10 s después de entrar al canal y releído cada 4 min; es el primero
  que se mira al empezar un corte. Al acabar un corte, la sesión anónima
  abierta en él se queda como reserva.
- `tryBackup()` y `pickAnswer()`: respaldos por tandas (el mejor solo; los
  dos siguientes si falla o tarda más de 1,2 s; los de 360p solo sin nada),
  se elige el limpio de más altura. Orden: popout-anónimo, popout, quasar
  (480p), picture-by-picture, autoplay.
- `ch.opened`: toda sesión abierta en un corte se conserva y se relee; una
  nueva del mismo tipo solo cada `REOPEN_MS`.
- Nunca se entrega una lista sin segmentos si hay una anterior que repetir
  (`lastText` del stitcher); al abrir un canal sin nada que enseñar, la
  petición espera en un único bucle por lista (`holdRequest`).
- El stitcher sigue la numeración de Twitch mientras no hay cambio de fuente
  y alinea las fuentes por `EXT-X-TWITCH-LIVE-SEQUENCE` (si las fechas
  concuerdan) o, si no, por fecha.

Para cambiar el núcleo sin romperlo: además de los tests, pasa los
simuladores de `..\twitch-adfree-herramientas\simuladores` (núcleo real
contra un Twitch simulado con reloj simulado) con el núcleo de antes y el de
después; su LEEME dice cómo.

## Reglas que no hay que romper

- El CSS lo inyecta style-loader con un `insert` propio (`webpack.config.js`)
  que espera a que exista el documento. Webpack sube esos módulos al principio
  del bundle: si la inserción lanza un error, cae todo, ganchos de red
  incluidos. Nada de lo que se ejecute al cargar puede suponer que existen
  `<head>` o `<body>`.

- `ad_skip_core.js` y `patch_amazon_worker.js` se envían **sin transpilar** y
  además se meten como texto (`?raw`) dentro del Worker: scripts planos, sin
  `import`/`export` y sin sintaxis posterior a ES2019. ESLint lo comprueba
  (`ecmaVersion: 2019` para esos dos archivos) y `webpack.config.js` excluye
  el núcleo de Babel.
- Babel usa `sourceType: 'unambiguous'`: un archivo procesado por Babel sin
  ningún `import`/`export` se trata como script y Babel le inyecta
  `require()`, que rompe el bundle. Esos archivos llevan `export {};` al
  final. Tras compilar, el bundle debe
  tener **cero** `require(`.
- `claim_community_points.js` usa `window.fetch` a propósito: así los ganchos
  ven las cabeceras de Twitch (Authorization…) que luego reutilizan los
  respaldos.
- El suelo de compatibilidad es Chromium 68 (webOS 5), en `.browserslistrc`.
- No se usan servidores de terceros ni se muestra HTML que venga de fuera:
  el diagnóstico solo admite texto.
- La app no muestra avisos emergentes (el usuario no quiere ninguno). La única
  excepción es la tarjeta de versión nueva, pedida por él, y nunca sobre un
  directo.

## Comandos

| Comando                    | Qué hace                                                 |
| -------------------------- | -------------------------------------------------------- |
| `npm run check`            | lint + tipos + tests + compilación (antes de empaquetar) |
| `npm test`                 | tests con `node --test` (`test/*.test.js`)               |
| `npm run lint`             | ESLint                                                   |
| `npm run type-check`       | `tsc -b`                                                 |
| `npm run prettier-check`   | Prettier                                                 |
| `npm run build`            | webpack de producción → `dist/`                          |
| `npx ares-package -n dist` | `.ipk` en la raíz del proyecto                           |

`npm ci --ignore-scripts` la primera vez.

## Tests

- `ad_skip_core.test.js`: detección y eliminación de anuncios, respaldos y
  su mejora de calidad, reescritura del token, bloqueo de calidad y empalme.
- `fetch_hook`, `xhr_hook`, `worker_hook` (ejecuta el script real del Worker
  en un contexto `vm`), `vod_playlist`, `config`, `utils` (canal de la URL,
  token, parámetros de arranque) y `screen_saver_responder`.

Los tests no cubren la interfaz ni el bundle compilado. Después de un cambio
grande, carga `dist/webOSUserScripts/userScript.js` en una página local que
ya tenga `<body>` (servida por HTTP, no `file://`) y comprueba que
`window.__tafHookState` marca `fetch`, `XHR` y `Worker` como instalados, que
el botón rojo abre los ajustes y que no hay errores en la consola.

Prueba más fiel: Chrome sin interfaz controlado por
CDP desde Node, con el bundle en `Page.addScriptToEvaluateOnNewDocument` (se
inyecta antes de que exista el documento) y navegando a
`https://lg.tv.twitch.tv/<canal en directo>` con un user agent de webOS. El
cliente de TV funciona así en un PC y se pueden pulsar teclas del mando
(`Input.dispatchKeyEvent`, rojo = 403) y hacer capturas.

## Versiones y entrega

La versión está en tres sitios: `package.json` (la que manda),
`src/constants/global.constants.js` (`APP_VERSION`, se ve en el pie de los
ajustes) y `assets/appinfo.json` (`node tools/sync-version.cjs` la copia desde
`package.json`, y también a `APP_VERSION`).

**La versión está congelada en 1.0.0** (desde 2026-12-13): no se sube hasta
que el usuario lo diga; los cambios se anotan en la entrada 1.0.0 del
CHANGELOG.

Los pasos de entrega propios del autor (copia y teles) están fuera del
proyecto, en `ENTREGA.md` de la carpeta de herramientas.

## Convenciones

- Comentarios solo cuando aportan (el porqué, no el qué).
- ESLint obliga a `no-await-in-loop` (con
  `// eslint-disable-next-line no-await-in-loop` cuando es intencionado),
  `no-implicit-globals`, `arrow-body-style: as-needed` y avisa de directivas
  `eslint-disable` sin usar.
- Nada de secretos ni credenciales en el código.

## Problemas conocidos

- `npm audit` avisa de vulnerabilidades en herramientas de desarrollo
  (webpack, `@webos-tools/cli`, yaml…). Solo se ejecutan en el PC con código
  propio. El aviso de webpack que afectaría al código generado (publicPath
  automático) no aplica: el bundle no incluye ese código.
- `.browserslistrc` no lo admite Prettier (avisa al formatear, sin más).
