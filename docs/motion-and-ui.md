# Motion & UI system — GSAP + shadcn/ui learnings, Blood parity

Vinyl's design system went through three passes: Blood (token/contract
auditor ports), Unslop (warm graphite/paper, flat cards, one ease), and this
one — studying **shadcn/ui** (`github.com/shadcn-ui/ui`) and **GSAP**
(`github.com/greensock/GSAP`, v3.15) and adopting what fits a Vite + React +
semantic-CSS app. Clones used for study live outside the repo
(`~/shadcn-ui`, `~/gsap-src`); nothing is vendored.

## GSAP: sequenced entrances only (`src/lib/motion.ts`)

CSS keeps everything ambient: hover/press transitions, page fade/slide,
modal sheet-up, and the spinning platter (a pure compositor transform —
a hard contract in `tests/polish.test.ts`). GSAP owns the one thing CSS
cannot orchestrate: **staggered group entrances** (home mood tiles) and
**one-shot object reveals** (the opt-in hero sleeve).

- Durations are read from the `--dur` CSS token at runtime, so JS and CSS
  can never drift. Ease `power3.out` is the GSAP twin of the single
  `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)` curve.
- Guards mirror the stylesheet's own contracts: the app's Animations
  setting (`data-animations="false"`) and `prefers-reduced-motion` both
  skip animation entirely; completed tweens clear inline props.
- Deliberately not used: ScrollTrigger (no scroll-driven story surface),
  Draggable (native drag + touch paths already shipped and tested),
  timelines for chrome (CSS transitions remain the single source).

## shadcn/ui: patterns adopted, stack not imported

Adopted (the transferable ideas):

- **`cn()`** (`src/lib/cn.ts`) — clsx semantics. shadcn pairs it with
  tailwind-merge; Vinyl classes are semantic (`.btn.secondary`), never
  conflicting utilities, so merge resolution is unnecessary.
- **Button primitive** (`src/components/ui/button.tsx`) — shadcn's exact
  API shape: cva variant × size matrix, `data-slot`/`data-variant`/
  `data-size` hooks, className passed through `cn()`. Variants map onto
  the existing token classes (`default→.btn`, `secondary/outline→
  .btn.secondary`, `ghost→.btn.ghost`, `destructive→.btn.danger`,
  `sm→.btn.small`) so the rendered DOM and every existing test/query
  keep working byte-for-byte.
- **Focus ring** — one global `:focus-visible` ring (2px accent at 65%)
  for buttons/links/`[role=button]`/selects, the shadcn
  `focus-visible:ring-ring/50` treatment expressed in tokens. Inputs keep
  their higher-specificity shadow ring.
- **Dialog discipline already present** — `useFocusTrap`/`useEscape`
  give Vinyl modals the same contract Radix/shadcn dialogs guarantee
  (trap, escape, labelled dialog) without a Radix dependency.

Deliberately not adopted:

- **Tailwind + the registry copy-in model.** Vinyl's stylesheet is the
  design system (3,800 lines of token-driven semantic CSS, Blood-audited).
  Rewriting it as utilities would be a regression, not an upgrade.
- **Radix `Slot`/`asChild`** — no anchor-as-button cases exist; keeping
  plain `<button>` output protects the settings-switch DOM contract
  (`label.switch` + hidden checkbox) that storage and tests rely on.
- **Radix Select/Switch primitives** — the native controls are already
  accessible, themed, and covered end-to-end (torture, matrix, sweeps).

## Blood parity

`tools/ui-blood` now also locks: the single `--ease-out` token + `--dur`
presence, zero `--spring` alias residue, and the global `:focus-visible`
ring — the CSS side of the motion contract. The JS side reads `--dur` at
runtime (`motionDuration()`), so the auditor's CSS checks cover GSAP too.
