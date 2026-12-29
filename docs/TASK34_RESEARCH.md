# Competitor teardown → Vinyl feature plan (task 34)

Research date: 2026-12-03. Sources: lastwave.app + github.com/Clash-Projects/LastWave-native,
spotiflac.com/extension + reddit.com/r/MornyeApp + github.com/mornyeapp/Mornye,
github.com/Pumyk/Revera + github.com/caruno-git/Revera (docs/README/DeepWiki).

## 1. LastWave (YouTube Music client, Android/Desktop)

| Aspect | Theirs | Verdict for Vinyl |
| --- | --- | --- |
| 15-band parametric EQ + AutoEQ headphone presets | Biquad chains tuned per headphone model | **TAKE** — built-in target-curve presets (Harman target, diffuse-field neutral, bass boost, warm, vocal presence, V-shape) on our existing 5-band WebAudio EQ + preset import |
| Liquid Glass UI, backdrop refraction shaders | Native shaders | Vinyl already ships layered glass — **TAKE** a light specular-edge polish only; full refraction shader too heavy for low-end web |
| Starts on fastest stream, upgrades to FLAC in background | Parallel upgrade switch | We already race tiers speculatively; FLAC-first priority kept (task-33 rule) — no change |
| Per-network quality limits (Wi-Fi/mobile) | Separate caps | We have `lowDataMode` — covered |
| Opus fallback | Codec fallback | Tier ladder already covers |
| Skip silence, ReplayGain/LUFS, tempo/pitch | DSP | We have R128-ish normalization + tempo/pitch; skip-silence is CPU-costly and risky on web — **SKIP** |
| Listen-together rooms, Discord Rich Presence, scrobbling | Social | Not portable / out of scope — **SKIP** |
| Provider-module URL (Telegram/Discord/GitHub gated) | Addon portal | We verified and integrated the open protocol + built-in Archive source in task 33 — done, no gating |
| Smoother scrolling, smarter cache (4 GB) | Perf pass | **TAKE** the spirit → Performance mode (below) |

## 2. Mornye / SpotiFLAC (FLAC downloader + local player)

| Aspect | Theirs | Verdict for Vinyl |
| --- | --- | --- |
| Extension Store via repository `registry.json` | JSON registry → install packs | **TAKE (lite)** — "source packs": same-origin `/source_registry.json` listing preset instance bundles (lossless/saavn/piped/invidious), one tap fills Settings lists. No script execution — data only |
| Paste a Spotify/Tidal/Apple link → search resolves it | Link ingestion | **TAKE** — paste a YouTube / music.youtube / youtu.be / JioSaavn link (or raw video id) into search and we resolve + play directly |
| Provider priority order | Ordered extensions | Our instance list order already is priority — no change |
| Batch album/playlist download, queue mgmt | Offline batch | We have IndexedDB offline cache + queue — covered |
| Metadata embedding (lyrics/art/label into FLAC) | File tags | Not applicable to web playback — **SKIP** |
| CSV import with track links | Library import | **TAKE (optional)** — defer unless time allows |

## 3. Revera (Spotify client fork, Android/TV/Wear)

| Aspect | Theirs | Verdict for Vinyl |
| --- | --- | --- |
| Stats for nerds (codec, sample rate, bit depth, bitrate, output) | Live stream inspector | **TAKE** — tap the codec badge → "Stream info" sheet: tier, host, engine, format, sampleRate, bitDepth, bitrate, probed-FLAC?, CORS mode, duration. Pairs with our honest-badge philosophy |
| Immersive vs Classic layouts (mesh backdrop, glass sheets, adaptive cover sizing) | Two looks | We ship one polished look; adaptive cover sizing is a nice-to-have — **SKIP layout switch**, keep single design |
| Live Radio (Radio Browser, HTTPS only, favorites) | Free directory | **TAKE** — Radio section: genre/mood chips + search over radio-browser.info (verified `ACAO: *`, `/json/stations/search` 200), stations play through the existing direct `<audio>` deck, favorites persist locally |
| 10-band EQ, A-B loop, playback speed, skip silence | Playback tools | EQ covered above; **TAKE A-B loop** (small, safe); skip-silence **SKIP** (CPU + cut risk) |
| Word-by-word lyrics + Genius meanings | Lyric enrichment | Line-synced lyrics already shipped; word timings unavailable from LRCLIB — **SKIP** |
| Sandboxed script extensions w/ permission prompts | Extension runtime | Too heavy for a static CSP web app — our data-only source packs cover the need |
| Night Blackout, TV/Wear layouts | Device layouts | Not applicable |

## 4. Cross-cutting: "adapt to different processing powers"

Direct user requirement. Plan:

- `src/lib/perf.ts` — device class from `navigator.hardwareConcurrency` + `navigator.deviceMemory` plus a 2 s rAF FPS sample after boot → `high | balanced | saver`.
- Settings → Performance: **Auto (default)** / Power saver / Balanced / Full effects.
- Power-saver effects under `perf-saver` root class: ambient canvas particle count ↓, blur radius ↓, spring animation intensity ↓, canvas FPS cap 30, backdrop layers simplified.
- Respect `prefers-reduced-motion` (auto → saver visuals).
- Test devices report high cores/memory in CI → effects stay full → no matrix surprises.

## 5. Ship order

1. **Stream info sheet** (Revera) — pure UI over existing ResolvedStream data.
2. **EQ target presets + import** (LastWave) — extend existing EQ.
3. **Link-paste search** (Mornye) — search box URL detection.
4. **Radio** (Revera) — new section, radio-browser.info verified.
5. **Performance mode** (user) — perf.ts + Settings + CSS.
6. **Source packs lite** (Mornye) — same-origin registry JSON + Settings UI.
7. Glass specular polish — last, only if visual checks stay green.

Every step: tsc + vitest + build → battery → matrix → push → CI → post-push → feature list.
