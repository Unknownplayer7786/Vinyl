// Contrast gate: every theme's text/UI token pairs must keep WCAG contrast
// (text 4.5:1, UI/large 3:1) against the background they render on.
// Mirrors the standalone Blood auditor (~/tools/contrast, manual run);
// this test is the permanent regression gate inside `npm test`.
import { describe, it, expect } from 'vitest';
// @ts-ignore - vitest runs under Node; the app tsconfig has no node types.
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');

interface Span { ctx: string; body: string }

function classify(header: string, inMore: boolean): string {
  if (header.includes('pure-black')) return 'pure';
  if (header.includes(':root:not')) return 'darknot';
  if (header.includes('[data-theme="light"]')) return inMore ? 'morelight' : 'light';
  if (header.includes(':root')) return inMore ? 'moredark' : 'dark';
  return '';
}

function parseSpans(source: string): Span[] {
  const spans: Span[] = [];
  let inMore = false;
  for (const chunk of source.split('}')) {
    if (chunk.trim().startsWith('}')) inMore = false;
    if (chunk.includes('prefers-contrast: more')) inMore = true;
    const parts = chunk.split('{');
    if (parts.length < 2) continue;
    const header = parts[parts.length - 2].trim();
    const ctx = classify(header, inMore);
    if (ctx) spans.push({ ctx, body: parts[parts.length - 1] });
  }
  return spans;
}

const spans = parseSpans(css);

function decl(body: string, name: string): string {
  for (const d of body.split(';')) {
    const idx = d.indexOf(':');
    if (idx > 0 && d.slice(0, idx).trim() === name) return d.slice(idx + 1).trim();
  }
  return '';
}

function tok(ctxs: string[], name: string): string {
  let out = '';
  for (const s of spans) {
    if (!ctxs.includes(s.ctx)) continue;
    const v = decl(s.body, name);
    if (v) out = v; // document order: last wins (cascade)
  }
  return out;
}

function expandHex(hex: string): string {
  if (!/^#[0-9a-fA-F]{3}$/.test(hex)) return hex;
  return '#' + hex.slice(1).split('').map((c) => c + c).join('');
}

function channels(hex: string): [number, number, number] {
  const h = expandHex(hex).slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function blendOver(fg: string, bg: string): string {
  const bgHex = expandHex(bg);
  if (fg.startsWith('#')) return expandHex(fg);
  const m = fg.match(/rgba?\(([^)]+)\)/);
  if (!m) return fg;
  const nums = m[1].split(',').map((s) => parseFloat(s));
  const a = nums.length > 3 ? nums[3] : 1;
  const [br, bgc, bb] = channels(bgHex);
  const mix = (f: number, b: number) => Math.round(a * f + (1 - a) * b);
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(mix(nums[0], br))}${toHex(mix(nums[1], bgc))}${toHex(mix(nums[2], bb))}`;
}

function luminance(hex: string): number {
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = channels(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: string, b: string): number {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const THEMES: Array<{ name: string; ctxs: string[]; onAccent: string }> = [
  { name: 'dark', ctxs: ['dark', 'darknot'], onAccent: '#000000' },
  { name: 'light', ctxs: ['dark', 'light'], onAccent: '#ffffff' },
  { name: 'pure', ctxs: ['dark', 'darknot', 'pure'], onAccent: '#000000' },
  { name: 'moredark', ctxs: ['dark', 'darknot', 'moredark'], onAccent: '#000000' },
  { name: 'morelight', ctxs: ['dark', 'light', 'morelight'], onAccent: '#ffffff' },
];

describe('WCAG luminance implementation sanity (independent references)', () => {
  it('black on white is 21:1; #767676 on white is 4.54:1', () => {
    expect(Math.abs(ratio('#000000', '#ffffff') - 21)).toBeLessThan(0.01);
    expect(Math.abs(ratio('#767676', '#ffffff') - 4.54)).toBeLessThan(0.02);
  });
});

describe('token contrast gate (all themes)', () => {
  it('every text/UI pair meets its threshold', () => {
    const failures: string[] = [];
    const check = (theme: string, pair: string, fg0: string, bg0: string, gate: number) => {
      if (!fg0 || !bg0) return; // token absent in this theme (e.g. --panel in light)
      const bg = blendOver(bg0, '#000000');
      const fg = blendOver(fg0, bg);
      const r = ratio(fg, bg);
      if (r < gate) failures.push(`${theme} ${pair}: ${fg} on ${bg} = ${r.toFixed(2)} < ${gate}`);
    };
    for (const t of THEMES) {
      const g = (n: string) => tok(t.ctxs, n);
      const bg = g('--bg');
      const surface = g('--surface');
      const panel = g('--panel');
      const accent = g('--accent');
      check(t.name, 'text/bg', g('--text'), bg, 4.5);
      check(t.name, 'muted/bg', g('--muted'), bg, 4.5);
      check(t.name, 'faint/bg', g('--faint'), bg, 4.5);
      check(t.name, 'text/surface', g('--text'), surface, 4.5);
      check(t.name, 'muted/surface', g('--muted'), surface, 4.5);
      check(t.name, 'faint/surface', g('--faint'), surface, 4.5);
      check(t.name, 'muted/surface2', g('--muted'), g('--surface2'), 4.5);
      check(t.name, 'faint/surface2', g('--faint'), g('--surface2'), 4.5);
      check(t.name, 'faint/surface3', g('--faint'), g('--surface3'), 4.5);
      check(t.name, 'muted/bg2', g('--muted'), g('--bg2'), 4.5);
      check(t.name, 'faint/bg2', g('--faint'), g('--bg2'), 4.5);
      check(t.name, 'accent/bg', accent, bg, 3.0);
      check(t.name, 'danger/bg', g('--danger'), bg, 3.0);
      check(t.name, 'warning/bg', g('--warning'), bg, 3.0);
      check(t.name, 'announcement/bg', g('--announcement'), bg, 3.0);
      check(t.name, 'border/bg', g('--border'), bg, 3.0);
      check(t.name, 'border/panel', g('--border'), panel, 3.0);
      check(t.name, 'text/accent', t.onAccent, accent, 4.5);
    }
    expect(failures).toEqual([]);
  });
});
