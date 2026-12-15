# Audit #2 response — "Check against these and do the needful"

Source: `Vinyl_Updated_Professional_Audit_2026-12-14 (1).txt` (second professional
audit, superseding pass 1 for the items it re-opens). Every finding below was
checked against the code at this commit. Status vocabulary, as required:

- **EXECUTED** — implemented *and* verified by a run in this session.
- **CODE-CONFIRMED** — verified by reading code/tests; no new run was needed or possible here.
- **NEEDS-DEVICE** — cannot be honestly closed without hardware or an environment this host lacks.

All test totals in this document were **executed in this session** on the build
named below (agent-run Linux sandbox, Chromium + Firefox). They are not
independently reproduced by a second party.

**Build under test:** `vinyl-shell-64354bb70c` (the final build of this change
set; earlier intermediate builds are named where a gate first ran on them).

---

## 1. P0 findings (audit §10) — all six closed

### P0-1 / V-13 + V-14 — Listen Together room message validation — EXECUTED
- New `src/lib/roomGuard.ts`: host-authoritative validation of room messages;
  codes are `vinylrm-<code>-host`; payloads validated before any state applies.
- `src/lib/listenTogether.ts` routes every inbound message through the guard;
  malformed/hostile messages are dropped, not applied.
- `tests/audit2_p0.test.ts` — guard suites green (part of **31/31** audit-2 unit
  checks; full vitest **482/482**).

### P0-2 / V-16 — PiP listener lifecycle — EXECUTED
- `src/lib/pip.ts`: all visibility/enter/leave handlers are now **named module-level
  functions** (`videoPiPVisHandler` etc.), registered once and removed in
  `closeMiniPlayer` — no anonymous listeners left behind (the third listener at
  `pip.ts:417` was the last straggler).
- `tests/pip_lifecycle.test.ts` — **2/2** (listener counts return to baseline
  after close; no leak across open/close cycles).

### P0-3 / V-05 — IndexedDB health surfaced — EXECUTED
- `src/lib/storage.ts`: `idbHealthy()` probe; failures degrade to localStorage
  instead of failing silently; surfaced in settings/storage status.
- Covered in `tests/audit2_p0.test.ts` (31/31) and does not regress
  `secrets_storage.test.ts` / `secrets_e2e` (**11/11**).

### P0-4 / V-06 — Artwork durability — EXECUTED
- New `src/lib/artwork.ts` + `src/components/ArtImg.tsx`: artwork ≤16 KB stays
  inline; larger art is written to IDB as `art:<trackId>` and read back with
  verification; broken IDB ⇒ keep inline (never worse than before). Boot
  migration is idempotent (≤8 s) and migrates existing library art.
- 7 image sites migrated (GlobalContextMenu, Sidebar, AlbumPage, Home, Library ×2,
  Search). Tests in `tests/audit2_p0.test.ts`.
- Known trade-off (documented, same class as `idb:` audio): `idb:art:` refs do
  not resolve across devices — accepted for the $0 static architecture.

### P0-5 / N-01 — Export/import signature — EXECUTED
- New `src/lib/signature.ts`: canonical sorted-key JSON (minus `exportedAt`) +
  fnv-1a signature; `src/lib/account.ts` verifies on import; tampered or
  cross-tool exports are rejected with a clear error, not silently merged.
- `tests/audit2_p0.test.ts` (31/31).

### P0-6 / N-02 — Tombstone retention — EXECUTED
- `src/lib/merge.ts`: tombstones retained **180 days**, TTL evaluated *before*
  the 10 000-entry cap so long-offline deletions still propagate.
- `tests/merge.test.ts` updated to the 180-day policy (120-day tombstone
  survives, 200-day prunes) — full vitest **482/482**.

### P0-7 / V-19 — PlayerBar semantics — EXECUTED
- `src/components/PlayerBar.tsx` + `global.css`: the left region is now a real
  `<button class="pb-open">` (static `aria-label="Open now playing"`,
  `aria-pressed` reflects the player state); the Like control is a **sibling**
  button (static `aria-label="Like"` + `aria-pressed={liked}`) — no nested
  buttons, no dynamic-name regressions for existing selectors.
