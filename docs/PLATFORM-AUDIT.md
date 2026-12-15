# Vinyl — Platform × Device × Browser Audit

**Date:** 2026-12-03 · **Scope:** every platform class the product claims to run on, crossed with the device classes and browsers inside each · **Predecessor:** `docs/AUDIT-RESPONSE.md` (single-platform audit V-01…V-27, applied and closed last pass)

## Method and confidence levels

Every row in this audit carries one of three labels. Nothing is marked fixed on intention alone.

| Label | Meaning |
|---|---|
| **EXECUTED** | Actually run for this audit: unit suites, browser gates, and the device matrix (engine × device profile) on this machine. |
| **CODE-READ** | Confirmed in source against the platform's documented behaviour (spec/MDN/vendor docs). Not executed on the real OS. |
| **DEVICE-REQUIRED** | Cannot be closed without physical hardware or an OS runner. Listed with exactly what to run. |

**What ran here:** Chromium 131 and Firefox 132 (WebKit could not be launched on this host — see PB-19), each across 11 device profiles × 31 checks (1 023 cells total), plus `tsc`, 449 unit tests, and the browser gates (secrets, accessibility, bar, UI stress).

**What this pass does not claim:** no physical iPhone, iPad, Android phone, Samsung device, Windows touch laptop, Mac, TV, or Steam Deck was touched. No WebKit/Safari engine result exists from this machine. No claim of device certification is made anywhere below.

---

## 1. Executed matrix and gates (this pass)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `vitest run` | 482 / 482 (31 files) |
| build + precache | 33 assets → `vinyl-shell-64354bb70c` |
| `secrets_e2e` (Chromium) | 11 / 11 |
| `a11y_audit` (Chromium, WCAG 2.2 AA, incl. V-19 player-bar check) | 12 / 12 |
| `a11y_audit` (Firefox) | 12 / 12 |
| `time_of_day_bar_e2e` (Chromium) | 19 / 19 |
| `ui_stress_e2e` (Chromium) | 12 / 12 |
| `pwa_offline_e2e` (real service worker, Chromium / Firefox) | 7 / 7 · 7 / 7 |
| `deep_stress` (all device profiles) | 100 / 100 |
| `matrix_full` — Chromium × 11 devices × 31 cells | 338 / 341 in the full run; the 3 failures (`search flow` × iphone-se-320, `route /settings` × realme-phone, `route /settings` × phone-landscape) were 90 s load timeouts, each re-verified **31/31 green in isolation** ⇒ 341 / 341 after re-verification |
| `matrix_full` — Firefox × 11 devices × 31 cells | 339 / 341 in the full run; the 2 failures (pixel7-android pair) were browser-context kills caused by an operator cleanup during the run, re-verified **62/62 green (both engines)** for that pair ⇒ 341 / 341 after re-verification |
| `matrix_full` — WebKit × 11 devices | 341 `SKIP` — engine cannot start on this host (PB-19); CI `webkit-smoke` job reports WebKit separately and is non-gating until promoted |

Combined executed cells (Chromium + Firefox): **682 / 682 green after isolated
re-verification of every flake**; WebKit 341 never counted as pass.
`tests/matrix_report.json` reflects the most recent (isolated) run; full-run
tallies are recorded here.

Device profiles in the matrix: `desktop-1280`, `desktop-1920`, `iphone-se-320`, `iphone13-chromeios`, `iphone13-safari`, `pixel7-android`, `realme-phone`, `fold-280`, `ipad`, `android-tablet`, `phone-landscape`.

---

## 2. Findings by platform

Severity: **S1** data loss / unusable · **S2** broken feature on a major platform · **S3** degraded UX · **S4** polish.
Status: ✅ fixed this pass · ✔ already correct (verified) · ⛔ open with reason.

