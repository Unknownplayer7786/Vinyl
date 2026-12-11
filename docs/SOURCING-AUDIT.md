# YumaPlayer vs Vinyl — FLAC & backup-source audit

Repo audited: <https://github.com/MuwMx/YumaPlayer> (`main`, `0ec2fc9`), 20 Gradle modules,
Kotlin/Android. Audited modules for sourcing: `flaccore/**`, `app/**` streaming glue.

## Verdict

**Yuma cannot be loaded into Vinyl as code, and its providers cannot be ported.**
It is a native Android app; Vinyl is a browser PWA. GPL-3.0 also means copying its
source into Vinyl's GPL-3.0 codebase is licence-compatible but *pointless for the
parts that matter*, because those parts rely on capabilities a web page does not have.

**Three ideas from it are genuinely better than what Vinyl had, and all three are now
implemented** (`src/lib/streamSession.ts`, wired into `src/lib/api.ts` and
`src/player/controller.ts`):

| Yuma mechanism | What it prevents | Vinyl before | Vinyl now |
|---|---|---|---|
| `FlacStreamUrl.expiresAtMs` (signed-URL expiry, qbdlx reads `etsp`) | A cached URL that 403s **mid-song** — the "song skips/restarts halfway" glitch | URL cached for a flat 5 min regardless of its own lifetime | `ttlForUrl()` reads `etsp`/`expires`/`X-Amz-*`, never hands out a URL inside a 20 s safety margin, caps at 5 min |
| `MonochromeSource.MissMemoryMs` (30 min) | Re-racing a dead catalogue on every playlist pass — wasted time + pointless traffic | Every play re-queried every mirror for songs the catalogue does not have | `noteMiss()`/`isKnownMiss()` per tier+query, 30 min, cleared on success |
| `AggregatorRateLimiter` (per-source bucket, 429 backoff, circuit breaker, self-tuning rate) | Hammering a community mirror until the operator's account is suspended; retrying a dead host forever | Binary "2 fails → 10 min park" per host; a 429 was treated as death | Per-source breaker (3 fails → 5 min), 429 backoff honouring `Retry-After` (capped 10 min), a persistent trust penalty that decays only on clean successes |

Plus the mid-play half of the expiry idea: when the deck rejects a URL, `invalidateStreamUrl()`
drops it from the cache so recovery re-resolves a **fresh** URL from the same tier instead
of replaying the dead one (which used to cause either a silent skip or a demotion).

## What was deliberately NOT taken

| Yuma feature | Why not |
|---|---|
| `qbdlx` — direct Qobuz API with MD5 signing + a rotating pool of paying users' auth tokens | Requires embedded Qobuz account credentials and server-side request signing; would be piracy-adjacent credential sharing and is impossible from a browser (CORS). |
| `MonochromeSource` server scraping (`tracks.monochrome.st/search/tracks`) | No CORS headers → unreadable by a web app without a proxy; Vinyl already uses the CORS-enabled Monochrome gateway. |
| Range-probe FLAC header validation (`bytes=0-41`, "is it really FLAC") | Browsers cannot inspect a response body's magic bytes of a cross-origin stream without CORS; Vinyl verifies via `format`/`manifest`/`encrypted` fields and the audio element's own decode error, which is equivalent in effect. |
| `TrackMatcher` weighted scoring | **Not better.** Yuma's title gate is `title >= 0.55` and artist `>= 0.5` — looser than Vinyl's (`jaccard >= 0.75` title, artist hard-gate, duration gate ±8%). Keeping Vinyl's matcher avoids wrong-song swaps. |
| Native Hi-Res bit-perfect output, DSP engine | Android audio HAL / ExoPlayer features; not reachable from a PWA. |

## Not proven here (honest limitation)

Real FLAC playback needs a live catalogue. In this sandbox the internet-facing mirrors are
unreachable, so the tier logic was proven with **fault injection** (`tests/sourcing_glitch_hunt.mjs`:
7 failure modes × 3 engines × 6 devices) and unit tests (`tests/stream-session.test.ts`, 32
assertions on expiry, miss memory, breakers, 429s and `Retry-After`). The live site uses the
same real catalogue as before; nothing about *which* providers Vinyl talks to changed, only
how it caches, retries and backs off.

## Verification harness (`tests/sourcing_glitch_hunt.mjs`)

7 failure-mode scenarios × 3 engines × 6 device profiles. Last full run:
**126/126 — `SOURCING_OK`** (`/tmp/sourcing_z.log`).

The harness is hermetic — every mirror is mocked, all real hosts are blocked —
and asserts only on observable behaviour: the traffic a tier actually received,
the player's own `__vinylPlayerSnapshot()` (engine/codec/playing/loading), the
audio element, the Media Session, and page errors.

Three findings that are **not** product bugs and are now encoded in the harness
so they can never be mistaken for one again:

1. **Mocked media cannot always be decoded.** A synthetic WAV/FLAC served from a
   mocked host plays in Chromium but is not requested at all by Firefox for
   cross-origin media, and WebKit refuses to paint an intermediate codec badge.
   The player then escalates to the YouTube deck — the correct behaviour. The
   harness asserts the tier was *consulted for this track* (request traffic),
   and treats "deck after a real attempt" as a pass, but a deck that appears
   without any attempt is still a failure.
2. **CORS preflight must be complete in mocks.** A mock answering `OPTIONS`
   without `access-control-allow-headers/methods` rejects the whole fetch in
   Firefox/WebKit (Chromium is laxer), which looked exactly like "JioSaavn
   silently vanished".
3. **`.vinyl-spin` is the record animation, not a loader.** The busy check now
   uses `[aria-busy="true"]` / `.is-loading` on the transport only.

`src/player/controller.ts` exposes a read-only `window.__vinylPlayerSnapshot()`
(snapshot only, no mutators) so sourcing tests and bug reports can state which
tier the player chose without scraping the UI.

## Verification status (batch 12)

| Suite | Scope | Result |
| --- | --- | --- |
| `tsc --noEmit` | whole app | clean |
| `vitest run` | 18 files | **292/292** |
| `npm run build` | production | `index-DD0yhH37.js` 701.17 kB / gzip 212.24 kB |
| `sourcing_glitch_hunt` | 7 failure modes × 3 engines × 6 devices | **126/126 — SOURCING_OK** |
| `live_acceptance` | built app, 3 engines × 4 device profiles | **12/12 each** |
| `live_acceptance` (deployed URL) | WebKit/Chromium/Firefox × iPhone 13, Pixel 7, desktop | **12/12 each (108 checks)** |
| `live_sourcing_smoke` | deployed URL, real network, 3 engines | `LIVE_SOURCING_OK` on all three |
| `matrix_full` | 3 engines × 11 device profiles × 31 cells | Chromium + WebKit 11/11 devices; Firefox 10/11 re-verified (realme-phone 31/31) |
| `ui_stress_e2e` / `deep_stress` / `platform_stress` | UI + platform | 12/12, 100/100, 43/43 |
| `features_e2e` / `foryou_e2e` / `regression_bugs` / `e2e` / `upgrades_e2e` / `ios_safari_e2e` / `new_features_e2e` / `responsive_audit` / `adaptive_stress_e2e` | features | all *_OK (adapted 20/20) |

Deployed: `main` at `72402fb`, Pages workflow **success**, live bundle
`index-DD0yhH37.js` matches the local build byte-for-byte.