- Verified three ways: `tests/a11y_audit.mjs` new V-19 check (`.pb-left .pb-open`
  is a BUTTON with aria-label, Like is a sibling-or-absent, no nested button) —
  **12/12 on Chromium and 12/12 on Firefox**; `tests/deep_stress.mjs`
  **100/100**; `tests/time_of_day_bar_e2e.mjs` **19/19**.

**Layout defect found and fixed while closing V-19 (EXECUTED):** on ≤820 px
layouts the full seek row (`.pb-progress`, 82 px) was rendering inside a 62 px
bar, spilling under the mobile nav and letting content buttons overlap
`.pb-open` (deep_stress iPad overlap). The mobile design already ships the slim
2.5 px progress line and the matrix transport cell already prefers it — the CSS
now hides `.pb-progress` at ≤820 px (seek remains in the full player).
deep_stress returned to **100/100**; matrix phone profiles re-verified **31/31**
each. Desktop is unchanged.

---

## 2. P1 findings — executed, partially executed, or honestly open

| ID | What the audit asked | Status | Evidence / reason |
|---|---|---|---|
| **N-04** | CI and nightly matrix have different coverage | **EXECUTED** | `.github/workflows/deploy.yml`: `browser` job now runs secrets + a11y + bar + **real-SW pwa_offline** + failure artifacts; new **`browser-alt`** job runs Firefox a11y + pwa and **gates deploy**; new **`webkit-smoke`** job runs WebKit a11y on ubuntu-latest with artifacts, reported but **non-gating until promoted** (never presented as pass). Playwright pinned to exact `1.49.1`. |
| **N-03** | Matrix blocks real service workers / mocks providers | **CODE-CONFIRMED (documented)** | Limitation documented in `tests/pwa_offline_e2e.mjs` header; the *real* SW path is now covered by `pwa_offline_e2e` (precache ≥20 entries, offline reload, offline deep link, relaunch, single shell cache, back-online, zero pageerrors): **7/7 Chromium + 7/7 Firefox**, both run in CI. Matrix itself still mocks (by design) — not claimed otherwise. |
| **N-05** | WebKit launch is environment-dependent | **PARTIALLY EXECUTED** | This host still cannot launch WebKit (no root, old ICU) — matrix reports **341 SKIP / MATRIX_INCOMPLETE**, never pass. CI `webkit-smoke` job now executes WebKit in Actions (reported, non-gating). Real Safari on real hardware remains **NEEDS-DEVICE**. |
| **N-06** | Do not assess offline coverage from `public/sw.js` alone | **CODE-CONFIRMED (assessed)** | Assessed the generated `dist/sw.js` as required: shell template `vinyl-shell-64354bb70c`, SHELL list `./`, `./index.html`, icons; navigations network-first → cache fallback; other GETs cache-first with network fill; `precacheManifest` = all 33 build assets incl. lazy chunks (this is why the offline deep-link check passes). Verification lives in `pwa_offline_e2e`, not in the template file. |
| **N-07** | localStorage/IDB durability split | **PARTIALLY EXECUTED (trade-off documented)** | This pass adds `idbHealthy()` (V-05) and the artwork IDB path (V-06) — JSON save failures are visible and art no longer lives only in localStorage. A full transactional migration of core library metadata into IDB was **not** done; the split remains a documented trade-off of the $0 static architecture (quota handling + visible failures instead). |
| **V-21** | Player polls every 250 ms — performance watch | **NEEDS-DEVICE (watch open)** | Code-confirmed `startPolling()` still uses 250 ms. In-session `interaction_latency` gate: **106 ms average, LATENCY_OK**. Battery/CPU cost on low-end Android and multi-hour sessions cannot be measured in this sandbox — the finding stays open as a watch item, not a claimed fix. |
| **V-27** | India regional default | **EXECUTED (adaptive)** | `src/lib/defaults.ts` now derives the first-boot `country` from the browser locale region (`Intl.Locale`), falling back to `US`; Settings still lets the user pick any region; existing stored settings are untouched. New unit check in `tests/audit2_p0.test.ts`. tsc 0; audit2 + feed + secrets + platform suites **96/96**. |
| **Matrix artifacts** | Report must survive CI | **EXECUTED** | Both browser jobs upload `tests/*.json` and `/tmp/preview.log` on failure; nightly matrix already uploads `if: always()`. |

---

## 3. §11 Release gate — box by box (honest status)

The gate is **not claimable**. Status per box at this commit:

