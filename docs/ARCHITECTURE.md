# Vinyl architecture

```
src/
  lib/          types, defaults, storage (localStorage + IndexedDB), API clients,
                lyrics (LRCLIB + LRC parser), SponsorBlock, metadata, demo, color
  player/       audio.ts (Web Audio dual-deck engine), youtube.ts (IFrame dual-deck),
                controller.ts (queue, crossfade, automix, sleep, media session, stats)
  state/        library.ts (persistent library store), router.ts (hash router),
                ui.tsx (panels/modals), toast.ts
  components/   Sidebar, MobileNav, SearchBar, PlayerBar, FullPlayer, QueuePanel,
                LyricsPanel, EqPanel, TrackRow/Card/Menu, modals, toasts, visualizer
  pages/        Home, Search, Library, Playlist, Album, Artist, Stats, Settings,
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

## Persistence

- `localStorage`: settings, tracks metadata, playlists, likes, history, stats, queue, search history.
- `IndexedDB` (`idb-keyval`): local file blobs and offline audio cache.
- Service worker caches the app shell for offline launch.

## Routing

Hash-based (`#/search?q=…`) so GitHub Pages project sites work without server rewrites. Assets use relative paths (`base: './'`).