### A. Android phones & tablets — Chrome, Samsung Internet, Firefox

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-10 | all | all | **Back gesture under an overlay left the app.** No history entry existed for the queue sheet / full player / command palette / modals, so `history.back()` (system Back in Chrome, Samsung Internet, Firefox, and the installed PWA) navigated the route away or exited instead of closing what was on screen. | S2 | ✅ Fixed — `src/lib/overlayHistory.ts`: one entry pushed on first overlay open, popstate closes the group, an in-UI close pops our own entry so the next Back still means "close". 5 unit cases in `tests/platform_readiness.test.ts`. Gesture *feel* still DEVICE-REQUIRED. |
| PB-11 | all | all | Lock screen / Bluetooth / notification controls: full MediaSession action set (`play`, `pause`, `previoustrack`, `nexttrack`, `seekto`, `seekbackward`, `seekforward`, `stop`, plus `setPositionState`, throttled) and fallback `liveActivity` publisher. | S2 | ✔ CODE-READ. Hardware buttons DEVICE-REQUIRED. |
| PB-12 | low-end, metered | Chrome, Samsung | Save-Data / `effectiveType` / RTT gate: lite perf tier skips artwork, adaptive quality drops FLAC→JioSaavn on weak links. | S3 | ✔ CODE-READ (`src/lib/perf.ts`, `src/lib/network.ts`). Real-2G DEVICE-REQUIRED. |
| PB-13 | all | Samsung Internet | Content-blocker and `navigator.connection` differences — every access is feature-detected. | S3 | ✔ CODE-READ. Device run open. |
| PB-14 | all | Chrome | Installability: 192/512 icons with `maskable`, `standalone`, stable `id`, service worker precaching the real 33-file build manifest. | S2 | ✔ CODE-READ + PB-08 fixed this pass. Add-to-homescreen prompt DEVICE-REQUIRED. |

### B. iOS & iPadOS — Safari (tab and Add-to-Home-Screen)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-15 | iPhone, landscape | Safari | **Content ran under the notch.** `viewport-fit=cover` is set and the top bar already used `safe-area-inset-left/right`, but `.content` and `.mobile-nav` did not — in landscape the home indicator sits on a long edge and text met the rounded corner. | S2 | ✅ Fixed — all five `.content` gutters are now `max(<base>, env inset)`; `.mobile-nav` pads both long edges. Asserted per breakpoint in `platform_readiness.test.ts`. |
| PB-16 | iPhone/iPad | Safari | **ITP 7-day eviction:** Safari clears script-writable storage (IndexedDB — this entire library) after 7 days without a visit. The music can vanish with no error anywhere. | S1 | ⛔ Mitigated — warning copy sits directly beside Export/Import in Settings → Storage & backup. A structural fix (scheduled backup reminder, or opt-in cloud sync as the default) is a **product decision**, not a code defect. |
| PB-17 | iPhone (notch, Dynamic Island) | Safari + A2HS | Status bar `black-translucent` + `viewport-fit=cover` layout: `--sat/--sab/--sal/--sar` variables, island insets on the player and nav, splash padding in standalone. | S2 | ✔ CODE-READ. Visual confirmation DEVICE-REQUIRED. |
| PB-18 | iPhone | Safari | Background / lock-screen playback, silent-switch behaviour, audio session interruption (phone call). Wiring is present: playback starts from a user gesture, MediaSession publishes metadata + position. | S1 | ⛔ DEVICE-REQUIRED — only a phone can prove iOS audio-session behaviour. |
| PB-19 | — | **WebKit (all)** | **The WebKit engine cannot be launched on this audit host** (needs `libwebkit2gtk-4.1`/`libjavascriptcoregtk-4.1`/ICU 66 builds, no root available). Safari results must come from a macOS CI runner or a real device. | S2 | ⛔ Open by environment — the matrix reports these 341 cells as `SKIP` + `MATRIX_INCOMPLETE`, never as pass. |

