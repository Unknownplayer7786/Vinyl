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
- **For You (taste mapping)** — a local, account-free taste profile learns your artists, genres, energy, time-of-day habits and novelty from plays, likes, skips and searches, then builds personalized mixes (Daily Mix, genre currents, time-of-day, Discover Weekly, back-in-rotation) with a taste-match score. Start a taste-weighted **song radio** from any track.
- **Release radar & auto-sync** — follow artists and mirror remote playlists; a background engine periodically checks for new uploads and new playlist tracks, surfaces them in a **New drops** feed with unread badges, and can notify you. Runs entirely in your browser — no server, no login.
- **Search** — songs, albums, artists, playlists and videos via public Piped / Invidious instances, with suggestions and search history.
- **Player** — dual-deck crossfade, gapless-ish playback, shuffle, repeat, automix, queue management (drag to reorder), sleep timer, Media Session / lock-screen controls, keyboard shortcuts.
- **Background playback** — audio keeps playing when you leave the app or minimise the window, and the **system** media controls (lock screen, notification shade, iOS Dynamic Island live activity, hardware keys) drive it through the Media Session API. There is deliberately **no** in-app island/capsule widget: playback draws nothing over your screen, and the optional mini-player is one plain pill you can always close or drag away.
- **Audio lab** — 5-band Web Audio equalizer with presets, loudness normalization, tempo & pitch, preserve-pitch toggle.
- **Lyrics** — synced karaoke lyrics from LRCLIB, plain-text fallback, optional translation and Japanese romanization, shareable lyrics cards.
- **SponsorBlock** — skip non-music segments in YouTube videos.
- **Library** — playlists, liked songs, albums, artists, local files, offline downloads, listening history and stats.
- **Local audio** — drag & drop or import MP3 / FLAC / WAV / OGG / M4A / OPUS; tags and cover art are read when available.
- **Personalization** — dark / light / system theme, pure-black AMOLED mode, dynamic accent from artwork, blur / glass, compact mode, reduced-motion support.
- **Cloud account (free forever)** — optionally connect your GitHub account and your taste profile, playlists, likes, follows and history sync to a **private repo you own** (`vinyl-cloud`). Works on any device, merges changes automatically, propagates deletions. **No third-party cloud, no servers to host, no trials or free-tier limits** — just GitHub's free API.
- **Privacy** — local-first (localStorage + IndexedDB), no telemetry. Cloud sync is opt-in and uses only your own private GitHub repo. Export / import JSON backups anytime.
- **Real music, no samples** — the home screen is a live regional chart feed (37 markets) plus mixes built from your own listening. Nothing is pre-seeded: no demo tracks, no demo playlist.
- **Glass UI with depth** — layered glass material with specular edges, round premium tiles, spring-press tactility, a floating glass nav capsule, and a player sheet you can drag away while the app scales back and rounds behind it. See [`docs/DESIGN.md`](docs/DESIGN.md).
- **Fully responsive** — tuned for phones, tablets and desktops: large touch targets, bottom-sheet modals, a slim mini-player progress bar, no horizontal overflow from 320px to ultrawide, and 16px inputs to prevent iOS zoom.
- **PWA** — installable, offline app shell, responsive from 320px phones to ultrawide desktops.

## 🚀 Live demo

Hosted on GitHub Pages: **https://unknownplayer7786.github.io/Vinyl/**

> Nothing is pre-seeded. The home screen is a live regional music chart, and the personal rows are built from your own listening. If the public APIs are unreachable, Vinyl says so instead of showing filler.

## 🎯 Taste mapping & auto-sync (local, no account)

Vinyl builds a **taste profile** entirely on your device:

- Signals: completed plays, quick skips (negative), likes (strong positive), search queries, and listening time-of-day. Old listening fades with a configurable **half-life** (default 21 days).
- The profile exposes top genres/artists, an energy/discovery/completion meter, a 24-hour listening clock, confidence, and personality tags.
- **For You** generates mixes from the profile and enriches them with fresh catalog tracks, each labeled with a **% taste match**. Save any mix to your library or play it instantly.
- **Release radar**: follow artists (manually or auto-followed from your top taste artists) and save remote playlists with **auto-sync**. A background loop (configurable interval, on-start, on-focus and on-online triggers) diffs new tracks against what you've already seen and adds them to a **New drops** feed. Optional desktop notifications.

Everything lives in localStorage/IndexedDB by default. Tune it all in **Settings → Personalization** and **Settings → Auto-sync & release radar**.

## ☁️ Cloud account — free forever, no third-party service

Vinyl can sync your whole library across devices using **your own GitHub account** as the backend:

