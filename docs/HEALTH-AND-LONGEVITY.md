# Health check & long-session fixes

Two field reports, both reproduced in the harnesses under `tests/`.

## 1. "The health check is broken"

**Symptom:** Settings → Network showed *Checking mirrors…* indefinitely; the
"Check now" button appeared to do nothing.

**Cause (structural, not network):** the health bookkeeping (`running`, `lastAt`)
lived inside the 90 s loop's own closure. Two consequences:

* the loop never probed at start — only after the first 90 s interval *and* only
  if the tab was visible, so `lastAt` could stay `0` for minutes;
* the "Check now" button called `refreshMirrorHealth()` directly, which the panel
  never saw, so it could not show progress or a completion.

**Fix:** `src/lib/network.ts` now owns the state (`setHealthRunning`,
`markHealthChecked`), `lastAt` only ever moves forward (out-of-order boot
calibration cannot make the panel read "checked 40 s ago" right after a fresh
check), and `startHealthLoop` probes immediately when there is no reading yet.
`refreshMirrorHealth()` in `src/lib/api.ts` marks itself running and always
settles — each probe is aborted at 3 s and the whole batch is capped at 5 s, so
the label cannot be left claiming it is working.

Verified live in the built app: `Checking mirrors…` → `Mirrors checked just now`.

## 2. "The page hangs after 15–20 minutes, especially on PC"

**What was measured** (`tests/soak_longrun.mjs`, `tests/long_session.mjs`):

| Scenario | Result |
| --- | --- |
| 22 min, played and left alone | heap **0 MB** growth, nodes flat, listeners flat, **0 stalls** |
| 6 min hidden tab | 0 stalls, heap flat |
| 4 min of hammering every surface | 83 stalls, worst **8.9 s** — but timers, rAFs and decks were flat, i.e. the test's own thrash |
| 12 min realistic use | stalls reported only when the driver clicked, worst 3.7 s, heap flat |

Conclusion: **no gradual JS leak** on the playback path. What *does* degrade is
compositing of the glass surfaces — the long blocks attribute to native/
compositor work, and the app was pinned to its heaviest visual class because the
performance sampler only ran *while scrolling*.

**Real leaks found and fixed anyway** (they only hurt on specific setups, but
they are unbounded):

* `fileUrl()` minted a new `blob:` URL on **every** call — the player calls it on
  every play and every track change, so a session of local music leaked a full
  copy of each file per play. Now one cached URL per file, revoked on delete,
  replace, clear and `pagehide` (`src/lib/storage.ts`).
* decoded-AAC WAV blobs (tens of MB each) were kept for the whole session on
  browsers without native AAC (Firefox on Windows/Linux). Now capped at 3 and
  released on `pagehide` (`src/player/audio.ts`).
* the Media Session rebuilt `MediaMetadata` **four times a second, forever**, and
  called `setPositionState` on every poll tick. Metadata is now rebuilt only when
  the track/artwork/play state changes; the position is throttled to 2 Hz
  (`src/player/controller.ts`).

**Fix for the hang:** a continuous performance watchdog in `src/lib/perf.ts`.
It samples one moving average of frame time for the whole session (paused while
hidden), steps `high → balanced → lite` on sustained jank, and climbs back once
the machine is healthy again, with a 20 s cooldown so it cannot oscillate. A PC
whose compositor falls behind now sheds the expensive glass work instead of
freezing.

Regression tests: `tests/health_check.test.ts`, `tests/leaks.test.ts`,
`tests/perf_watchdog.test.ts`.
