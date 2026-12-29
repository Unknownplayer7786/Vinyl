# Design language — Spotify (adopted)

Source: `awesome-design-md/design-md/spotify/DESIGN.md`
([VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md)),
the Spotify entry from the curated DESIGN.md collection. Adopted2026-12-16 for
the full-UI polish pass.

## What was adopted

| Layer | Decision |
| --- | --- |
| Atmosphere | Content-first darkness: `#121212` page, `#181818` surfaces, `#1f1f1f` interactive, `#272727` elevated — the UI recedes so artwork carries the color. |
| Accent | Spotify Green `#1ed760` as the **only** brand color, functional only (play, active, CTA). Light theme uses `#1db954` for AA contrast. |
| Text | White `#ffffff`, silver `#b3b3b3` secondary, `#9a9a9a` faint (kept ≥4.5:1 on every surface). |
| Semantic | Negative `#f3727f`; green doubles as success. |
| Geometry | Pill buttons (`9999px`) with **uppercase +1.4px tracking** label system; circular (50%) play controls with **black glyph on green**. |
| Cards | `--radius`8px / `--radius-sm` 6px (spec6–8 for cards,6 for art). |
| Elevation | Spec shadows: `0 8px 24px rgba(0,0,0,.5)` on dark (light theme `.28`). |
| Type | Spec fallback stack (`SpotifyMixUI, CircularSp, …` first, system fonts resolve). |

## What was deliberately kept

- Layout architecture (topbar/sidebar, content, player bar, bottom nav) — the
  spec's layout principles match what Vinyl already ships.
- The glass layer (`--glass-*`) — it consumes the same tokens, so it inherits
  the charcoal palette automatically.
- Dynamic accent (`dynamicTheme`) — derives from artwork, per the spec's
  "album art provides the color" principle; the base/accent default is green.
- Light theme — the spec is dark-only; Vinyl's light mode stays functional
  with the green AA variant.
- Solid `backgroundColor` under every gradient card art — required by the
  a11y audit (`bgOf`) and the ≥3:1 glyph rule.

## Verification

Every gate re-run after adoption: tsc, vitest, a11y (contrast!), core/home/mood
e2e, platform/deep/ui/adaptive/responsive stress, features + regression suites,
MCP DevTools stress (vitals/console/network/soak), Lighthouse (a11y100 / SEO100),
full device matrix.

## MCP verification pass (2026-12-16, getdesign MCP connected)

The official DESIGN.md was re-fetched through the getdesign MCP (`get_design
spotify`,12.8 KB) and cross-checked against the shipped CSS with
`export_tokens` (css-vars). Deltas found and closed:

| Delta | Before | After (spec) |
| --- | --- | --- |
| Semantic tokens | only `--danger` | `+ --warning: #ffa42b`, `+ --announcement: #539df5` (light: `#946300` / `#1763c4`) |
| Border gray | `#383838` | `#4d4d4d` (spec quick-reference) |
| Elevation | dialog shadow only | `+ --shadow-md: 0 8px 8px rgba(0,0,0,.3)` (Level 2) on `.card:hover` |
| Search input border | `1px solid` | spec inset combo `rgb(18,18,18) 0 1px 0, rgb(124,124,124) inset` (light theme keeps its border) |
| Info toasts | unstyled border | `.toast.info` → announcement blue (every existing `toast(…, 'info')` call site) |
| Lossless badge | off-palette `#f6c95e` | `var(--warning)` `#ffa42b` |
| Danger tints | hardcoded `rgba(255,94,126,…)` | derived from `var(--danger)` via `color-mix` |
| Type cap (10–24px) | page30 / hero34 / detail36 / stats30 / mood25 | all `24px`, weight `700`, tracking `normal` |
| Badge weight | 700 | 600 (spec) |
| Social card | no og/twitter tags, no image | `public/og.png` (1200×630, spec palette) + full og/twitter meta (absolute Pages URL) |

Deliberate keeps (unchanged): accent focus ring over the spec's black focus
border (visible-focus a11y + dynamic accent), card hairlines (glass layer +
light theme), `.btn` padding `10px 18px` (touch sizing), uppercase badge voice
(consistent with the pill label system), SpotifyMixUI stack as first choice
with system fallbacks (proprietary font not bundled).