1. Open **Cloud account** (sidebar / the cloud icon in the top bar / Settings).
2. Create a free GitHub token with **repo** access (one-click link provided) and paste it.
3. Vinyl creates a **private** repo named `vinyl-cloud` and uploads your library to `vinyl-library.json`.
4. On any other device, paste the same token — your taste profile, playlists, likes, follows and history download and stay in sync.

**Why GitHub?** It's genuinely free with no trial or free-tier ceiling, you already own the account, and there's nothing to host or maintain. Changes merge automatically across devices (collections union, newest edit wins, deletions propagate via tombstones). The token is stored only in your browser and is sent only to GitHub — revoke it anytime. Local-first still applies: the app works fully offline and without an account.

## 🧠 How playback works

Browsers cannot call YouTube's private InnerTube API directly (CORS + bot checks), and GitHub Pages is static hosting. Vinyl therefore uses a resilient, multi-source audio pipeline:

1. **Default — Lossless FLAC** — matches the song by title, artist, variant parity, and duration against Monochrome / BitChord / EchoMusic Hi-Res addons to stream bit-perfect **Lossless FLAC** (`16-bit/44.1kHz` & `24-bit/96kHz`) through dedicated direct `<audio>` decks (or WebAudio DSP when routed through a CORS proxy). Includes a 1-tap **Low data mode (Data Saver)** toggle to switch off FLAC and conserve mobile bandwidth.
2. **1st fallback — JioSaavn** — streams CORS-open, ad-free **320 kbps AAC** (or compact `96 kbps` in Low data mode) directly through the Web Audio DSP engine (5-band EQ, loudness normalizer, FFT visualizer, crossfade, and offline caching).
3. **2nd fallback — Piped / Invidious** — queries configured Piped and Invidious instances for direct audio streams when a track is not in Lossless FLAC or JioSaavn.
4. **3rd fallback — YT Music / YouTube** — automatically falls back to the official embedded player whenever no direct audio stream is available or decodable.
5. **Open Creator Catalogs & Self-Hosted Media Servers** — native browsing, search, and ad-free WebAudio streaming from **Audius**, **Jamendo**, and your own **Navidrome / Subsonic / OpenSubsonic / Jellyfin** server on a PC or NAS, alongside IndexedDB local files & offline cache.

You can toggle **Lossless FLAC (Hi-Res)** in the **Audio Lab** or **Settings → Playback**, and customize Lossless FLAC, JioSaavn, Piped, and Invidious instances or add a CORS proxy in **Settings → Network & sources**.

**The song you pick is the song that plays.** Direct-stream matching enforces title, artist, variant (never swapping studio tracks with remixes, nightcore, covers, or live cuts), and duration parity. Every play carries a generation token, so a slow resolve can never start a track you have already navigated away from. If a video refuses to embed, Vinyl looks for another upload of the *same recording* and otherwise stops on your choice with a Retry action — it never quietly substitutes a different song. Only a queue that is rolling on by itself may skip past a failure.

**Listening is counted on the wall clock**, not on how often a timer fires, so a backgrounded or throttled tab (Edge efficiency mode, for example) still credits every second you heard. Plays reach your taste profile *while the song is playing*, and survive a pause, a tab switch or a closed window.

## ✅ Tests

```bash
npx tsc -b --noEmit            # strict type + zero-unused check
npx vitest run                 # 260 unit tests
node tests/full_audit.mjs      # 66 functional checks, every route and control
node tests/regression_bugs.mjs # 35 checks: direct audio, play ownership, sync, Edge/touch sheet
node tests/e2e.mjs             # playback, lyrics, queue, search, settings
node tests/foryou_e2e.mjs      # taste mixes, save-to-library
node tests/responsive_audit.mjs# 6 viewports x 7 routes, overflow + target sizes
node tests/matrix_full.mjs     # 3 engines x 11 devices x 31 cells, every control
```

`matrix_full.mjs` is the platform matrix: each cell is one
(engine, device, feature-or-element-group) triple, so a failure names the browser,
the platform, the route and the element that broke. It audits every control on
every route with a real hit-test (a control covered by the player bar or parked
off-screen fails), drives the transport, drawer, tabs, context menus, palette,
full player, mini player, modals, settings and reflow, and reports per cell:

```bash
node tests/matrix_full.mjs --engines=WebKit --devices=iphone13-safari
BASE=https://unknownplayer7786.github.io/Vinyl node tests/matrix_full.mjs   # live site
```

Pass `--iterate=N` to rerun the whole matrix until a round is clean, and
`--cell=<substring>` to focus one cell while iterating on a fix. Runs are
hermetic: service workers are blocked and every off-origin request is answered by
a fixed mock, so a rate-limited lyrics database or a chart mirror cannot change
what renders between two rounds.

Prefix any browser suite with `BASE=<url>` to run it against the live site.
`regression_bugs.mjs` runs against a fake YouTube deck and a fake GitHub cloud,
so it is deterministic, offline, and never touches a real account.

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
