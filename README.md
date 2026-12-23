<div align="center">

<img src="assets/icon.svg" width="140" alt="GauTwitch AdFree">

# GauTwitch AdFree

**Twitch on your LG TV, without ads.**

English · [Español](README.es.md)

</div>

![Chat over the video](docs/img/en/chat.png)

<sub>Demo picture and chat, drawn with the app’s real styles.</sub>

An app for LG webOS TVs that opens Twitch's own TV client and **skips the stream ads
without a black screen or a countdown**: the stream keeps playing. On top of that, the
chat goes over the video, the quality stays where you set it and the coloured buttons do
what you choose.

Not affiliated with Twitch or Amazon.

> **Fork of [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), the original
> app by [adamff-dev](https://github.com/adamff-dev), which is no longer in development.**
> Thank you for creating it and for sharing it as free software: this app would not exist
> without that work. GauTwitch AdFree goes on from there on its own, so please report its
> problems [here](https://github.com/Gausak/gautwitch-adfree/issues) and not to the original
> project. Both can be installed on the same TV.

## What it does

- **Skips stream ads.** When Twitch puts an ad in the stream, the app carries on with a
  clean copy of the same stream, joined without a cut. If every copy has ads, it removes
  them and the picture waits until the stream is back.
- **Fixed quality**: best (up to 1080p), 2K, 720p, 480p, 360p, 160p or automatic.
- **Chat over the video**: position, size, text and background; fading messages, hidden
  badges and highlighted mentions.
- **Keeps up with the stream**: it follows raids, reconnects when a stream drops,
  catches up after a stall and can go to another followed channel when one ends.
- **Screen off, audio on**, with one button.
- **Made for OLED**: pure black theme, chat that shifts a few pixels to avoid burn-in and
  menus that dim when idle. There are original and transparent themes too.
- **11 languages**, Twitch's own menus included: Spanish, English, Brazilian Portuguese,
  German, French, Italian, Polish, Turkish, Russian, Japanese and Traditional Chinese.
- Channel points claimed, cookies rejected, subscriber-only and muted VODs played when
  Twitch's servers have them.

![Settings](docs/img/en/settings.png)

## Remote

| Button    | What it does                                              |
| --------- | --------------------------------------------------------- |
| 🟥 Red    | Settings (always)                                         |
| 🟩 Green  | Show or hide the chat \*                                  |
| 🟨 Yellow | Screen off, audio on \*                                   |
| 🟦 Blue   | Diagnostics: what the app is doing and what has failed \* |
| 1 2 3 4   | Home (or Log in) · Following · Browse · Search            |

\* Can be changed in the settings.

## Install and update

It needs webOS 5 or later. Tested on an LG C2 and an LG C5.

1. Download the `.ipk` from [Releases](https://github.com/Gausak/gautwitch-adfree/releases).
2. Install it with [Device Manager](https://github.com/webosbrew/dev-manager-desktop).

After that it updates itself: the app tells you when there is a new version, and you
install it with OK in the settings. For that, and for switching the screen off, the TV needs
the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel). Without root
the screen turns black instead of off, and the app has to be opened by hand after an update.

![New version card](docs/img/en/update.png)

## Security and privacy

- It only talks to Twitch and, to look for new versions, to GitHub (every 6 hours at most;
  the request says nothing about you or your TV).
- **Signed updates.** The app only accepts an update signed with a key that is not on
  GitHub, for this very app, with a higher version and from this repository. The Homebrew
  Channel then checks that the file is exactly the signed one.
- Nothing is installed until you press OK.
- Your Twitch session is only ever sent to Twitch.

## Build

With Node.js 22:

```sh
npm ci --ignore-scripts
npm run check
npm run package
```

How it works inside, how to add a text or a language and how a release is made:
[AGENTS.md](AGENTS.md) (in Spanish). Changes: [CHANGELOG.md](CHANGELOG.md) (in Spanish).

## Credits and licence

- [adamff-dev](https://github.com/adamff-dev), author of
  [Twitch AdFree](https://github.com/adamff-dev/twitch-adfree-webos), the original app.
  **Thank you!**
- [webosbrew/youtube-webos](https://github.com/webosbrew/youtube-webos), the base of the
  original app.
- [TwitchNoSub](https://github.com/besuper/TwitchNoSub) (VODs) and
  [TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions) (player Worker).

[GPL-3.0](LICENSE), the same licence as the original app.
