# Competitor research — what similar apps do better than Vinyl

**Date:** 2026-12-15 · Method: web survey of mainstream streamers, self-hosted
servers, and local-first players, cross-checked against Vinyl's actual code
(gaps verified by grep, not assumed). Sources cited inline.

## 1. Who was surveyed

| Camp | Apps | Why they matter to Vinyl |
|---|---|---|
| Mainstream web streamers | Spotify, Apple Music, YouTube Music, TIDAL, Deezer, Amazon Music [1](https://startupstash.com/alternatives/spotify-web-player/)[2](http://digitalmusicplatform.com/spotify-vs-apple-music-2026.html) | UX conventions users expect everywhere |
| Self-hosted servers | Navidrome, Funkwhale, Ampache, Jellyfin, Koel [1](https://brinolo.com/open-source/spotify/)[2](https://homelabcompass.com/alternatives/self-hosted-alternative-to-spotify)[3](https://opensourcealternative.dev/alternatives/youtube-music/)[4](https://dev.to/selfhostingsh/navidrome-vs-funkwhale-which-music-server-1k79)[5](https://selfhostsetup.com/posts/self-hosting-navidrome-music-streaming/) | The local-library philosophy Vinyl shares |
| Local-first players | Octave, Echofy, Poweramp, Musicolet, GoneMAD, AIMP, SimpMusic [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en)[2](https://apps.apple.com/us/app/echofy-music-player/id6761034338)[3](https://www.itechguides.com/the-best-music-player-apps-for-android-in-2026/)[4](https://www.simpmusic.org/download) | Feature density of offline players |
| Power-user guides | Apple Music hidden features [1](https://nfluenti.al/blog/apple-music-features-you-didnt-know-about) | Features even mainstream users miss |

## 2. Gap table — things others have that Vinyl does not

| # | Feature | Who has it | Portable to Vinyl's PWA? | Verdict |
|---|---|---|---|---|
| 1 | **Smart playlists with rules** (rating/plays/dates/tags, AND/OR, auto-updating) | Navidrome v0.60+ JSON rules [5](https://selfhostsetup.com/posts/self-hosting-navidrome-music-streaming/), Echofy rule builder [2](https://apps.apple.com/us/app/echofy-music-player/id6761034338), Octave smart playlists [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en) | ✅ Purely local — Vinyl already stores plays, stats, history, likes, tags | **Top pick — build next** |
| 2 | **Search operators** — `artist:"name"`, quoted exact match | Apple Music web [1](https://freeyourmusic.com/blog/spotify-vs-apple-music) | ✅ Query parsing only | **Cheap win — build next** |
| 3 | **Swipe artwork to skip** | Octave [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en) | ✅ Touch handlers on the existing fullscreen artwork | **Cheap win — build next** |
| 4 | **Export/import backup file** (playlists, ratings, plays, settings in one file) | Octave [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en), Echofy [2](https://apps.apple.com/us/app/echofy-music-player/id6761034338) | ✅ JSON dump of keys Vinyl already persists | **Cheap win — build next** |
| 5 | **Queue controls+undo, named/pinned queues** | Octave queues+undo [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en), Musicolet multi-queue [3](https://www.itechguides.com/the-best-music-player-apps-for-android-in-2026/) | ✅ | Already on the review §8.1 feature bar — **awaiting your verification list** |
| 6 | **Monthly Replay playlists** (a recap per month, not just the year) | Apple Replay [1](https://nfluenti.al/blog/apple-music-features-you-didnt-know-about) | ✅ `buildWrapped()` already takes a period | Small extension of Wrapped |
| 7 | **"Don't count this session" for recommendations** | Apple Music [1](https://nfluenti.al/blog/apple-music-features-you-didnt-know-about) | ✅ Vinyl has taste mutes; session-level variant is a toggle | Medium — nice privacy story |
| 8 | **Lyric line search** ("find the song with the line …") | Apple Music / Spotify [1](https://freeyourmusic.com/blog/spotify-vs-apple-music) | ❌ No lyric full-text search in LRCLIB/lyrics.ovh | Blocked on provider — defer |
| 9 | **Chromecast / Google Cast** | SimpMusic [4](https://www.simpmusic.org/download), Octave [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en) | ⚠️ Cast SDK needs a receiver; WebRTC casting is experimental | Defer — evaluate later |
| 10 | **ReplayGain tag reading for local files** | Navidrome/Funkwhale ReplayGain [4](https://dev.to/selfhostingsh/navidrome-vs-funkwhale-which-music-server-1k79) | ⚠️ Needs a tag parser (music-metadata-browser) | Medium — complements the new loudness stage |
| 11 | **Library repair** (missing covers/tags/lyrics audit) | Octave [1](https://play.google.com/store/apps/details?id=io.redbyt.octave&hl=en) | ⚠️ Local files only | Low priority |
| 12 | **Widgets / Android Auto / CarPlay** | Every native app | ❌ Not possible in a PWA | Documented non-portable |
| 13 | **Multi-room / jukebox voting** | Ampache [3](https://opensourcealternative.dev/alternatives/youtube-music/), Navidrome jukebox [5](https://selfhostsetup.com/posts/self-hosting-navidrome-music-streaming/) | ⚠️ Listen Together covers the social half | Partial parity already |

## 3. Where Vinyl already matches or beats the field

- **Tap-a-lyric-line to seek** — already implemented (`LyricsPanel` → `player.seek(l.time)`), same as Apple Music's hidden trick [1](https://nfluenti.al/blog/apple-music-features-you-didnt-know-about).
- **Lossless without a subscription** — Spotify's lossless is Premium-only, Apple's is subscription-only; Vinyl's FLAC tier is free [2](http://digitalmusicplatform.com/spotify-vs-apple-music-2026.html).
- **Crossfade + gapless + automix** — parity with Spotify/Apple/SimpMusic.
- **Synced lyrics + translation + romaji + shareable lyrics card** — ahead of Apple's *web* player (static lyrics only) [4](https://instrumentalfx.co/apple-music-web-player/).
- **Smart-ish discovery** (mood grid, For You, time-of-day bar, taste profile) — ahead of every self-hosted server, which all rate recommendations as their weak spot [1](https://brinolo.com/open-source/spotify/)[3](https://opensourcealternative.dev/alternatives/youtube-music/).
- **Scrobbling to Last.fm *and* ListenBrainz** — parity with Navidrome/Funkwhale.
- **Zero accounts, zero servers, works offline** — matches the self-hosted crowd without requiring a VPS.

## 4. Build order — ALL SIX BUILT (awaiting your verification, per the standing rule)

1. **Smart playlists** — `src/lib/smart.ts` + `src/components/SmartPlaylistEditor.tsx`,
   surfaced as cards in Library → Playlists. AND-rules over liked/plays/skips/
   recency/artist/album/title/duration with sort + cap and a live match count.
   Covered by `tests/shortlist_features.test.ts`.
2. **Search operators** — `src/lib/searchOperators.ts`, wired into the Search page:
   `artist:"x"`, `album:"x"`, `"exact phrase"` filter results locally (works on
   every source); the results header shows the active filters.
3. **Swipe-artwork-to-skip** — horizontal swipe (≥60px) on the fullscreen
   player's artwork area advances/goes back (`src/components/FullPlayer.tsx`).
4. **One-file backup export/import** — already present in Settings → Data
   (`Export backup` + import with a preview confirm); verified intact.
5. **Monthly Recap** — `buildWrapped(history, tracks, year, month)` plus
   Full-year / Jan–Dec chips on the Wrapped page.
6. **Session "don't count" toggle** — `sessionPrivate` setting (Settings →
   Personalization) gates `recordPlay`/`recordListen`/`recordSkip`, so history,
   stats and the taste profile stop learning until it is switched back off.

Items 5–6 of the earlier review §8.1 list (queue undo, rec feedback, etc.)
remain queued for the same verification pass.
