<div align="center">

<img src="assets/icon.svg" width="140" alt="GauTwitch AdFree">

# GauTwitch AdFree

**Twitch en tu tele LG, sin anuncios.**

[English](README.md) · Español

</div>

![Chat sobre el vídeo](docs/img/es/chat.png)

<sub>Imagen y chat de ejemplo, dibujados con los estilos reales de la app.</sub>

App para teles LG con webOS que abre el propio cliente de Twitch para tele y **salta los
anuncios de los directos sin pantalla negra ni cuenta atrás**: el directo sigue. Además, el
chat va encima del vídeo, la calidad se queda donde la pongas y los botones de colores hacen
lo que elijas.

No tiene relación con Twitch ni con Amazon.

> **Fork de [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), la app original
> de [adamff-dev](https://github.com/adamff-dev), que ya no está en desarrollo.** Gracias por
> crearla y por compartirla como software libre: sin su trabajo esta app no existiría.
> GauTwitch AdFree sigue desde ahí por su cuenta, así que avisa de sus fallos
> [aquí](https://github.com/Gausak/gautwitch-adfree/issues) y no en el proyecto original. Se
> pueden tener las dos instaladas en la misma tele.

## Qué hace

- **Salta los anuncios de los directos.** Cuando Twitch mete un anuncio, la app sigue con una
  copia limpia de la misma emisión, empalmada sin cortes. Si todas las copias llevan
  anuncios, los quita y la imagen espera a que vuelva el directo.
- **Calidad fija**: la mejor (hasta 1080p), 2K, 720p, 480p, 360p, 160p o automática.
- **Chat sobre el vídeo**: posición, tamaño, letra y fondo; mensajes que se desvanecen,
  insignias ocultas y menciones resaltadas.
- **No pierde el directo**: sigue las raids, se reconecta si la emisión se cae, recupera el
  retraso tras un parón y puede pasar a otro canal seguido cuando uno acaba.
- **Pantalla apagada con audio**, con un botón.
- **Pensada para OLED**: tema negro puro, chat que se mueve unos píxeles para no dejar marcas
  y menús que se atenúan si no los tocas. También hay tema original y transparente.
- **11 idiomas**, menús de Twitch incluidos: español, inglés, portugués de Brasil, alemán,
  francés, italiano, polaco, turco, ruso, japonés y chino tradicional.
- Recoge los puntos del canal, rechaza las cookies y reproduce los vídeos solo para
  suscriptores o silenciados cuando los servidores de Twitch los tienen.

![Ajustes](docs/img/es/settings.png)

## Mando

| Botón       | Qué hace                                                                         |
| ----------- | -------------------------------------------------------------------------------- |
| 🟥 Rojo     | Ajustes (siempre)                                                                |
| 🟩 Verde    | Mostrar u ocultar el chat \*                                                     |
| 🟨 Amarillo | Apagar la pantalla y seguir oyendo \*                                            |
| 🟦 Azul     | [Diagnóstico](docs/diagnostico.md): qué está haciendo la app y qué ha fallado \* |
| 1 2 3 4     | Inicio (o Iniciar sesión) · Seguidos · Explorar · Buscar                         |

\* Se puede cambiar en los ajustes.

## Instalar y actualizar

Hace falta webOS 5 o superior. Probada en una LG C2 y una LG C5.

1. Descarga el `.ipk` de [Releases](https://github.com/Gausak/gautwitch-adfree/releases).
2. Instálalo con [Device Manager](https://github.com/webosbrew/dev-manager-desktop).

Después se actualiza sola: la app avisa cuando hay una versión nueva y se instala con OK en
los ajustes. Para eso, y para apagar la pantalla, la tele necesita
[Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel). Sin root, la pantalla
se queda en negro en vez de apagarse y tras actualizar hay que abrir la app a mano.

![Tarjeta de versión nueva](docs/img/es/update.png)

## Seguridad y privacidad

- Solo habla con Twitch y, para buscar versiones nuevas, con GitHub (como mucho cada 6 horas;
  la petición no dice nada de ti ni de tu tele).
- **Actualizaciones firmadas.** La app solo acepta una actualización firmada con una clave que
  no está en GitHub, para esta misma app, con una versión más alta y desde este repositorio.
  Después, Homebrew Channel comprueba que el archivo es exactamente el firmado.
- Nada se instala hasta que pulsas OK.
- Tu sesión de Twitch solo se envía a Twitch.

## Compilar

Con Node.js 22:

```sh
npm ci --ignore-scripts
npm run check
npm run package
```

Cómo está hecha por dentro, cómo añadir un texto o un idioma y cómo se publica una versión:
[AGENTS.md](AGENTS.md). Cambios: [CHANGELOG.md](CHANGELOG.md).

## Créditos y licencia

- [adamff-dev](https://github.com/adamff-dev), autor de
  [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), la app original.
  **¡Gracias!**
- [webosbrew/youtube-webos](https://github.com/webosbrew/youtube-webos), la base de la app
  original.
- [TwitchNoSub](https://github.com/besuper/TwitchNoSub) (vídeos) y
  [TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions) (Worker del reproductor).

[GPL-3.0](LICENSE), la misma licencia que la app original.
