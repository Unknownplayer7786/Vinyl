# LastWave vs Vinyl — thorough aspect-by-aspect comparison

**Date:** 2026-12-15 · **Sources:** LastWave-Native `65a4a07` (Kotlin/Compose, Android)
vs Vinyl `f125ae3` (TypeScript/React/PWA). Every network claim in this document was
verified with live probes from this machine; every code claim by reading both
repositories. Verdicts decide what Vinyl ports — the winner's approach is implemented.

## 1. Sourcing & playback

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Catalogue | YouTube Music innertube (client contexts can break silently; no fallback chain documented) | Explicit tier cascade: FLAC mirrors → JioSaavn (3 mirrors, health-ranked) → Piped/Invidious (11) → YT Music embed | **Vinyl** — transparent, testable, survives individual provider death |
| Lossless | None | FLAC/Hi-Res catalogue with byte-level verification, format-first acceptance, honest codec badge | **Vinyl** |
| Invidious | None (music.youtube only) | Invidious search+stream (11 instances, health-ranked, quota-aware) as primary | **Vinyl** |
| Skip-silence | Native `AudioTrack` silence detection, configurable threshold + recovery | Not present (would need Web Audio analysis) | **LastWave** (not portable to web audio element — deferred, documented) |
| Auto-queue | `AutoQueue.next()` with mood/energy matching | Mood grid, For You, recommendation feed | Comparable — no port |
| Ambience | Per-track volume-boost preset (native audio effects) | Not present | LastWave-only native feature — deferred |

## 2. Resilience & failure handling

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Stream failure | Invidious → Piped → YT embed cascade | Tier cascade + stall recovery + error escalation per active tier + prewarm with TTL | **Vinyl** (post second-pass P0 fixes F-05/F-06) |
| Data corruption | JSON repair (unterminated strings, dup keys, NaN, NaN-literals) on every parse | Structured fetch with shape guards; no lenient repair | **LastWave** — its repair layer is genuinely better and *portable* (pure TS) |
| Network probes | None | Health probing, quota windows, success/failure memory per base | **Vinyl** |
| Lossless truth | n/a | P0 fixes: bounded byte probes, effective-URL verification, definitive-miss counters | **Vinyl** |

## 3. Lyrics & metadata

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Providers | 19 sources with priority order, key management, cache, retry, timeout | LRCLIB + lyrics.ovh plain fallback, synced preferred | LastWave has more, **but 15+ are CORS/key-blocked in a browser** (verified: BetterLyrics `401 API key required`, Musixmatch/Genius need keys, NetEase/Kugou/Musify have no ACAO) → not portable |
| Translation | Free Google translate with retry + cache | google-gtx translate + cache | Parity |
| Romaji | Google romaji engine + wanakana detection | Wanakana romanization | Parity |
| Sanitizer | `LyricsSanitizer` strips LRC headers, junk metadata, non-lyric lines | None | **LastWave** → **ported** |
| Artwork | CoilAsyncImage w/ disk cache + palette extraction | Dynamic theming, mood colors, artwork from providers | Parity (different strength) |

## 4. Import & library

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Spotify | OAuth PKCE + `spclient.wg.spotify.com` playlist parse | Spotify playlist/album import (working) | Parity |
| Apple Music | Public page scrape, desktop UA, two-tier parse (serialized-server-data → ld+json), never throws | **Missing** | **LastWave** → **ported** |
| Local files | SAF picker + audio folder scan | IDB file vault + offline cache | Parity |
| Subsonic/Jellyfin | None | Full media-server support | **Vinyl** |
| AutoEQ | Network INDEX catalog (796+ devices, JSON-LD), remote fetch | Curated offline catalog + 5-band Harman correction | **Vinyl** for the EQ that matters offline; catalog enrichment optional |

## 5. Accounts, sync, privacy

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Accounts | Custom server (signup/login), YT Music login, Spotify OAuth, Subsonic/Jellyfin | Guest-first, GitHub sync (static, $0), Listen Together rooms, local-first storage | **Vinyl** — no server to run, works offline |
| Privacy | Local-first + remote account option | Local-first, GitHub PAT only for sync | Parity |
| Scrobbling | Last.fm + ListenBrainz | Last.fm + ListenBrainz (`listenbrainzEnabled`) | Parity |

## 6. UI & experience

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Theme | Dynamic wallpaper engine, accent + gradient presets, **19 named palettes** | Single accent color + dynamic theme toggle | **LastWave** → **ported** (palette presets) |
| Wrapped | **2026 Wrapped** (streaks, minutes, top artists/genres, mood split, charts) — local-data repository | Stats page (session-level) only | **LastWave** → **ported** |
| Queue | Swipe reorder, undo remove, play-next, shuffle restore | Queue with drag + categories | Parity |
| Extras | Sleep timer, night mode, scrobble consent, skip-silence settings | Sleep timer, mood grid, For You, Listen Together | Parity (different bets) |
| Platform | Android-only APK | PWA: installable, iOS/Android/desktop, WebKit CI | **Vinyl** |

## 7. Engineering

| Aspect | LastWave | Vinyl | Verdict |
|---|---|---|---|
| Tests | Unit tests on paper; no CI evidence in repo | 491 vitest tests, WebKit E2E, full CI matrix, live sourcing smoke | **Vinyl** |
| Observability | Crash reporting, analytics (privacy toggle) | Perf watchdog, health checks, leak tests | Parity |
| Build | Gradle/Compose | Vite/PWA + service worker | Parity (platform-native) |

## 8. Port decisions (winner → action)

| # | Port | Winner | Status |
|---|---|---|---|
| 1 | Apple Music playlist/album import (page-scrape via CORS relay) | LastWave | **Implemented** — `src/lib/appleImport.ts`, wired into Settings |
| 2 | `WrappedRepository` year-in-review (local data only) | LastWave | **Implemented** — `src/lib/wrapped.ts` + `src/pages/Wrapped.tsx` |
| 3 | Accent studio: 7 named presets + roll + save/delete | LastWave | **Implemented** — Settings swatch row |
| 4 | `LyricsSanitizer` junk-line stripping | LastWave | **Implemented** — `src/lib/lyrics.ts` sanitizer applied on ingest |
| 5 | JSON lenient-repair parser | LastWave | Deferred — Vinyl's fetch layer shape-guards instead; revisit if a provider proves flaky |
| 6 | Skip-silence / ambience | LastWave | Deferred — native AudioTrack APIs, not available to web audio |
| 7 | ListenBrainz scrobble | LastWave | Deferred — behind the feature bar (review §8.1) |
| 8 | AutoEQ network catalog | Hybrid | Deferred — keep curated offline catalog; add fetch-on-demand later |

Not ported by design: innertube sourcing, custom account server, YouTube Music
login — Vinyl's cascade + GitHub sync win those aspects outright.
