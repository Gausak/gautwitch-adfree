# Cambios

## 1.0.0 — 2026-12-13

Numeración reiniciada (el historial anterior se ha descartado). La versión
no sube hasta que se decida; los cambios nuevos se anotan aquí. Lo que hace
la app está en el [README](README.md).

- **Nombre nuevo**: GauTwitch AdFree, con identificador
  `io.github.gausak.gautwitchadfree`. Fork de
  [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), de
  adamff-dev: el agradecimiento está en los ajustes (Varios) y en el README.
- **Icono y pantalla de carga propios**: un bocadillo con forma de G.
- **11 idiomas** (Interfaz › Idioma): español, inglés, portugués de Brasil,
  alemán, francés, italiano, polaco, turco, ruso, japonés y chino tradicional.
  Se traduce todo, diagnóstico incluido, y cambian también los menús de Twitch.
  En automático usa el de la tele, o inglés si no está.
- **Actualizaciones desde la app** (Varios): firmadas, con aviso en la pestaña
  y una tarjeta en los menús una vez por versión.
- **Orden de los ajustes**: Interfaz, Reproducción, Chat y Varios (antes Mando).
- **Protección contra marcas** siempre activa, sin opción.
- **Convive con la app original**: los ajustes ya no se guardan con la misma
  clave que ella (se pisaban); los que hubiera se copian la primera vez.
- **Cualquier idioma de Twitch**: el botón de chat, la recarga tras un error y
  el paso a otro seguido en directo solo funcionaban en español e inglés. Un
  canal con «En directo por última vez» ya no se toma por uno en directo.
- **Anuncios**: se saltan con una emisión de respaldo sin anuncios o, si no
  hay ninguna, quitando los segmentos; sin avisos en pantalla.
- **Ajustes en el botón ROJO**: panel lateral a toda la altura, en el lado
  contrario al chat (los cambios del chat se ven en directo), con pestañas
  Reproducción, Chat, Interfaz y Mando. ATRÁS también lo cierra; la
  lista se desplaza si no cabe.
- **Reproducción**: calidad fija. «La mejor» llega hasta 1080p en H.264,
  que siempre tiene respaldos para los anuncios; el 2K (HEVC o AV1, solo con
  la sesión iniciada; se pide sin el tope de 1920 px del cliente de TV) hay
  que elegirlo a mano, porque en algunos cortes ningún respaldo 2K está
  limpio y el vídeo se corta. También 720p, 480p, 360p, 160p o automática,
  y volver al directo si el vídeo se retrasa.
- **Respaldos en paralelo**: al llegar un anuncio se piden a la vez todas
  las emisiones de respaldo y se usa la mejor que esté limpia, en vez de
  probarlas una tras otra; el anuncio se salta antes cuando la primera falla.
- **Contador de anuncios** en la cabecera de los ajustes: evitados hoy y en
  total.
- **Registro guardado**: los eventos del diagnóstico de las últimas sesiones
  (250 líneas) se guardan en la tele para poder leerlos después.
- **Arreglos**: la pantalla atenuada se aclara sola si el vídeo arranca; el
  tope de 3 recargas automáticas cada 5 minutos ya se respeta entre recargas;
  los números del mando no navegan con los ajustes abiertos.
- **Calidad en cortes largos**: si los respaldos buenos empiezan a dar
  anuncios y hay que bajar a uno de menor calidad, la app sigue probando los
  buenos y vuelve a ellos cuando llevan 10 s limpios (antes se quedaba en
  baja calidad hasta el final del corte). El primero es ahora el popout
  anónimo (sin la sesión y con un dispositivo nuevo), el que menos anuncios
  recibe.
- **Cortes unos 30 s más cortos**: se vuelve a la emisión normal en cuanto
  acaba el anuncio; antes se esperaba a que Twitch lo borrara de la lista.
- **Sin esperas al buscar respaldo**: el respaldo mejor se busca en segundo
  plano, sin retener el vídeo, y uno que no contesta en 5 s se descarta.
