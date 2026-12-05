# Vinyl UI — Yuma Design System (YDS 2.2) port

Vinyl's interface is a web port of the **Yuma Design System** used by YumaPlayer
(`docs/design/YDS.md` upstream). The goal is the same character: *segmented glass
geometry, accented matte icon badges, breathable whitespace, and tactile
micro-interactions* — calm, deep, and music-first.

## Token mapping

| YDS token | Android | Vinyl CSS |
| --- | --- | --- |
| `SegmentInner` | 5dp | `--r-inner: 5px` |
| `Small` | 12dp | `--r-small: 12px` |
| `Medium` (buttons, chips) | 16dp | `--r-medium: 16px` |
| `SegmentOuter` (cards, group edges) | 22dp | `--r-outer: 22px` |
| `SheetList` | 24dp | `--r-sheet-list: 24px` |
| `Sheet` (modal sheets) | 28dp | `--r-sheet: 28px` |
| `Max / Pill` (FAB, badges) | 32dp / circle | `--r-pill: 32px` |
| `SegmentGap` | 1.5dp | `--seg-gap: 1.5px` |
| `Section` spacing | 12dp | `.settings-section { margin-bottom: 12px }` |
| `GlassBorderThickness` | 0.5dp | 1px hairline (`--hairline`) |
| `glassBackground` (dark) | `onSurface` @ 8% | `--glass: rgba(255,255,255,.075)` |
| `glassBackground` (light) | white @ 65% | `--glass: rgba(255,255,255,.65)` |
| `glassBorder` | `primary` @ 10–14% | `--glass-border: color-mix(accent 12%)` |
| `cardBackgroundOpaque` | `#1C1C1E` | `--card-opaque: #1c1c1e` |
| `PressScale` | 0.96 | `--press: 0.96` |
| `pressSpring` (damping 0.6) | spring | `--spring: cubic-bezier(.34,1.4,.64,1)` |
| Stack easing | `CubicBezierEasing(.2,0,0,1)` | `--ease-stack` @ 350ms |
| `BackdropRecessionScale` | 0.92 | `.nav-layer.receded { scale(.92) }` |
| `BackdropMaxCornerRadius` | 28dp | `.nav-layer.receded { radius: var(--r-sheet) }` |
| `ScrimMaxAlpha` | 0.5 | `.sheet-scrim { rgba(0,0,0,.5) }` |
| `NavigationBarCornerRadius` | 28dp | floating capsule `--r-pill` |
| `BlurRadiusDefault` | 24 | `--blur-overlay: 24px` |

## Surface hierarchy (strict)

YDS separates three surface classes, and Vinyl follows the same rule:

1. **Solid surfaces** — opaque tonal containers for main content (`--card-opaque` on modals).
2. **Static translucent glass** — `--glass` fill + hairline outline, **no backdrop blur**.
   Used for tiles, segmented settings rows, and cards.
3. **Backdrop-blur glass** — blur + tonal overlay, **reserved for floating overlays only**:
   the bottom player bar, the floating navigation capsule, context menus, the queue panel and toasts.

## Segmented settings rows

Each preference row is an **independent glass card**, not a row inside one shared container.
Dividers are eliminated entirely; separation comes from `--seg-gap` and geometry.
Corner radii are position-aware:

- first row after the group header → `22px 22px 5px 5px`
- middle rows → `5px`
- last row → `5px 5px 22px 22px`
- a lone row → `22px` all round

Group headers carry a **42px matte squircle icon badge** tinted with the dynamic accent.

## Motion

- **Tactile press:** every interactive surface scales to `0.96` on `:active` with a spring curve.
- **Stacked navigation:** detail routes slide/scale in over 350ms with `--ease-stack`; root tabs crossfade in 250ms.
- **Sheet backdrop recession:** opening the player sheet scales the whole navigation layer to `0.92`,
  rounds it to 28px, dims it, and drops a 50% scrim — the sheet is inset from the top so the recessed
  app stays visible behind it, exactly like Yuma's player sheet depth.
- **Fluid tabs:** the active tab in the floating capsule grows an accent pill behind its icon.
- **Ambient canvas:** three slow-drifting accent-tinted blooms sit behind the whole app, driven by the
  artwork-derived dynamic accent.
- Everything honours the **Animations** toggle and `prefers-reduced-motion` (all motion resolves instantly).

## Accessibility

Touch targets stay ≥44px on phones (48px for primary actions, 68–72px for preference rows),
inputs are 16px to prevent iOS focus zoom, and the layout is verified overflow-free from 320px to ultrawide.
