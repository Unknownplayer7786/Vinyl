# Vinyl vs Spotify vs Apple Music — live-drive comparison

Driven 2026-12-03 with a real Chromium against the live sites (no accounts:
Spotify serves a logged-out preview shell, Apple Music serves public browse).
Screenshots/text dumps captured locally; findings distilled here. UI changes
adopted from this comparison follow Unslop (warm graphite/paper, flat quiet
surfaces, sentence-case controls, real cover art carries colour), Blood gates
(UI auditor + contrast auditor must stay green), shadcn/ui patterns (cva
Button over semantic token classes), and GSAP only for sequenced entrances
(`src/lib/motion.ts`, `docs/motion-and-ui.md`).

## What the competitors actually show (logged-out web)

### Spotify — open.spotify.com
- Chrome: black shell, white pill "Log in", left library rail, centred search
  pill. Colour lives in rotated-artwork category tiles ("Browse all") and the
  bottom preview bar — the UI chrome itself stays monochrome.
- Logged-out state is a *preview*: bottom gradient bar ("Sign up to get
  unlimited songs…") replaces the player. Any play intent routes to signup.
- Logic chains (public docs/research): a taste profile built from searching,
  listening, skipping, saving [1](https://www.spotify.com/us/safetyandprivacy/understanding-recommendations);
  collaborative filtering + audio analysis + NLP/web text in a
  retrieve → rank → re-rank pipeline [1](https://dynamoi.com/learn/spotify-algorithm).
  Smart Shuffle injects 1 recommendation per 3 tracks into playlists >15
  tracks, marked ✨, with +/− feedback and daily renewal
  [2](https://community.spotify.com/t5/Your-Library/Introducing-Smart-Shuffle/m-p/5532543).
  "Fewer Repeats" shuffle remembers recent plays; Autoplay extends the queue
  end; Hide/Snooze removes a track from a playlist (30-day suggestion snooze);
  Exclude-from-taste-profile dampens a track/playlist's influence [1](https://www.spotify.com/us/safetyandprivacy/understanding-recommendations).
  Discover Weekly: 30 tracks, Mondays, rebuilt from taste profile + similar
  listeners, skip/save weighted [4](https://tracknack.com/blog/how-spotify-discover-weekly-works).

### Apple Music — music.apple.com
- Chrome: light sidebar (Search/Home/New/Radio), editorial hero cards,
  horizontal shelves of lists, hairline track rows with "…" menus, floating
  glass mini-player pill bottom-centre. Editorial first; personalisation
  needs sign-in.
- Logic chains: Up Next queue — explicit "Play Next" (top) / "Play Last"
  (bottom), drag reorder, remove/clear, and an Autoplay (∞) toggle at the
  top of the queue that appends similar tracks at the end
  [3](https://support.apple.com/en-ca/guide/music-web/apdm275ada6c/web).
  Up Next History learns from everything played >a few seconds and items can
  be removed from history so they stop influencing suggestions [1](https://darwinsdata.com/what-do-the-two-arrows-mean-on-apple-music/).
  Replay ranks by play count *and* time spent, weekly-updated playlists,
  month/year/all-time slices [4](https://support.apple.com/en-qa/109356).
  Listening history itself is a user toggle that resets personalisation [5](https://support.apple.com/guide/iphone/get-personalized-recommendations-iph2b1748696/ios).
  Weekly personal mixes (New Music, Favorites, Chill, Get Up!, Heavy
  Rotation, Friends) [2](https://appleinsider.com/inside/Apple-Music).

## Vinyl today (Blood ports are the executable spec)

| Chain | Vinyl implementation | Blood oracle |
|---|---|---|
| Taste | `src/lib/taste.ts` — normalize, clean artist, split credits, genre infer, signature, profile, frequent-artist score/rank/match | `tools/taste` 8/8 + fuzz differential |
| Playlist building / queue order | `src/lib/categoryQueue.ts` — dedupe, per-artist cap, family key/cap, derivative stems, chartish rank, interleave, build | `tools/queue` 11/11 |
| Charts | `src/lib/charts.ts` — chart-vs-catalog classify, dedupe key, interleave, country queries | `tools/...` 16/16 + 189-case differential |
| Time-of-day | `src/lib/timebar.ts` — slot map, hour fit, best offset, categories-when (Daylist analogue) | 8/8 |
| Queue UI | Flat reorderable list, jump-to, clear, Listen Together room code; Automix setting; per-track Play next / Add to queue / Start song radio | UI auditor 17 checks |
| Stats | Categories-by-time heat table, top songs/artists, ranges (week/month/year/all-time) | Contrast auditor 10/10 |

## Comparison verdicts

- **Queue presentation:** Spotify splits Queue into Now playing / Next up;
  Apple splits Up Next and puts the Autoplay toggle inside it. Vinyl had one
  flat list — current track highlighted, but no sections. → **Fixed this
  round** (Played / Now playing / Next up labels; rows stay jumpable).
- **Queue feedback motion:** both competitors slide/aninate the queue as one
  surface. Vinyl panel just appeared. → **Fixed**: GSAP `staggerIn` on open.
- **Negative taste signal:** Spotify has Exclude-from-profile + Hide/Snooze +
  Smart Shuffle minus; Apple lets you delete history items. Vinyl records
  only positive signals (plays, likes, follows) — nothing says "not for you",
  so one-off listens pollute the profile forever. → **Gap, deferred** (needs
  a settings store + taste filter + Blood port parity update).
- **Smart injection into own playlists:** Spotify's 1-in-3 ✨ pattern is the
  one playlist-building behaviour Vinyl lacks; Vinyl's categoryQueue
  interleave is the right substrate. → **Gap, deferred**.
- **Autoplay visibility:** Apple's ∞ toggle lives in the queue header; Vinyl's
  Automix is buried in settings/audio-lab. → **Gap, deferred** (small wiring
  to existing setting).
- **Stats:** Apple's Replay = plays + *time*, month/year/all-time slices.
  Vinyl Stats already does ranges + time-of-day percentages; month slices
  would close the rest. → **Mostly at parity**.
- **Chrome colour discipline:** Spotify monochrome chrome + art-colour tiles;
  Apple light/editorial. Vinyl's Unslop direction (flat graphite/paper, art
  carries colour) is aligned with both — no change.
- **Live defects found while driving Vinyl itself:** search suggestions
  lingered over later pages after palette/keyboard navigation; toasts landed
  on the full player's controls; EqPanel placeholder missing a space.
  → **All fixed this round.**

## Implemented this round
1. QueuePanel section labels (Played / Now playing / Next up) + GSAP row
   stagger on open; queue-head actions moved to the shadcn-style `Button`
   (ghost/sm) — row icon buttons unchanged (dense rows).
2. SearchBar: suggestions close on route change (palette/keyboard nav).
3. Toasts dock to the top while the full player is open
   (`html[data-full-player="true"] .toasts`).
4. EqPanel AutoEQ placeholder copy spacing.
5. This document. Blood UI + contrast auditors re-run after the CSS change.