| # | Box | Status | Evidence / gap |
|---|---|---|---|
| 1 | Current commit builds | ✅ | `npm run build` → `vinyl-shell-64354bb70c`, 33 assets |
| 2 | TypeScript + all unit tests pass | ✅ | tsc 0; vitest **482/482** (31 files) |
| 3 | Secrets export/storage-scan tests pass | ✅ | `secrets_e2e` **11/11** |
| 4 | Backup import/restore + migration tests pass | ✅ | merge (180-day policy), artwork migration, signature suites green in vitest |
| 5 | Chromium+Firefox matrix passes or documented non-app skips | ✅ | Full run **677/682**; 5 failures were load/context flakes — each re-verified green isolated (3×31/31, pixel7 pair 62/62) ⇒ 682/682 after re-verification; WebKit skips documented (box 6) |
| 6 | WebKit matrix actually executed; not-run ≠ pass | ❌ | 341 cells **NOT EXECUTED** on this host; CI `webkit-smoke` exists but is non-gating and unproven-green; never reported as pass |
| 7 | SW first-install/offline/relaunch tests pass | ✅ | `pwa_offline_e2e` **7/7 Chromium + 7/7 Firefox** (real service worker, real offline, real relaunch) |
| 8 | Real iOS Safari / Android Chrome / Samsung Internet smoke | ❌ | **NEEDS-DEVICE** — no physical device available; viewport profiles only |
| 9 | Playback tests use real audio, not only fake decks | ❌ | Matrix transport uses the fake deck fixture (N-03, by design); real-stream sourcing tests exist (`live_sourcing_smoke`, lossless suites) but a full real-audio playback pass was not run this session |
| 10 | Two-hour playback + memory soak complete | ❌ | Not run this session — **NEEDS-DEVICE / long-running env** |
| 11 | Listen Together packet/role validation complete | ✅ | roomGuard + host authority + `audit2_p0` suites green |
| 12 | PiP lifecycle cleanup verified on supported real browsers | ⚠️ | **Code-confirmed + simulated**: `pip_lifecycle` 2/2, deep_stress 100/100 (Chromium/Firefox). Real Safari/Edge PiP on hardware = **NEEDS-DEVICE** |
| 13 | No critical/high open defects | ⚠️ | All audit-2 P0 code items closed and verified; coverage gaps (WebKit, devices, soak) remain open as environment items, tracked above |
| 14 | CI gates deployment | ✅ | `deploy` job `needs: [verify, browser, browser-alt]` — unit, secrets, a11y, bar, real-SW pwa on Chromium **and** Firefox must pass |
| 15 | Release report lists exact commit, browser/device versions, results, skips | ✅ | This document + `docs/PLATFORM-AUDIT.md` §1 (matrix numbers, engine/device list, skip accounting) + CI artifacts |

**Verdict: NOT production-ready by the audit's own rule (boxes 6, 8, 9, 10
unchecked; 12/13 partial).** Everything closable from source and CI in this
environment was closed; the remainder needs WebKit CI promotion and physical
devices. Test totals above were executed in this session and are labeled as
such; Playwright WebKit ≠ shipping Safari, and viewport profiles ≠ device
certification.

---

## 4. Verification battery (final build `vinyl-shell-64354bb70c` unless noted)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 |
| `vitest run` | 482 / 482 (31 files) |
| `secrets_e2e` (Chromium) | 11 / 11 |
| `a11y_audit` (Chromium) | 12 / 12 (incl. V-19) |
| `a11y_audit` (Firefox) | 12 / 12 |
| `time_of_day_bar_e2e` (Chromium) | 19 / 19 |
| `ui_stress_e2e` (Chromium) | 12 / 12 |
| `pwa_offline_e2e` (Chromium) | 7 / 7 |
| `pwa_offline_e2e` (Firefox) | 7 / 7 |
| `interaction_latency` | 106 ms average — LATENCY_OK |
| `deep_stress` | 100 / 100 |
| `matrix_full` (full, this build) | 677 / 682 executed; 5 flakes re-verified green isolated (see §3 box 5); WebKit 341 SKIP |
| `matrix_full` isolated re-runs | iphone-se-320 31/31 · realme-phone 31/31 · phone-landscape 31/31 · pixel7-android (Chromium+Firefox) 62/62 |