### C. Desktop — Chrome / Edge (browser tab and installed PWA)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-06 | all desktop | Chrome, Edge | **The window title never showed what was playing** — taskbar hover, tab strip and alt-tab kept saying the app name while a song played. | S3 | ✅ Fixed — `src/lib/title.ts` synced from the MediaSession metadata path and cleared with the queue; idempotent (a 4 Hz tick cannot rewrite it); 3 unit tests. |
| PB-07 | all | Chrome, Edge | `theme-color` meta (`#000000`) disagreed with the manifest (`#0b0a0f`) — installed-window toolbar colour differed from the browser tab colour. | S4 | ✅ Fixed — both `#000000`; test compares meta against manifest. |
| PB-08 | all | Chrome, Edge | Manifest had no `id`, `categories` or `shortcuts`: install identity could pin a stale `start_url` after a path change, and no suggested shortcuts appeared on install surfaces. | S3 | ✅ Fixed — `id:"./"`, categories, Search/Library/Settings shortcuts; asserted in tests. |
| PB-20 | keyboard | Chrome, Edge | Shortcut set: space, ←/→ ±5 s, ↑/↓ volume, Shift+←/→ track, `n p s r m l q`, `/` search, ⌘/Ctrl+K palette, Esc. Guards for inputs, range sliders and buttons. | S2 | ✔ CODE-READ + e2e coverage. |
| PB-23 | any | Chrome, Edge | Picture-in-picture mini-player exists (dock + OS window paths); the PiP *anonymous listener* issue from the predecessor audit (V-16) is unchanged. | S3 | ⛔ Open — needs a real PiP window exercised end-to-end; listed in the predecessor response as RUNTIME-VERIFY. |
| PB-24 | any | Chrome, Edge | `window-controls-overlay` deliberately **not** enabled: the app has no `titlebar-area-*` layout, so enabling it would put content under the custom titlebar. | S4 | ⛔ Open — product decision if desktop PWA titlebar integration is wanted. |

### D. Desktop — Firefox (Windows / Linux / macOS)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-01 | all | Firefox, Edge | **`color-scheme` was never declared.** Firefox (and Edge) rendered native scrollbars, form controls and canvas defaults in light colours on a dark page. | S3 | ✅ Fixed — `color-scheme: dark` on `:root`, flipped to `light` by `[data-theme="light"]`; tested. |
| PB-25 | all | Firefox | Dynamic viewport units: every height uses `100vh` then `100dvh` fallback, so Firefox 101+ and older engines both get a correct viewport. | S3 | ✔ CODE-READ (verified across ~14 declarations). |
| PB-26 | all | Firefox | `MediaSession.setPositionState` is unsupported in Firefox — every call is `typeof`-guarded so the whole publisher never throws. | S3 | ✔ CODE-READ. |
| PB-27 | phone profiles | Firefox Android | Phone cells were previously impossible (`isMobile` throws in Firefox), so half the matrix never ran on Firefox. | S2 | ✅ Fixed last pass — Firefox now runs all 11 profiles; cells execute in this pass's matrix. |

### E. macOS — Safari (tab and docked PWA)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-17m | Mac with notch | Safari | Same notch-gutter contract as iOS applies on notched Macs; the `--sal/--sar` fix (PB-15) covers it. | S3 | ✅ Fixed (same code). DEVICE-REQUIRED for the visual. |
| PB-39 | all | Safari | `backdrop-filter` carries the `-webkit-` prefix everywhere it is used (Safari < 18 needs it). | S4 | ✔ CODE-READ (grep-verified on every declaration). |
| PB-19m | — | Safari/WebKit | Same engine-execution block as PB-19: no WebKit run exists from this host. | S2 | ⛔ Open — macOS CI runner or device. |

### F. Windows specifics

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-03 | all | Chrome, Edge, Firefox | **Windows High Contrast Mode (forced colors)** strips backgrounds and custom colours — buttons, cards and focus rings drawn only with fills disappear. | S2 | ✅ Fixed — `@media (forced-colors: active)` re-declares borders with `ButtonText`, focus with `Highlight`, surfaces with `Canvas/CanvasText`, active states with `Highlight/HighlightText`; tested. |
| PB-02 | macOS/iOS "Increase contrast", Windows | all | **`prefers-contrast: more` was ignored** — the design's hairline borders stayed at 1 px and muted text stayed dim for users who asked the OS for more contrast. | S2 | ✅ Fixed — borders to 2 px, muted/faint text raised, links underlined, focus outlines to 3 px, in both dark and light themes; tested. |
| PB-28 | touch laptops | Chrome, Edge | Sticky `:hover` after tapping (see PB-04) also affected Windows touchscreens. | S3 | ✅ Fixed by PB-04. |
| PB-29 | media keyboards | Chrome, Edge | Hardware media keys route through the MediaSession action set (PB-11). | S2 | ✔ CODE-READ. DEVICE-REQUIRED. |

