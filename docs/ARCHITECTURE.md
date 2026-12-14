# Vinyl architecture

```
src/
  lib/          types, defaults, storage (localStorage + IndexedDB), API clients,
                lossless.ts (Monochrome / Hi-Res FLAC resolver), saavn.ts (strict JioSaavn 320kbps AAC resolver),
                openmusic.ts (Audius & Jamendo CORS-open catalogs), mediaserver.ts (Navidrome / Subsonic / Jellyfin),
                aacFallback.ts (lazy WASM AAC decoder), charts.ts, feed.ts,
                lyrics (LRCLIB + LRC parser), SponsorBlock, metadata, purge, color,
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
   - local file → IndexedDB blob / direct URL → `AudioEngine` (WebAudio DSP)
   - remote track → offline IndexedDB cache → Lossless FLAC (`lossless.ts`, Monochrome / Hi-Res addon) → JioSaavn 320kbps AAC (`saavn.ts`) → Piped/Invidious direct stream → `AudioEngine`
   - fallback (if lossless fails → retries 320kbps direct; if direct fails → `YouTubeEngine` official IFrame API)
2. `AudioEngine` maintains two WebAudio DSP `<audio>` decks (preamp → 5 biquad filters → compressor → master gain → analyser → destination) and two bit-perfect direct `<audio>` decks for cross-origin Lossless FLAC streams without CORS headers.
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
- `account.ts` keeps the GitHub token **in memory for the session only** — it is never written to localStorage, never included in a backup and never sent anywhere but GitHub. The non-secret metadata (login, avatar, timestamps, auto-sync prefs) is persisted, so a reload shows a "Reconnect" card instead of pretending to be signed in. Every cloud action (auto-sync, force-push, force-pull) runs through one serial coordinator, so two of them can never race on the same sha. An `applyingRemote` guard prevents push loops. Change detection fingerprints *content* (ids + titles + artists + edit times + likes + tombstones), not just counts, so a same-count edit still pushes.

## Persistence

- `localStorage`: settings, tracks metadata, playlists, likes, history, stats, queue, search history, **followed artists, drops, sync state, daily suggestions**.
- `IndexedDB` (`idb-keyval`): local file blobs and offline audio cache.
- Service worker caches the app shell for offline launch.
- JSON backup/restore is validated before it can replace anything: `inspectBackup()` refuses non-Vinyl files, truncated JSON, files over 80MB, drops entries with no usable id, repairs wrong field types, and returns a preview (tracks / playlists / liked / plays / skipped) that the UI shows in a confirmation before importing.
- JSON backup/restore includes the taste-related state (following, drops, sync) and merge metadata (tombstones, likedAt, settingsUpdatedAt).
- Optional cloud sync stores the same snapshot in the user's private GitHub repo. **Both** the manual export and the cloud payload pass through `redactSettings()` (`src/lib/secrets.ts`), which blanks every API key, the Last.fm secret/session key, the ListenBrainz token and the media-server password/apiKey (including `user:pass@` inside a server URL). A credential therefore cannot reach a file someone might share or a repo someone might fork.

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

## Play ownership (`src/player/controller.ts`)

Every `playCurrent()` takes a monotonically increasing `playToken` and re-checks
it after each `await`. Without it, clicking a second song while the first was
still resolving let the older run finish last and start a track the user had
already navigated away from — the "I picked a song and something else played"
failure.

`playCurrent(crossfade, origin)` also records **who asked**:

* `origin: 'user'` — a click, a queue jump, Next/Previous. A failure here may
  **never** move to a different song. The player looks for another upload of the
  *same recording* (`findAlternative`, title-token overlap + artist match +
  duration proximity, live/cover/remix penalties, threshold 0.75), retries once,
  and otherwise stops on the chosen track with a Retry action.
* `origin: 'auto'` — the queue rolling on from an ended track or a crossfade.
  Only this path may skip past a failure, at most three in a row, through a
  single `autoSkipTimer` that is cancelled by every new play. A leftover timer
  used to fire *after* the user's next pick and hijack it.

## Deck lifecycle (`src/player/youtube.ts`)

Two decks alternate. The outgoing deck is marked `retired` the moment a new
track is loaded, and a retired deck's `PAUSED` / `BUFFERING` / `ENDED` events are
dropped. Previously `active` only moved when the incoming deck reported
`PLAYING`, so on a slow start the outgoing deck reached its end while still
"active" and fired `ENDED` — advancing the queue a second time at every
crossfade.

`active` now moves to the incoming deck immediately (so seek/pause/time never
address the song that is fading out) and the fade keeps its own `fadeFrom`
reference.

`play()` resolves `true` when the deck reports `PLAYING` and `false` as soon as it
reports `BUFFERING` — the deck has accepted the video, so control belongs back
with the user immediately. The controller sets `playing: true` (the intent) and
keeps `loading: true` until sound is confirmed, so an ad break or a slow CDN shows
a spinner on a live Pause button instead of a player that looks dead. Waiting for
`PLAYING` alone turned a YouTube ad break into a 25-second hang, then another
25 seconds on an alternative upload.

A deck that reports `UNSTARTED` / `CUED` while playback was requested has stalled
(autoplay policy, an ad that could not render, Edge tracking prevention): it is
nudged with `playVideo()` up to twice. A deck that never reacts at all fails after
12s; one that loads but never produces sound fails after 30s and offers another
upload. A superseded play throws `StalePlayback`, which callers ignore.

Engine events carry the origin of the play that is currently loaded
(`playOrigin`). An `onError` arriving after the promise had settled used to be
attributed to `'auto'`, which let a user's own pick be skipped after all.

## Listening accounting (`src/player/listen.ts`)

Seconds listened are measured against the **wall clock**, never against how
often a timer fired. `seconds += 0.25` per poll under-counted by 4× or more in a
background tab (Chrome throttles to ~1/min, Edge efficiency mode longer), so
plays never crossed the scrobble threshold and the taste profile appeared to
stop learning after a song or two.

`ListenTracker` credits `now - lastTick` while playing, and for gaps over 2s
requires the media clock to corroborate the elapsed time — a sleeping laptop
cannot add hours of silence, and a seek re-bases the witness so scrubbing does
not inflate listening.

The controller flushes into `library.recordListen()` every 10s of listening, on
pause, on hidden, on `pagehide` and at every track change. `recordListen` upserts
one history entry keyed by `trackId:at` (the session start) and applies only the
stat delta, so a long song updates the taste profile *while it plays* and a
closed tab still keeps what was heard. The session holds its own `sessionTrack`:
`finishStats()` used to read `state.current`, which `next()` had already advanced,
crediting the outgoing song's time to the incoming track.

## Sync pacing (`src/state/account.ts`, `src/lib/feed.ts`)

The pusher and the home feed used to wake each other forever:
`syncNow → lastPullAt → feed signature → rebuild → library.addTracks → library
notification → schedulePush → syncNow`. Five pushes per 40 idle seconds burned
GitHub's secondary rate limit within a couple of songs, after which sync stopped
entirely. Three independent guards now break the cycle:

1. `library.addTracks()` compares field-wise and **does not notify** when nothing
   changed, so re-adding the same chart tracks is silent.
2. `schedulePush()` compares a content fingerprint (`librarySignature`) and
   ignores bookkeeping writes.
3. `loadTrending()` reuses a chart feed younger than five minutes instead of
   re-querying on every rebuild.

The push is a debounce (8s) **with a 60s maximum wait**: a pure debounce never
fired while the library kept changing, which it does throughout a song.
Transient failures (429, 403, network, 5xx) enter an exponential cooldown up to
15 minutes; a 409 re-pulls, re-merges and retries once. `cloud.ts` distinguishes
GitHub's *secondary rate limit* (a 403 about burst commits) from a token that
genuinely lacks permission.

## Sheet interaction (`src/components/FullPlayer.tsx`)

* **No pointer capture anywhere.** Capturing on `pointerdown` retargets the
  subsequent `click` to the capture element, which silently killed the header's
  Close and More buttons. A press that begins on a control is never a drag.
* Movement is tracked on `window`, not on the handle: the grabber is four pixels
  tall, so a quick flick left it before the 8px slop threshold and the drag never
  started. `pointerup` / `pointercancel` / `blur` always settle the gesture.
* `.fp-bg` is absolutely positioned and painted over the static grabber, taking
  every pointer event — the handle was neither visible nor draggable. It is now
  `pointer-events: none`, and the grabber sits at `z-index: 3` with a padded
  hit area.
* A closed sheet is `inert`, `pointer-events: none` and (after the transition)
  `visibility: hidden`, so it can never intercept clicks or focus.
* `html[data-sheet-fallback]` is set when `CSS.registerProperty` is unavailable.
  Registered custom properties are what make `--sheet-p` interpolatable; without
  them the same geometry is driven by plain transforms, and a drag still tracks
  the finger exactly.

## Keyboard layering

Global shortcuts are bound once and read the latest snapshot through a ref;
re-binding on every progress tick dropped keystrokes. Space/Enter are ignored
when a control has focus, so one keypress produces one action instead of two.
Dialogs use `useEscape()` on `document` with `stopPropagation()`, so Escape closes
the topmost layer only — not the player sheet behind it.
