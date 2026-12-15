# iOS / iPadOS deep-dive audit — response (15 Dec 2026)

Source: `Vinyl_iOS_Deep_Dive_Audit_2026-12-15.txt` (inspected revisions
`b7ae276` / `d4d53fa`). Status vocabulary: **EXECUTED** (fixed + verified by a
run here) · **CODE-CONFIRMED** (verified in source) · **NEEDS-DEVICE** (cannot
close without hardware).

## P0 — test truthfulness — EXECUTED

| Finding | Fix | Evidence |
|---|---|---|
| iOS suite silently defaulted to Chromium with a spoofed iPhone UA | `tests/ios_safari_e2e.mjs` now **requires** `ENGINE=webkit\|chromium` and exits 1 otherwise; prints the selected engine with an explicit "not a physical iPhone" / "NOT Safari" label; final marker is `IOS_WEBKIT_OK` vs `IPHONE_EMULATION_OK`; check renamed to "iPhone profile detected" | Local run `ENGINE=chromium` → 8/8 `IPHONE_EMULATION_OK`; missing ENGINE exits 1 |
| nightly ran the suite without ENGINE | `daily-health.yml` sets `ENGINE: webkit` and pins `runs-on: ubuntu-24.04` (WebKit deps do not resolve on 26.04) | YAML validated |
| WebKit push job only ran a11y | `deploy.yml` webkit-smoke now also runs `ENGINE=webkit node tests/ios_safari_e2e.mjs` after the a11y smoke | YAML validated; job runs on the pinned 24.04 runner |

## P1 — source defects — EXECUTED

1. **iOS loader defeated Reduce Motion / animations-off** — the
   `html[data-platform="ios"] .spin` rule was `!important` with higher
   specificity than the global preference rules. It is now wrapped in
   `@media (prefers-reduced-motion: no-preference)` and scoped with
   `:not([data-animations="false"])`, so both preferences win unconditionally;
   the loader still animates under normal settings (verified: a11y + deep_stress).
2. **Landscape safe-area only fixed in standalone mode** — the ≤900 px
   `.mobile-nav` / `.player-bar` now use
   `left/right: max(var(--island-inset), var(--sal/--sar))`, so an ordinary
   Safari tab keeps bottom controls out of the notch/corner region in both
   orientations. Content/toasts already used `--sal/--sar`.
3. **Watchdog not refresh-rate aware** — `src/lib/perf.ts` health windows now
   keep the raw frame deltas: **p50 classifies the panel** (≤11 ms → 120 Hz
   class, budget 8.33 ms) and **p95 judges health** against that class
   (comfortable ≤1.4× budget ≈ 11.7/23.3 ms; bad ≥ max(25 ms, 2× budget)).
   A ProMotion device now downshifts on real dropped frames; 60 Hz keeps its
   previous 34 ms behaviour. Hidden-tab sampling still resets. Verified:
   `perf_watchdog` suite green inside full vitest.

## P1/P2 — device-required items — NEEDS-DEVICE (unchanged, tracked)

Real Safari-tab and PWA playback, lock-screen/Control Center, calls/Bluetooth/
AirPlay interruptions, EQ/normalization WebAudio paths on device, 120 Hz frame
pacing on physical ProMotion hardware, Low Power Mode, 2-hour soak, keyboard +
visualViewport scenarios, Full Player pointer-cancel gestures, VoiceOver — none
can be honestly closed from this host. Playwright WebKit (CI) is still not
shipping Safari; viewport profiles are not device certification.

## Storage-full backup failure (reported with this audit) — EXECUTED

Root cause: WebKit gives localStorage ≈5 MB/origin; the JSON library + inline
artwork exceeded it, so every save (including around backup) surfaced
`storage is full` (`storage.ts`). Fixed in three layers:

1. **Quota recovery** — `saveJSON` on `QuotaExceededError` now calls
   `pruneForQuota()` (drops regenerable caches: suggestions, drops,
   searchHistory, mini-player flags…; shrinks history→300, stats→2 000 most
   recent, never touches tracks/playlists/likes/settings/account/sync) and
   **retries the write once**; a successful retry clears the banner.
   30 s cooldown so a persist loop cannot thrash.
2. **Adaptive artwork limit** — `adaptInlineArtLimit()` at boot: origin quota
   <64 MB (iOS class) → inline limit 0, **all** artwork goes to IndexedDB,
   JSON keeps metadata only; the existing boot migration then empties legacy
   Base64 covers out of localStorage.
3. Workspace/backup hygiene done alongside: old `yumaplayer-src` (67 MB)
   removed, `.git` packed (41→30 MB).

## Verification (this change set)

tsc 0 · vitest **483/483** · secrets 11/11 · a11y 12/12 · bar 19/19 ·
ui_stress 12/12 · ios e2e (chromium emulation) 8/8 · deep_stress **100/100** ·
build `vinyl-shell-e2bc4175a7`. CI re-run on push; WebKit smoke runs the full
iOS suite on the real engine (still non-gating until promoted).

**Verdict: the audit's three "fix first" items (test truthfulness, loader CSS,
safe-area) plus the 120 Hz watchdog and the storage-full report are closed in
code and verified here; iOS certification remains NEEDS-DEVICE.**
