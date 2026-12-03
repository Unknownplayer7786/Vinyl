<div align="center">

<img src="public/vinyl.svg" width="120" alt="Vinyl logo" />

# Vinyl

**A beautiful, responsive, open-source web music player.**  
Search the YouTube catalog, stream, queue, sing along with synced lyrics, tune the sound, play local files, and keep your library — all in the browser.

[Live demo](https://unknownplayer7786.github.io/Vinyl/) · [Report a bug](https://github.com/Unknownplayer7786/Vinyl/issues) · [Upstream inspiration](https://github.com/MuwMx/YumaPlayer)

</div>

---

## ✨ What is Vinyl?

Vinyl is a web reimagining of the [YumaPlayer](https://github.com/MuwMx/YumaPlayer) Android music client (itself built on ArchiveTune / Metrolist / SimpMusic / InnerTune). It brings the core Yuma experience to any modern browser on **desktop and mobile**:

- **Home & discovery** — quick picks, trending, moods & genres, recently played.
- **Search** — songs, albums, artists, playlists and videos via public Piped / Invidious instances, with suggestions and search history.
- **Player** — dual-deck crossfade, gapless-ish playback, shuffle, repeat, automix, queue management (drag to reorder), sleep timer, Media Session / lock-screen controls, keyboard shortcuts.
- **Audio lab** — 5-band Web Audio equalizer with presets, loudness normalization, tempo & pitch, preserve-pitch toggle.
- **Lyrics** — synced karaoke lyrics from LRCLIB, plain-text fallback, optional translation and Japanese romanization, shareable lyrics cards.
- **SponsorBlock** — skip non-music segments in YouTube videos.
- **Library** — playlists, liked songs, albums, artists, local files, offline downloads, listening history and stats.
- **Local audio** — drag & drop or import MP3 / FLAC / WAV / OGG / M4A / OPUS; tags and cover art are read when available.
- **Personalization** — dark / light / system theme, pure-black AMOLED mode, dynamic accent from artwork, blur / glass, compact mode, reduced-motion support.
- **Privacy** — everything is stored locally (localStorage + IndexedDB). No account, no telemetry. Export / import JSON backups.
- **PWA** — installable, offline app shell, responsive from 320px phones to ultrawide desktops.

## 🚀 Live demo

Hosted on GitHub Pages: **https://unknownplayer7786.github.io/Vinyl/**

> The demo library uses royalty-free / CC audio from the MDN Web Audio examples so the player works even when public YouTube APIs are unavailable.

## 🧠 How playback works

Browsers cannot call YouTube's private InnerTube API directly (CORS + bot checks), and GitHub Pages is static hosting. Vinyl therefore uses a resilient, multi-path strategy:

1. **Direct audio** when a public Piped / Invidious instance can resolve a stream (best for EQ / crossfade / offline).
2. **YouTube IFrame fallback** for remote tracks when direct extraction is blocked — playback still works through the official embedded player.
3. **Local / demo audio** through the Web Audio engine, where the full equalizer, normalization and crossfade apply.

You can add your own Piped / Invidious instances or a CORS proxy in **Settings → Network** for more reliable streaming.

## 🛠️ Run locally

```bash
git clone https://github.com/Unknownplayer7786/Vinyl.git
cd Vinyl
npm install
npm run dev        # http://localhost:5173
npm run build      # production build -> dist/
npm run preview    # preview the production build
npm test           # unit tests
```

## 📦 Deploy to GitHub Pages

The repo includes `.github/workflows/deploy.yml`. Push to `main`, then in **Settings → Pages** set **Source = GitHub Actions**. The workflow builds and deploys `dist/` automatically. The app uses hash routing and relative asset paths, so it works under a project Pages subpath.

## ⌨️ Keyboard shortcuts

| Key | Action |
| --- | ------ |
| `Space` | Play / pause |
| `← / →` | Seek ±5s |
| `Shift + ← / →` | Previous / next |
| `↑ / ↓` | Volume |
| `n / p` | Next / previous |
| `s` | Shuffle |
| `r` | Cycle repeat |
| `m` | Mute |
| `l` | Lyrics |
| `q` | Queue |
| `/` | Focus search |
| `Esc` | Close panels |

## 🗺️ Feature map vs. YumaPlayer

See [`docs/FEATURE_MAP.md`](docs/FEATURE_MAP.md) for a detailed mapping of Android features to their web equivalents, including what is intentionally not portable to a static browser app (Spotify / Qobuz credentials, Discord RPC, native FLAC DSP, etc.).

## 🧩 Tech stack

- React 18 + TypeScript + Vite
- Web Audio API (dual-deck crossfade, EQ, normalization, analyser)
- YouTube IFrame API (fallback playback)
- Piped / Invidious public APIs (catalog)
- LRCLIB (lyrics), SponsorBlock (segment skipping), ListenBrainz (optional scrobbling)
- IndexedDB + localStorage (library, offline audio, settings)
- Service worker (offline app shell), Web App Manifest, Media Session API
- Lucide icons, hand-rolled responsive CSS (no UI framework)

## 🙏 Credits

Inspired by **YumaPlayer** (MuwMx), ArchiveTune, Metrolist, SimpMusic and InnerTune. Demo audio from the MDN Web Audio examples. Lyrics by LRCLIB. Icons by Lucide.

## 📄 License

GPL-3.0 — consistent with the upstream project. See [`LICENSE`](LICENSE).
