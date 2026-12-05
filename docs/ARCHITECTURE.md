# Vinyl architecture

```
src/
  lib/          types, defaults, storage (localStorage + IndexedDB), API clients,
                lyrics (LRCLIB + LRC parser), SponsorBlock, metadata, demo, color,
                taste.ts (local taste engine), recommend.ts (For You mix generator),
                sync.ts (background auto-sync / release radar), syncUtils.ts (pure diff helpers),
                cloud.ts (GitHub private-repo cloud client), merge.ts (tombstone-aware library merge)
  player/       audio.ts (Web Audio dual-deck engine), youtube.ts (IFrame dual-deck),
                controller.ts (queue, crossfade, automix, sleep, media session, stats)
  state/        library.ts (persistent library store), account.ts (cloud account + sync loop),
                router.ts (hash router), ui.tsx (panels/modals), toast.ts
  components/   Sidebar, MobileNav, SearchBar, PlayerBar, FullPlayer, QueuePanel,
                LyricsPanel, EqPanel, TrackRow/Card/Menu, modals, toasts, visualizer,
                TasteProfileCard, SuggestionCard, DropsFeed
  pages/        Home, Search, ForYou, Account, Library, Playlist, Album, Artist, Stats, Settings,
                LocalFiles, Downloads, History, About
  styles/       global.css (design tokens, responsive layout, themes)
public/         manifest, service worker, icons
```

## Playback pipeline

1. `PlayerController.playCurrent(track)` resolves a source:
   - local/demo → blob/direct URL → `AudioEngine`
   - YouTube → offline IndexedDB cache → Piped/Invidious direct stream → `AudioEngine`
   - otherwise → `YouTubeEngine` (official IFrame API)
2. `AudioEngine` routes two `<audio>` decks through per-deck gains → preamp → 5 biquad filters → compressor → master gain → analyser → destination. Crossfades ramp deck gains.
3. `YouTubeEngine` keeps two hidden IFrame players and crossfades via `setVolume`.
4. The controller polls time, drives SponsorBlock skips, crossfade triggers, sleep timer, Media Session position, and records listening stats.

## Taste mapping & recommendations

- `taste.ts` builds a `TasteProfile` from history (completed plays vs. quick skips), likes, and search queries, with exponential **half-life decay**. It infers genres from a 32-genre keyword taxonomy, tracks a 24-hour listening clock, and derives energy / novelty / completion / confidence plus personality tags.
- `scoreTrackForTaste` / `rankTracks` score candidates by artist/genre affinity, novelty (discovery intensity), recency penalty, duration sanity and explicit filtering. `tasteMatch` maps a set of tracks to a 0–100 match score.
- `recommend.ts` generates local mixes (time-of-day, per-artist Daily Mix, genre currents, back-in-rotation, Discover Weekly, starter/fresh) and enriches them with fresh catalog results, persisting them per day. `startSongRadio` builds a taste-weighted queue from a seed track.

## Background auto-sync / release radar

- `sync.ts` runs an interval loop plus on-start, on-focus and on-online triggers (all configurable). It auto-follows top taste artists that have a known channel id, then fetches fresh `channelTracks` / `playlistTracks` for followed artists and auto-sync-enabled mirrored playlists.
- `syncUtils.ts` provides pure, unit-tested helpers: `diffNewTracks` (unseen ids vs. seen + baseline), `unionSeen`, `isBaselineRun` (first run seeds a baseline instead of flooding drops), and a concurrency-limited `mapLimit`.
- New tracks become `Drop` entries (unread badges in the nav + For You feed) and are added to the library; auto-sync playlists also merge the new ids. Optional Notification API alerts. Sync state (`lastAt`, `nextAt`, `seen`, `error`) is persisted.

## Cloud account (GitHub private repo)

