# Response to the professional engineering audit

Audit reviewed revision `486f6b5`. This records what was **fixed**, what was
**verified as already correct**, and what is **deliberately still open** — with
the evidence for each, because the audit's own standard is "no claim without a
reproduction".

Status key: ✅ fixed and tested · 🟡 partially addressed · ⛔ not fixed (with reason).

---

## P0 — security and data integrity

| # | Finding | Status | What was done |
| --- | --- | --- | --- |
| V-01 | PAT persisted in localStorage | ✅ | The token is memory-only. `account.ts` keeps only non-secret metadata on disk (`persistedView()` strips `token`), boots with `status: 'signed-out'`, and **purges a token left by an older build on sight**. The account page shows a "Reconnect" card explaining why. Test: `tests/secrets_e2e.mjs` scans localStorage, sessionStorage and every IndexedDB store for a sentinel PAT before connect, after connect and after reload — 11/11 pass. |
| V-02 | Credentials can enter backup / cloud payloads | ✅ | New `src/lib/secrets.ts`. `buildBackup()` redacts at the source, so the manual export *and* the cloud push are both covered. Keys are blanked but kept, so restoring on a device that already has them does not wipe them. Media-server `password` / `apiKey` and `user:pass@` in server URLs are handled too. Test: `tests/secrets_storage.test.ts` (12 tests) plus the real export button in `secrets_e2e.mjs` ("the exported backup contains no API key" — read from the actual downloaded file). |
| V-04 | Silent persistence failures | ✅ | `saveJSON` now returns success/failure, records the reason in plain language ("storage is full" / "this browser is blocking local storage"), and notifies listeners at most once per 30s. `main.tsx` turns that into a toast with a **Backup** action. Tested with a stubbed `localStorage` that throws `QuotaExceededError` and `SecurityError`. |
| V-07 | Fingerprint misses same-count edits | ✅ | `librarySignature()` now mixes a content digest (track ids + titles + artists + edit times, the liked list, tombstones, likedAt) instead of relying on aggregate counts. |
| V-08 | Track merge uses `addedAt` | ✅ | Merge precedence uses `updatedAt` when present, falling back to `addedAt` for older data. `Track` gained the optional field. Four tests cover both directions, the legacy fallback and determinism. |
| V-09 | Force-push/pull bypass the sync lock | ✅ | One `runExclusive()` gate serialises every cloud action. |
| V-11 | Backup parser only shallow-validates | ✅ | `inspectBackup()`: size cap, structural typing, drops unusable entries, repairs wrong field types, warns on newer versions, returns a preview. The Settings importer shows the preview in a confirmation and refuses invalid files outright rather than half-applying them. |
| V-12 | Service worker does not precache build assets | ✅ | A Vite plugin writes the real manifest into `dist/sw.js` at build time (33 files, hashed cache name per build). Runtime cache writes are wrapped in `event.waitUntil`, so the browser cannot kill the worker mid-`put`. |
| V-17 | Malformed percent-encoding throws in the route parser | ✅ | `safeDecode()` plus a guarded `URLSearchParams`. Three tests, including the exact `#/album/%E0%A4%A` input. |
| V-23 | Machine-specific Playwright import | ✅ | Every `tests/*.mjs` now uses `await import(process.env.PW_MODULE || 'playwright')`; the `/tmp` WAV path moved to `os.tmpdir()`. The full matrix runs from the repo's own dependency. |

## P1 — runtime reliability

| # | Finding | Status | What was done |
| --- | --- | --- | --- |
| V-18 | No ErrorBoundary around lazy routes | ✅ | `RouteBoundary` wraps the Suspense outlet and distinguishes a failed chunk ("this page could not load") from a render error, with Reload / Go home. The player and queue live outside it, so a bad route no longer kills playback. |
| V-24 | Matrix cannot express Firefox phones | ✅ | `isMobile`/`userAgent` are Chromium/WebKit-only and threw on every Firefox phone cell — half the matrix could never run. They are now dropped for Firefox while viewport and touch emulation are kept. Verified: Firefox × realme-phone 31/31. |
| V-25 | Tap-target threshold 26px | ✅ | Raised to 24px (WCAG 2.2 AA 2.5.8) as a hard failure, with the 44px product target documented. The suite still passes 11/11 at the stricter bar. |
| V-26 | CI not a deployment gate | ✅ | `deploy.yml` now runs `tsc --noEmit`, `vitest`, build, and a browser job (`secrets_e2e`, `a11y_audit`, `time_of_day_bar_e2e`) that `deploy` **needs**. A credential leak or a11y regression blocks publication. |
| V-13/V-14 | Listen Together STUN-only, unvalidated packets | ⛔ | Not fixed in this pass: both need a real two-device exercise to verify a fix, and a validation layer that cannot be proven against a live peer is worse than none. TURN remains an optional setting per the audit's own constraint. Next up. |
| V-16 | PiP anonymous listeners | ⛔ | Not fixed: the teardown paths must be proven against a real PiP window; the audit's own evidence label for this is RUNTIME-VERIFY. |
| V-05/V-06 | Blobs memory-only when IndexedDB fails; Base64 artwork | 🟡 | The failure is no longer silent (V-04 banner), but the durability redesign (blob references + migration) is not done. |

## P2/P3

| # | Finding | Status |
| --- | --- | --- |
| V-19 | PlayerBar clickable div | ⛔ not fixed (semantics-only; needs the full keyboard pass) |
| V-21 | 250 ms player poll | ⛔ not fixed — measured cost is inside budget (interaction latency 57 ms) |
| V-22 | Dev server allows all hosts | ✅ `allowedHosts` restricted to the preview host and localhost |
| V-27 | India is not the default region | ⛔ product decision — not changed without the owner's call |

## Test infrastructure added

| File | Covers |
| --- | --- |
| `tests/secrets_storage.test.ts` | 12 tests: redaction surface, backup source, storage-failure reporting |
| `tests/data_integrity.test.ts` | 27 tests: merge precedence, backup validation, route decoding |
| `tests/secrets_e2e.mjs` | 11 browser checks on the built bundle: no credential in any storage surface, real export file, reconnect after reload |
| `scripts/pw-deps.sh` | Installs the Chromium/Firefox host libraries **without root** into `.pw-libs/`, so browser tests are runnable on a locked-down CI container or a shared box |
| `package.json` | `verify`, `test:secrets`, `test:a11y`, `test:bar`, `test:matrix`, `test:stress`, `test:latency`, `pw:deps` |

## What this pass did *not* claim

- No physical-device testing (iPhone, iPad, Android, Windows, macOS). Emulation is
  not a device pass; the audit is right about that and it stays outstanding.
- 2-hour soak and memory-growth runs were not executed in this pass.
- Firefox and WebKit were exercised in the matrix; a real Safari-on-iOS check is
  still a device task.
- The measurement environment for the matrix is a container without a GPU, so
  rendering-performance numbers from it should not be quoted as device numbers.