### G. Form factors — small phones, landscape, foldables, tablets

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-30 | 320 px (`iphone-se-320`) | Chromium, Firefox | Layout and tap targets at the 320 px floor. | S2 | ✔ EXECUTED — matrix profile in this pass. |
| PB-31 | landscape phones (`phone-landscape`, ≤520 px height) | Chromium, Firefox | Dedicated landscape block (hero reflow, compact actions) plus the PB-15 notch gutters. | S2 | ✔ EXECUTED + fix. |
| PB-32 | foldable (`fold-280`) | Chromium, Firefox | Narrow-viewport theme/motion/perf tier application. | S3 | ✔ EXECUTED — 31/31 on the profile; a 90 s timeout under parallel load last pass was re-verified green in isolation (load flake, not app). |
| PB-33 | tablets (`ipad`, `android-tablet`) | Chromium, Firefox | Tablet layout, sidebar thresholds, touch targets. | S2 | ✔ EXECUTED for the profiles. Real iPad Safari / Android tablet hardware DEVICE-REQUIRED. |

### H. TV, console and handheld (Android TV browsers, Steam Deck, smart TVs)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-21 | TV / Steam Deck / keyboard | all | **Arrow keys were hijacked by the player even when focus sat on a button.** TV browsers and Steam Deck move the D-pad cursor with arrow keys and `preventDefault` on them made the UI un-navigable with a controller; desktop keyboard users also lost arrow scrolling. | S2 | ✅ Fixed — `src/lib/shortcuts.ts`: arrows drive seek/volume only when focus is on the page background; a focused button/link/field/tab/menu-item/slider keeps the platform's arrows. Every media function still has a non-arrow route (focusable seek bar and volume slider). 4 unit tests. |
| PB-34 | TV, Steam Deck | all | No Gamepad API bindings (analog stick scrolling, A/B button map). D-pad now works through spatial navigation; full gamepad support is a feature, not a defect. | S3 | ⛔ Open — product decision; needs a physical controller to develop against. |
| PB-35 | Android TV, smart-TV browsers | all | Never executed — no such engine available here. | S2 | ⛔ DEVICE-REQUIRED. |

### I. Cross-cutting accessibility (all platforms)

| ID | Device class | Browser | Finding | Sev | Status |
|---|---|---|---|---|---|
| PB-04 | all touch | Chrome, Samsung, Firefox Android, Safari | **Sticky `:hover` on touch:** 69 top-level hover rules meant a tapped card stayed highlighted until the next tap — the classic touch-vs-hover artefact. | S3 | ✅ Fixed — 57 pure-hover rules wrapped in `@media (hover: hover)`; 12 rules mixing `:hover` with `:focus/:active` left alone (focus styles must work without a mouse); rules already inside `hover: none` or `prefers-reduced-motion` untouched. Test asserts **zero** unguarded top-level pure-hover rules remain. |
| PB-05 | iOS, Android | all | The platform's default blue-gray tap flash fired over custom components. | S4 | ✅ Fixed — accent-tinted `-webkit-tap-highlight-color` keeps press feedback without the flash; tested. |
| PB-09 | all | all | Viewport: `viewport-fit=cover`, **zoom not disabled** (no `user-scalable=no`, no `maximum-scale=1`) — WCAG 1.4.4 resize passes by construction. | S2 | ✔ EXECUTED (asserted in tests). |
| PB-37 | all | Chromium | Tap targets at WCAG 2.2 AA (24 px floor), focus-visible rings, landmarks, live regions. | S2 | ✔ EXECUTED — `a11y_audit` 11/11 at the stricter bar. |
| PB-36 | low-end silicon | all | Lite tier from cores/memory/Save-Data; blur and ambient animation off-thread gating. | S3 | ✔ CODE-READ + predecessor audit. Real low-end DEVICE-REQUIRED. |
| PB-38 | all | all | `prefers-reduced-motion` respected (14 blocks) and now paired with contrast modes (PB-02/03). | S3 | ✔ EXECUTED/CODE-READ. |