- `cloud.ts` talks to the GitHub REST API with a user-supplied token: `getViewer`, `ensureRepo` (creates the private `vinyl-cloud` repo on first connect), `pullCloud` / `pushCloud` (Contents API, base64 UTF-8, sha-based optimistic concurrency, large-file blob fallback). No third-party backend.
- `merge.ts` deterministically unions two snapshots: collections merge by id (newest `addedAt`/`updatedAt` wins), history dedupes, stats take the most advanced device, settings take the newest edit. **Tombstones** (`track:`/`playlist:`/`like:`/`follow:`) propagate deletions, unlikes and unfollows across devices; likes carry timestamps so re-likes survive.
- `account.ts` stores the token locally, runs a debounced push on library changes plus an interval/focus/online pull-merge-push loop, and exposes manual Sync / Upload / Restore. An `applyingRemote` guard prevents push loops.

## Persistence

- `localStorage`: settings, tracks metadata, playlists, likes, history, stats, queue, search history, **followed artists, drops, sync state, daily suggestions**.
- `IndexedDB` (`idb-keyval`): local file blobs and offline audio cache.
- Service worker caches the app shell for offline launch.
- JSON backup/restore includes the taste-related state (following, drops, sync) and merge metadata (tombstones, likedAt, settingsUpdatedAt).
- Optional cloud sync stores the same snapshot in the user's private GitHub repo; the token lives only in localStorage on each device.

## Routing

Hash-based (`#/search?q=…`) so GitHub Pages project sites work without server rewrites. Assets use relative paths (`base: './'`).

## Home feed (`src/lib/feed.ts`)

The home screen has two live sources and no placeholders:

- **Trending** — `musicCharts(country)` merges region-aware YouTube Music
  `music_songs` searches (a real popularity chart), filters out non-songs
  (shorts, reactions, tutorials, hour-long loops), and dedupes by *song* rather
  than by upload, so a label copy and a topic-channel copy share one slot.
  Piped's `/trending` is only a last resort because it returns general videos.
- **For-you rows** — built from the taste profile: "Because you play ‹artist›",
  "‹genre› for you", "Your daily mix", each ranked by the taste engine.

The store subscribes to both the library and the account. A cheap signature
(region, personalization flags, login, `lastPullAt`, like/history counts, top
play stats) is recomputed 700ms after any change; when it differs the feed
rebuilds. That is what makes the home screen re-personalize the moment a cloud
pull lands from another device.

## Demo removal (`src/lib/purge.ts`)

Older builds shipped eight MDN sample clips and a "Vinyl Demo Library"
playlist. `purgeDemo` strips them from tracks, playlists, likes, history and
stats on load, on backup import and on every cloud apply — and tombstones each
removal so the deletion propagates to other devices instead of returning on
the next pull. It is idempotent and a no-op on a clean library.

## API resilience (`src/lib/api.ts`)

- **Instance health:** two consecutive failures park a host for ten minutes; a
  success clears it. If every host is parked the list is still tried, so a
  recovering network is never locked out.
- **Collection fallbacks:** YouTube Music album ids resolve to a name with an
  empty track list on Piped, and channel endpoints are the flakiest part of the
  API. Both fall back to a songs search on the *title/artist name* — never on
  an opaque id, which would return unrelated tracks under a wrong name.
- **Direct stream extraction is opt-in.** Public instances no longer expose
  usable audio URLs and the Invidious ones are not CORS-enabled, so probing them
  on every play added latency and console errors before falling back to the
  YouTube player anyway. Extraction runs only when a custom proxy or custom
  instances are configured; otherwise the YouTube engine starts immediately.

## Playback position (`src/player/controller.ts`)

`seek()` updates the UI position optimistically, but the engine — YouTube in
particular — keeps reporting the *old* position until the seek completes. The
250ms poll used to overwrite the optimistic value with that stale report, which
made the progress bar snap back and made `prev()` misread the position (it
restarts a track past 3s, otherwise steps to the previous one, so a stale clock
turned "step back" into a second restart).

A `seekGuard` now holds the requested position until the engine reports a value
within 1.5s of it, or until a 2s timeout expires so a failed seek can never
freeze the clock. The guard is cleared whenever a new track starts.