- **Canal con anuncio en todas las emisiones**: al entrar ya no da error ni
  se recarga una y otra vez; espera y arranca en cuanto hay una limpia.
- **Raids**: si la conexión de avisos se queda muda (tras el reposo de la
  tele) se abre otra, y se reintenta si no se pudo identificar el canal.
- **Menos trabajo en segundo plano**: la página se revisa como mucho cada
  150 ms, los puntos solo se piden en el canal que se está viendo y los VOD
  consultan todas las calidades a la vez.
- **Token de la tele sin tocar**: la app ya no pide la emisión como «embed»,
  que hoy es el tipo que más anuncios recibe (anuncio de entrada en 11 de 16
  canales medidos y todos los cortes). Se deja el tipo propio del cliente y,
  si Twitch le cose un anuncio, las siguientes emisiones se piden como
  «popout» (y al revés si es ese el que los recibe).
- **El respaldo bueno ya no se descarta por error**: Twitch avisa en las
  emisiones «popout» de anuncios que mostraría su reproductor oficial
  (`twitch-maf-ad`) aunque el vídeo siga siendo el directo; la app lo tomaba
  por un anuncio y bajaba a 360p. Ahora solo cuentan los segmentos de
  anuncio.
- **Sesión de reserva**: a los 10 s de entrar en un canal se abre un respaldo
  y se mantiene vivo (una lectura cada 4 minutos). Al empezar un corte se usa
  ese, sin pedir nada: una sesión abierta antes del corte sigue limpia
  durante el corte, mientras que una pedida en mitad recibe su propio anuncio
  a los pocos segundos. En simulación, con el patrón de los registros de la
  tele, un corte pasa de 43-68 s a 360p y 28-51 sesiones nuevas a 0 s y
  ninguna.
- **Respaldos**: fuera los «embed» (abiertos en mitad de un corte reciben el
  resto a los pocos segundos). Nuevo respaldo de 480p, el tipo «480p sin
  anuncios» del propio cliente de tele, por delante de los de 360p. Se piden
  por tandas (el mejor solo; los siguientes solo si ese falla) y las sesiones
  abiertas en un corte se conservan y se releen en vez de pedir otras (una
  nueva del mismo tipo, como mucho cada 30 s).
- **Más aguante**: un fallo de red aislado ya no descarta el respaldo en uso;
  si no hay nada que enseñar se repite la última lista en vez de dar una
  vacía (que hacía fallar al reproductor); al abrir un canal con anuncio en
  todas partes, los reintentos del reproductor comparten una sola espera; no
  se recarga por parón mientras dura el corte que anuncia Twitch; toda mejora
  de calidad pasa 10 s de prueba y no se intenta en anuncios de entrada.
- **Empalme**: al cambiar de fuente se alinea por la numeración de segmentos
  de Twitch (la misma en todas las sesiones) en vez de por fecha, para no
  repetir ni saltar imagen (tampoco si el respaldo va unos segundos por
  detrás); se respeta el fin del directo después de un
  corte y se quita la orden de empezar por el principio de la lista (tras un
  anuncio de entrada el vídeo arrancaba medio minuto por detrás).
- **Registro de cortes**: cada corte dice si es anuncio de entrada o corte a
  mitad de directo, los segundos que anuncia Twitch, el tipo de token, si se
  usó la reserva, por qué falla cada respaldo y cuántas sesiones se abrieron;
  y se anotan los cortes que se dejan a medias al cambiar de canal.
- **Memoria**: se olvidan las listas de los canales que ya no se ven.
- **Registro más fiel**: la carga normal de un canal ya no cuenta como parón
  y se anota cada cambio de respaldo.
- **Respaldos de anuncios**: solo se usan calidades con el mismo códec que
  la que se ve (un respaldo H.264 de 360p en un directo 2K en HEVC o AV1
  dejaba el vídeo cargando sin fin), y un respaldo que deja de servir
  durante un corte no se vuelve a usar hasta que termina, para no ir y
  volver entre fuentes. Si aun así el vídeo se queda cargando en un corte,
  el canal se recarga a los 60 s.
