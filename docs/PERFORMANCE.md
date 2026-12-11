# Performance notes

Measurement first: every number below came from a probe in `tests/`, not from a
guess. `tests/interaction_latency.mjs` is the standing regression probe — it
clicks each frequently-used control and reports click → next-paint latency, plus
the perf tier, platform and DOM/CSS size the app settled on.

## What was actually slow

| Symptom | Cause | Fix |
| --- | --- | --- |
| Home took ~2.6 s to appear after a route change (198 ms with animations off) | `.page-slide`/`.page-fade` animated `transform` on the page wrapper, which promotes the whole subtree — the cost scaled with page weight | page transitions are opacity-only; `transform` is banned at that level |
| "Everything feels laggy" on borderline machines, forever | the adaptive perf watchdog sampled every frame and stepped the tier back **up** after 20 s of good frames, re-styling the entire app each time | samples 240 frames per window, retires after three comfortable windows, never climbs back on its own |
| First open of the full player felt stuck (534 ms) | cover palette + dynamic accent extraction (image load, decode, canvas read) ran in the same commit as the sheet mounting | extraction runs on `requestIdleCallback`; the sheet opens in 33–45 ms |
| History page made the whole app heavier (4625 DOM nodes) | 300 rows rendered unwindowed, every row ~20 nodes | 60 rows per page with "load more"; rows get `content-visibility: auto` |
| Idle app kept the GPU busy | three 62vw ambient radial gradients re-blended every frame, forever | the drift plays once on arrival and settles; re-armed on accent/theme/visibility change |

## Budgets

- Latency budget for the probe: average median ≤ 120 ms (`LATENCY_OK`). Current: **63–87 ms**.
- Tap targets: nothing interactive below 26 px (enforced by `tests/deep_stress.mjs`).
- The time-of-day bar adds one flex row: ~34 px tall, fixed chrome + ≤6 nodes per chip, zero mutations while idle, zero requests of its own.

## Rules of thumb that came out of this

1. Never animate `transform` on a container that holds a whole page.
2. Never sample frames continuously to detect slowness; sample on interaction and on a slow cadence, and stop once healthy.
3. Never do image work (decode, canvas, palette) inside the commit that a user's tap is waiting on.
4. Long lists are a whole-app cost, not a page cost — window them.
5. An idle app should be doing nothing: no rAF loops, no infinite background animations, no timers.
