# Vinyl design language

Vinyl's interface descends from the **Yuma Design System** (YDS 2.2) used by
YumaPlayer, adapted for the web where a browser compositor — not Android's
RenderNode — pays for every effect. The character is the same: segmented glass
geometry, round premium tiles, matte accent badges, and spring-eased motion.
Where a strict YDS rule fights the browser or the user's experience, the web
adaptation wins and the deviation is recorded below.

## Three surface classes

| Class | Material | Used for |
| --- | --- | --- |
| **Solid** | Opaque tonal container (`--card-opaque`) | Modals, context menus |
| **Glass** | Layered translucent gradient over a tonal tint, hairline border, specular top edge, two-layer shadow | Tiles, rails, segmented rows, hero |
| **Haze** | Glass + backdrop blur (30px, saturate 1.6) | Player bar, nav capsule, queue, toasts, scrims |

Glass is a *material*, not just an alpha value:

```css
background: var(--glass-fill), var(--glass-tint);   /* gradient over tonal tint */
border: 1px solid var(--glass-hairline);
box-shadow: var(--glass-specular), var(--glass-shadow);
/* specular = inset 0 1px 0 rgba(255,255,255,.18), inset 0 -1px 0 rgba(0,0,0,.22) */
```

The tint sits at 58% alpha in dark mode (70% white in light, 66% near-black in
pure black) so panels read as substantial objects rather than a wash. Hover
raises the gradient, lights the border with the dynamic accent, and lifts the
tile 6px with a deeper shadow.

**Deviation from YDS:** YDS forbids backdrop blur outside floating overlays.
On the web the ambient canvas gives content something to refract, so tiles get
a light 10px blur on desktop. It is dropped on phones (≤900px) to hold 60fps.

## Geometry

| Token | Value | Use |
| --- | --- | --- |
| `--r-inner` | 6px | joints between segmented rows |
| `--r-small` | 12px | inputs, thumbnails, small buttons |
| `--r-medium` | 16px | buttons, artwork, track rows |
| `--r-outer` | 22px | tiles, group edges, floating player card |
| `--r-sheet-list` | 24px | player tab panel |
| `--r-sheet` | 30px | sheets, modals, hero |
| `--r-pill` | 999px | chips, badges, FABs, nav capsule |
| `--seg-gap` | 2px | gap between segmented rows |

Segmented settings rows are independent glass cards with position-aware
corners (22 outer → 6 inner joints) and **no divider lines**. Group headers
carry a 42px matte squircle badge tinted by the accent.

## Motion

- **Press:** every interactive surface scales to `0.96` on `:active` with
  `cubic-bezier(.34,1.46,.64,1)` — a spring with a little overshoot on release.
- **Entrance:** tiles stagger in (`tile-in`, 45ms apart) on transform/opacity only.
- **Routes:** detail pages slide+scale over 380ms `cubic-bezier(.2,0,0,1)`;
  root tabs crossfade in 280ms.
- **Sheet:** one registered custom property drives everything —

  ```css
  @property --sheet-p { syntax: '<number>'; inherits: true; initial-value: 0; }
  html { transition: --sheet-p .5s cubic-bezier(.16,.84,.24,1); }
  ```

  `--sheet-p` positions the sheet, scales the app behind it to `1 − .08p`,
  rounds that app to `30px × p`, and fades the scrim to `.5p`. Because it is a
  registered property it interpolates natively; because it is a single value a
  drag can write it directly (with the transition disabled) and the sheet,
  scrim and recession all track the finger together. Release past 28% — or
  flick faster than 0.5px/ms — dismisses.
- **Fluid tabs:** the active tab grows an accent pill behind its icon.
- **Ambient canvas:** three accent-tinted blooms drift on transform only.

Everything resolves instantly under the **Animations** toggle or
`prefers-reduced-motion`.

## Performance rules (learned the hard way)

These are not optional — each one fixed a measured failure:

1. **No permanent `filter` on the layer containing the app.** It forced a
   full-app render pass every frame. Dimming is the scrim's job.
2. **No backdrop blur inside a scaled ancestor.** Chromium re-samples the
   backdrop through the transform for every glass layer at once; with the
   sheet open this crashed the renderer. Blur is disabled inside
   `.nav-layer.sheet-open` — invisible anyway behind a dimmed, scaled app.
3. **No full-screen `mix-blend-mode` grain.** Grain is limited to the hero.
4. **Never read `getComputedStyle` inside a rAF loop.** The visualizer resolves
   the accent once per run; reading it per frame forced 60 style recalcs a
   second and crashed the renderer during capture.
5. **No idle animation loops.** The visualizer draws one static frame when
   paused or when the engine has no analyser.
6. `will-change` is applied only while the sheet is open.

## Artwork

YouTube's `hqdefault.jpg` is a 4:3 frame with black letterbox bars, which looks
broken in a square tile. `Artwork.tsx` prefers `mqdefault` (tiles) or
`maxresdefault` (large), falls back to `hqdefault` with a 4/3 CSS crop, then to
the Vinyl mark. Sources are always `i.ytimg.com`, never an instance proxy, so
artwork survives a Piped outage.