- **Al acabar el directo** (ajuste, activado): si termina sin raid y no
  vuelve en 30 s, la app abre «Siguiendo» de Twitch y entra en el primer
  seguido que esté en directo (con la sesión iniciada).
- **Directo**: sigue las raids al canal de destino (Hermes, el tiempo real
  de Twitch) y se reconecta solo si la emisión se corta y vuelve o el vídeo
  se queda cargando.
- **Chat**: sobre el vídeo, desvanecer los mensajes si nadie escribe
  (cada mensaje desvanecido deja de ocupar sitio, así que el siguiente
  sale en la primera posición; sin ninguno se oculta el chat entero hasta el
  siguiente mensaje), posición, tamaño,
  oscuridad del fondo (recuadro plano: sin sombra en el borde ni el
  degradado de Twitch arriba, así que al 0 % no se ve nada), ocultar insignias (se reconocen aunque su imagen
  cargue después del mensaje, como pasa en la TV) y resaltar mis menciones.
- **Tamaño de la interfaz de Twitch**: al reducirla, las filas y
  cuadrículas se rellenan hasta el borde con más tarjetas (al 80 %, 5 canales
  donde había 4 y 10 categorías donde había 8), en vez de dejar un hueco a la
  derecha. Al cambiar el tamaño la página se recarga al cerrar los ajustes.
- **Interfaz**: tema OLED, original de Twitch o transparente; tamaño de la
  interfaz de Twitch; tamaño de configuración AdFree; dónde empezar al abrir
  la app.
- **Volver a la misma tarjeta** (Interfaz, activado): al salir de un canal,
  el foco aparece en la tarjeta de ese canal, en la fila desde la que se
  entró, de golpe y sin recorrer el menú, aunque Twitch haya reordenado la
  portada. El canal se localiza en los datos de la lista (que incluyen las
  filas aún no pintadas), no buscando por la pantalla. Si ya no está en la
  lista, el foco queda en la posición de antes.
- **Navegación fluida** (Interfaz, desactivada): recupera las animaciones
  de Twitch al moverse por los menús (foco y desplazamiento de filas).
  Desactivada, los menús van más rápidos, como hasta ahora.
- **Cuidado de la pantalla OLED** (Interfaz, activados): «Protección contra
  marcas» mueve el chat unos píxeles cada 3 minutos (es lo único fijo en un
  directo), y «Atenuar menús parados» oscurece poco a poco la pantalla tras
  2 minutos sin tocar el mando fuera de un directo (el tiempo viendo un
  directo no cuenta: los 2 minutos empiezan al volver a los menús); cualquier
  botón la devuelve sin hacer nada más.
- **Mando**: el verde, el amarillo y el azul hacen lo que se elija (chat,
  mover el chat a la siguiente esquina, pantalla apagada, diagnóstico,
  recargar canal o nada); el rojo siempre
  abre los ajustes. Pantalla apagada con audio mediante el Homebrew Channel
  (o negro puro sin él), apagada al soltar el botón.
- **Diagnóstico (AZUL)**: resumen del bloqueo, canal, calidad, tope de
  Twitch y su motivo, fuente, vídeo, contadores y tiempos de arranque, y solo
  los eventos importantes.
- **Identificador propio**: la app pasa de `twitch.adamffdev.v1` (el del
  proyecto original) a uno propio, con «Gausak» como autor. La
  sesión de Twitch y los ajustes no dependen del identificador: están en el
  perfil compartido del navegador de la TV, por sitio (`lg.tv.twitch.tv`).
- **Robustez**: el CSS no puede tumbar el script si se inyecta antes de que
  exista la página; las marcas en los mensajes del chat son atributos
  `data-` que Twitch no borra; el lanzador no queda en el historial.
