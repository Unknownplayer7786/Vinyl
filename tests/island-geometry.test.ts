import { describe, it, expect } from 'vitest';
// @ts-ignore - vitest runs under Node; the app tsconfig has no node types.
import { readFileSync } from 'node:fs';

/**
 * Regression for the "giant pill" glitch on notched iPhones.
 *
 * `.floating-pip.notch-island` is anchored with
 *
 *     top: auto; bottom: calc(env(safe-area-inset-bottom) + var(--player-h) + var(--nav-h) + 22px);
 *
 * The Dynamic-Island dock rule then added `top` for notched screens — and left
 * `bottom` in place. With both anchors set and no height, the collapsed capsule
 * stretched from the notch all the way to the player bar: a 347x516 px dark pill
 * covering half the phone, in every frame, exactly as reported from a real
 * iPhone. It only happened in `data-island="notch"`, which is why emulators
 * without a top inset never showed it.
 *
 * Two things are pinned here: every top-anchored dock clears the bottom anchor,
 * and the island can never exceed a capsule's height even if a future rule
 * forgets.
 */

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');

/** Returns the declaration block for a selector, searching every occurrence. */
function blocks(selector: string): string[] {
  const out: string[] = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while ((i = src.indexOf(selector, i)) !== -1) {
    const open = src.indexOf('{', i);
    if (open === -1) break;
    const close = src.indexOf('}', open);
    if (close === -1) break;
    out.push(src.slice(open + 1, close));
    i = close;
  }
  return out;
}

describe('docked island geometry', () => {
  it('the base dock anchors the pill from the bottom only', () => {
    const base = blocks('.floating-pip.notch-island').filter((b) => b.includes('--player-h'));
    expect(base.length).toBeGreaterThan(0);
    expect(base.some((b) => /top:\s*auto/.test(b))).toBe(true);
  });

  it('the notch dock clears the bottom anchor, so it cannot stretch', () => {
    const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // Every rule that positions the island from the top must also neutralise bottom.
    const rules = src.match(/html\[data-island="[a-z]+"\]\s+\.floating-pip\.notch-island[^{]*\{[^}]*\}/gs) || [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      // `top:` that is anything other than `auto` (the negative lookahead must
      // own the whitespace, or `top: auto` reads as a real anchor).
      const hasTop = /(^|[\s{;])top:(?!\s*auto\b)/.test(rule);
      if (!hasTop) continue;
      expect(rule, `rule without bottom:auto → stretched pill: ${rule.slice(0, 80)}`).toMatch(/bottom:\s*auto/);
    }
  });

  it('both notch states (capsule and expanded) reset the bottom anchor', () => {
    const notch = blocks('html[data-island="notch"] .floating-pip.notch-island').join('\n');
    const expandedMatch = css.match(/html\[data-island="notch"\] \.floating-pip\.notch-island\.is-expanded\s*\{[^}]*\}/);
    expect(notch).toMatch(/bottom:\s*auto/);
    expect(expandedMatch?.[0] ?? '').toMatch(/bottom:\s*auto/);
  });

  it('a capsule keeps a capsule height whatever else goes wrong', () => {
    const collapsed = blocks('.floating-pip.notch-island:not(.is-expanded)');
    expect(collapsed.some((b) => /max-height:\s*calc\(var\(--island-h/.test(b))).toBe(true);
    const expanded = blocks('.floating-pip.notch-island.is-expanded');
    expect(expanded.some((b) => /max-height:\s*\d+px/.test(b))).toBe(true);
  });

  it('the flat and bare docks pin one edge each, never both', () => {
    const flat = blocks('html[data-island="flat"] .floating-pip.notch-island').join('\n');
    const bare = blocks('html[data-island="bare"] .floating-pip.notch-island').join('\n');
    expect(flat).toMatch(/top:\s*calc/);
    expect(flat).toMatch(/bottom:\s*auto/);
    expect(bare).toMatch(/bottom:\s*calc/);
    expect(bare).toMatch(/top:\s*auto/);
  });
});
