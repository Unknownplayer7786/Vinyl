# Vinyl ↔ YumaPlayer feature map

Vinyl is a **web reimagining**, not a line-by-line port. Android-specific and credential-gated features are mapped to the closest honest web equivalent.

| YumaPlayer (Android) | Vinyl (Web) | Notes |
| --- | --- | --- |
| YouTube Music catalog search | ✅ Piped / Invidious search (songs, albums, artists, playlists, videos) | Public instances; configurable in Settings. Ad-free direct audio first: verified instance `invidious.darkness.services` (`local=true` proxied M4A, CORS `*`) joins the Piped pair; the YT Music YouTube IFrame is last-resort only |
| Spotify catalog / Daily Mixes | ✅ Local taste-mapped Daily Mixes + Discover Weekly (For You) | Spotify OAuth not portable; mixes built from a local taste profile + YouTube catalog |
| Personalized recommendations / taste | ✅ Local taste engine (genres, artists, energy, time-of-day, novelty, half-life decay) | No account; learned from plays/likes/skips/searches |
| Time-of-day bar (Home) | ✅ 16 categories, learned 24-hour shape, follows your routine ±2 h, honest confidence | Each chip is a **queue**, not a song: your tracks in that category ranked by taste, topped up from searches seeded with your own tracks. Only categories you own music in are offered (the row is padded with best-fit ones only when your library covers fewer than three). Per-chip shuffle and ✕ with undo; keyboard reachable |
| Mood mixes (Home grid) | ✅ Tiles are **moods**, not genres: Workout · EDM mix, Focus · at night, Wind down | Each tile is a feeling (intensity × valence) fitted to the hour and to what you actually play then, spread across its categories (Workout = workout + electronic + hip-hop). The subtitle says why: "your usual around now", "you play this at other times", or the clock's honest default |
| Categories by time of day (Stats) | ✅ Which categories you play in each part of the day, and the hour each peaks at | Same shape the bar reads, so the two can never disagree. Tap a row to play that category |
| Moods & genres grid (Home) | ✅ All 16 categories, ordered for THIS hour from your own history; "now" badge on the ones you actually play at this time | A tile plays a queue (your tracks first, hour-fit ranked, then similar), says how many of yours it holds and when it peaks; unowned categories sort last and admit "New to you". Section is **tiles-only** — the old playlist/mix card row under the tiles was removed (two layers confused the flow); suggestions live on For You. Ownership = played/liked/saved/offline/local — never the feed's catalogue cache |
| New-release radar / follow artists | ✅ Follow artists + background auto-sync → New drops feed | Diffs new uploads vs. seen; optional notifications |
| Playlist sync (remote additions) | ✅ Mirror remote playlists with auto-sync | Pulls newly added tracks into the local playlist + drops feed |
| Qobuz / QBDLX lossless FLAC | ✅ Lossless FLAC tier: built-in Internet Archive source + community lossless addon mirrors + local FLAC | Browser cannot use Qobuz credentials directly. The Archive is session-free with `ACAO: *` — advancedsearch → metadata fan-out → download URL, and every winner is byte-probed (`fLaC` magic) before it plays; addon mirrors race alongside and the pool may be empty without killing the tier |
| Dual-deck continuous crossfade | ✅ Web Audio dual-deck crossfade + YouTube volume crossfade | True overlap for direct/local audio; volume fade for iframe. Manual skips get a click-free **60ms equal-power deck ramp** (auto-advance keeps the full crossfade) |
| Kopus-first Opus for YT Music | ✅ Opus-first stream selection on the Piped/Invidious tier | `codecRank` (FLAC > Opus/WebM > AAC > other) sorts candidates, `canPlayType` gates them, and preview renditions (<90% of a ≥90s track) are rejected |
| N+1 prefetching | ✅ Next-track stream prefetch | |
| Buttery skip/load feel | ✅ Spinner debounce (300ms), artwork preload-then-swap, fast press-down | Rapid skips never flash Play→spinner→Pause; artwork stays until the new image decodes; press scales in 60ms and releases on the spring |
| Smart Automix / DJ transitions | ✅ Automix (related tracks) + crossfade | BPM / energy-cliff DSP not feasible in static web |
| SponsorBlock | ✅ SponsorBlock API segment skipping | Configurable categories |
| 5-band equalizer | ✅ Web Audio biquad EQ + presets | Applies to direct/local audio |
| EBU R128 normalization | ✅ Dynamics compressor normalization | Web approximation |
| Tempo / pitch | ✅ playbackRate + preservesPitch | |
| Sleep timer | ✅ Countdown + end-of-track | |
| 3-tier synced lyrics | ✅ LRCLIB (exact → validated search) + BetterLyrics cached word-timed TTML + translation + Japanese romaji | Display-rate rAF clock (karaoke/line switches/scroll run at 60fps, not 4Hz); LRC `[offset:±ms]` applied; search hits validated against title/artist/±3s duration so wrong-song lyrics never stick; uncached BetterLyrics needs their API key (silent skip) |
| Lyrics card sharing | ✅ Canvas export to PNG | |
| Queue management | ✅ Drag reorder, play next, add, remove, persist, mood-matched continuation | A specific single song keeps going with similar kind (same artist → same album → shared mood bucket); adds keep the old protocol — right after the current song, older order untouched — and top the tail up with matches for the mood being built, append-only |
| Shuffle / repeat | ✅ Shuffle, repeat off/all/one | |
| Media notification / lock screen | ✅ Media Session API | |
| Local audio engine | ✅ File import, ID3 tags, IndexedDB storage | |
| Downloads / offline | ✅ IndexedDB audio cache | When direct stream available |
| Playlists / likes / albums / artists | ✅ Local library | |
| History / stats / year in music | ✅ Listening stats + period filters | |
| Glass design / fluid motion | ✅ Layered glass material with Yuma-style gradient hairline (white .20 → black .08), asymmetric spring press (60ms down / .28s spring up), floating nav capsule, drag-to-dismiss sheet with live backdrop recession | See `docs/DESIGN.md`, `docs/TASK35_YUMA_PARITY.md` |
| Live regional charts | ✅ Real trending music for 37 markets, deduped by song, letterbox-free artwork | Replaces the removed demo library |
| Taste-driven home | ✅ Home rebuilds from the taste profile, including immediately after a cloud pull | `src/lib/feed.ts` |
| Time-of-day genre bar | ✅ One-line strip under the hero suggesting genres for the current hour. Learns a smoothed 24-hour shape from your own plays, follows a routine within ±2 h, damps what you were just playing, lifts owned-but-unplayed genres by energy fit, and persists shuffle/dismiss reactions per day-part so it improves every session. Says how much it knows. Toggle in Settings → Personalization | `src/lib/timebar.ts` · `src/components/TimeOfDayBar.tsx` · `tests/time_of_day_bar.test.ts` (28) · `tests/time_of_day_bar_e2e.mjs` (14 × 3 engines) |
| Dynamic Monet theming | ✅ Artwork accent extraction + ambient canvas; Adaptive accents toggle in Settings | Picking a fixed accent switches adaptive off (visible on the toggle); the Adaptive button in the accent row — or the toggle itself — reverts to the normal adaptive look |