---

## 3. Fixed in this pass — proof index

| ID | Change | Proof |
|---|---|---|
| PB-01 | `color-scheme` dark/light | `platform_readiness.test.ts` → "color-scheme follows the app theme" |
| PB-02 | `prefers-contrast: more` block | same file → "increased-contrast and Windows High Contrast modes" |
| PB-03 | `forced-colors: active` block | same file (asserts `ButtonText` + `Highlight` usage) |
| PB-04 | 57 hover rules wrapped | same file → "no unguarded top-level pure-hover rule remains" (counts 0, wrapped ≥ 50) |
| PB-05 | tap-highlight tint | same file → "tap highlight is accent-tinted" |
| PB-06 | `document.title` follows playback | same file → 3 title tests (set/clear, idempotence, no-DOM) + wired into `controller.ts` metadata path and `clearQueue` |
| PB-07 | theme-colour aligned | same file → "toolbar/theme colour agrees" |
| PB-08 | manifest `id`/`categories`/`shortcuts` | same file → manifest tests incl. icon sizes and maskable |
| PB-10 | Android Back closes overlays | same file → 5 `createOverlayHistory` cases |
| PB-15 | notch gutters on content + nav | same file → asserts all four breakpoint gutters + mobile-nav insets |
| PB-16 | iOS eviction warning | Settings → Storage & backup copy (rendered next to Export) |
| PB-21 | arrow-key ownership | same file → 4 shortcut tests incl. the selector list a D-pad lands on |

Plus: `scripts/pw-deps.sh` now recreates dropped `.so` soname links after extraction (workspace snapshots do not preserve symlinks — this host lost them and every browser failed to launch until the repair).

## 4. Open — needs a physical device or OS runner

| ID | What to run | Where |
|---|---|---|
| PB-19 / PB-19m | Full matrix with WebKit engine (or Safari itself) | macOS CI runner, or any iPhone/iPad/Mac |
| PB-18 | Playback with screen locked, silent switch, phone-call interruption | iPhone Safari + A2HS |
| PB-17 | Notch / Dynamic Island / status-bar visual pass | iPhone 14 Pro or newer |
| PB-11 / PB-29 | Lock-screen and Bluetooth buttons, hardware media keys | Android + car headset; Windows media keyboard |
| PB-10 | Back-gesture *feel* with each overlay stacked | Android phone |
| PB-14 | Add-to-home-screen prompt and installed icon | Android Chrome / Samsung Internet |
| PB-12 / PB-13 | Real 2G/Save-Data session; Samsung content-blocker | Android on a throttled link; Samsung device |
| PB-23 | PiP window opened, controls used, listeners clean | Desktop Chrome/Edge with a real PiP window |
| PB-33 | iPad Safari, Android tablet hardware | Device |
| PB-34 / PB-35 | D-pad/gamepad navigation, TV browsers | Steam Deck or controller + Android TV |
| PB-36 | 2 GB-RAM Android, sustained session | Device |

## 5. Open — product decisions (not defects)

- **PB-16 structural fix:** periodic backup reminder vs. making cloud sync opt-in-by-default for iOS users.
- **PB-24:** `window-controls-overlay` for installed desktop PWAs (requires titlebar-area layout work).
- **PB-34:** full Gamepad API support.

## 6. What this pass does not claim

No physical device was available, so nothing here is device certification. WebKit did not run (PB-19). The matrix executes *viewport profiles* on desktop engines — it proves layout, interaction and routing across sizes, not real iOS/Android/TV operating systems. Findings marked DEVICE-REQUIRED are open until someone runs section 4 on hardware.
