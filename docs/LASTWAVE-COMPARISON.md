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
| Skip-silence | Not user-facing — Media3's internal `setSkipSilenceEnabled` on the automix waveform decoder only | n/a | Not a real feature gap (source-verified correction) |
| Auto-queue | `AutoQueue.next()` with mood/energy matching | Mood grid, For You, recommendation feed | Comparable — no port |
| Loudness normalization | BS.1770 live LUFS metering, -14 LUFS target, Track/Album modes, ReplayGain tags, +6 dB cap | Static compressor only | **LastWave** → **ported**: live -14 LUFS leveller + safety limiter, Track/Album modes (ReplayGain tag reading not portable — streams carry no tags) |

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
| AutoEQ | Network INDEX catalog (8000+ devices, `INDEX.md` + measurement CSVs, CORS-open), remote fetch | Curated offline catalog + 5-band Harman correction | Hybrid → **ported**: remote catalog search + CSV→5-band folding with offline curated fallback |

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
| Extras | Sleep timer, night mode, scrobble consent, **Studio Master Clarity output presets** (Reference/Speaker/Headphone/DAC) | Sleep timer, mood grid, For You, Listen Together, 9 EQ presets | Clarity → **ported** (mapped onto the 5-band graph as 3 new presets) |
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
| 5 | Loudness normalization Track/Album modes (-14 LUFS live leveller, +6 dB cap, safety limiter) | LastWave | **Implemented** — `src/player/audio.ts` loudness stage + Settings mode row |
| 6 | AutoEQ remote catalog (INDEX.md search + CSV → 5-band) | LastWave | **Implemented** — `src/lib/autoeqCatalog.ts` + Audio Lab search UI |
| 7 | Studio Master Clarity output presets | LastWave | **Implemented** — Speaker/Headphone/DAC entries in `EQ_PRESETS` |
| — | JSON lenient-repair | — | **Withdrawn**: source verification found no such module in LastWave (doc error) |
| — | Skip-silence | — | **Withdrawn**: only Media3's internal automix decoder flag, no user setting (doc error) |
| — | Wrapped personality (1.9 MB character catalog) | LastWave | Deferred — needs bundled TMDB-backed catalog + genre inputs Vinyl doesn't collect |
| — | Wrapped genre aggregation | LastWave | Deferred — requires Last.fm network API |
| — | ListenBrainz extras | LastWave | Deferred — behind the feature bar (review §8.1) |

Not ported by design: innertube sourcing, custom account server, YouTube Music
login — Vinyl's cascade + GitHub sync win those aspects outright.