| Draggable navigation island | ✅ Sidebar + mobile bottom nav | |
| Unified player sheet | ✅ Full-screen player with swipe-down | |
| Canvas video backdrops | ⚠️ Artwork gradient / blur backdrop | Video loops not bundled |
| Discord RPC | ⚠️ Not portable | Desktop bridge required |
| Last.fm / ListenBrainz | ✅ ListenBrainz optional | Last.fm needs API key/auth |
| Together / listen party | ⚠️ Not portable | Needs realtime backend |
| Music recognition | ⚠️ Not portable | Needs mic + recognition API |
| AI translation / content filter | ✅ Optional translation; content filters | AI provider keys not bundled |
| Backup / restore | ✅ JSON export / import | |
| Account / cross-device sync | ✅ GitHub-backed cloud account (private repo) | Free forever, no third-party cloud; merge + deletion propagation; opt-in |
| Responsive mobile UI | ✅ Phone/tablet/desktop, touch targets, bottom sheets | 320px → ultrawide, no horizontal overflow |
| Tile states (home/search) | ✅ Hover lift + art zoom + play-FAB reveal, 0.96 press, now-playing accent ring + Pause icon on the active tile, right-click/long-press menu, Enter/Space play | One state language across TrackCard, TrackRow, SuggestionCard, MoodGrid — see `docs/TASK35_YUMA_PARITY.md` |
| PWA / widgets | ✅ Installable PWA + offline shell | Android widgets not applicable |

## Honest limitations

- GitHub Pages is **static hosting**; there is no server to proxy YouTube's private API. Vinyl relies on public Piped / Invidious instances and the official YouTube IFrame fallback.
- Public instances can be rate-limited or bot-blocked. Add your own instances or a CORS proxy in Settings → Network.
- Cross-origin Lossless FLAC streams without `Access-Control-Allow-Origin` play bit-perfectly via direct `<audio>` decks (volume, tempo/pitch, seek, and crossfade work; 5-band WebAudio EQ applies automatically to JioSaavn 320kbps AAC, Piped/Invidious direct streams, offline cache, local files, or CORS-proxied FLAC). The YouTube IFrame fallback uses its own audio pipeline.
- No telemetry, no accounts, no bundled credentials.
- Taste mapping and the release radar are computed **local to the browser/device**. Optional cloud sync uses your own private GitHub repo (`vinyl-cloud`) — free forever, no third-party service. Without an account, use JSON backup/restore to move your profile manually.
- Auto-sync depends on the same public Piped / Invidious instances as search; when they are unreachable, sync reports a non-fatal error and retries on the next interval.
