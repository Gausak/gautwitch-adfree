# Diagnóstico de GauTwitch AdFree

Se abre y se cierra con el botón azul (se puede cambiar en Varios).

Arriba, un resumen que se actualiza cada segundo:

| Línea                  | Qué dice                                                                   |
| ---------------------- | -------------------------------------------------------------------------- |
| Bloqueo de anuncios    | `ACTIVO`, o `FALLO en …` si algún gancho de red no se instaló              |
| Tope de Twitch         | Resolución máxima que permite Twitch y por qué no más (p. ej. sin sesión)  |
| Canal / Calidad fijada | Canal que se está viendo y calidad bloqueada (o `no`)                      |
| Fuente                 | `emisión normal` o el respaldo sin anuncios en uso durante un corte        |
| Vídeo                  | Reproduciendo, en pausa o cargando; resolución real y volumen              |
| Anuncios / Parones     | Cortes detectados, saltados, quitados; parones de carga de más de 1 s      |
| Arranque               | Cuánto tardó la página de Twitch en estar lista y en salir el primer vídeo |

Debajo, solo los eventos importantes (las repeticiones se agrupan con ×N):

| Evento                                                                                              | Significado                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Anuncio de entrada de 15 s en canal [pulsar] SALTADO con popout-anónimo 1080p en reserva en 0.4 s` | Anuncio de entrada (o `Corte de 180 s`, a mitad de directo) saltado con un respaldo limpio; entre corchetes, el tipo de token; «en reserva», la sesión abierta de antemano; entre paréntesis, los respaldos que fallaron y por qué |
| `… QUITADO: ningún respaldo sin anuncios (…)`                                                       | Sin respaldo limpio: se quitan los segmentos (puede haber un parón)                                                                                                                                                                |
| `Fin del corte en canal (1 min 30 s, sesiones nuevas: 2)`                                           | Vuelve la emisión normal; sesiones de respaldo que hubo que abrir                                                                                                                                                                  |
| `Corte en canal sin terminar: se salió del canal`                                                   | Se cambió de canal en mitad del corte                                                                                                                                                                                              |
| `Respaldo mejorado` / `deja de servir`                                                              | Cambio de respaldo durante un corte                                                                                                                                                                                                |
| `Twitch cambia la calidad: 1080p → 480p`                                                            | El reproductor de Twitch pide otra calidad                                                                                                                                                                                         |
| `Parón de carga del vídeo: 2.3 s`                                                                   | El vídeo se quedó cargando                                                                                                                                                                                                         |
| `ERROR …`                                                                                           | Algo no arrancó; útil para avisar de un fallo                                                                                                                                                                                      |
