/**
 * Remote AutoEQ catalogue — ported from LastWave's AutoEqCatalog (Kotlin).
 *
 * Downloads the public jaakkopasanen/AutoEq index (MIT) and per-headphone
 * measurement CSVs on demand. raw.githubusercontent.com serves
 * `Access-Control-Allow-Origin: *`, so this works straight from the browser.
 * The result is folded into Vinyl's fixed 5-band graph: the correction
 * (target − raw) is averaged in an octave window around each band centre.
 */

import { EQ_FREQS } from './defaults';

export interface AutoEqEntry {
  name: string;
  source: string;
  rig?: string;
  /** Percent-encoded path below results/, exactly as written in INDEX.md. */
  encodedPath: string;
  /** Last path segment, decoded — the CSV file-name stem. */
  folderName: string;
}

const BASE_URL = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results';
const INDEX_TTL_MS = 7 * 24 * 60 * 60_000; // LastWave refreshes stale indexes too
const INDEX_CACHE_KEY = 'vinyl:autoeqIndex';

const LINE = /^- \[(.+)]\(\.\/(.+)\) by (.+?)(?: on (.+))?\s*$/;

function decodeSegment(seg: string): string {
  try { return decodeURIComponent(seg.replace(/\+/g, '%20')); } catch { return seg; }
}

export function parseAutoEqIndex(markdown: string): AutoEqEntry[] {
  const out: AutoEqEntry[] = [];
  for (const raw of markdown.split('\n')) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const encodedPath = m[2].trim();
    const folderName = decodeSegment(encodedPath.substring(encodedPath.lastIndexOf('/') + 1));
    out.push({
      name: m[1].trim(),
      source: m[3].trim(),
      rig: (m[4] || '').trim() || undefined,
      encodedPath,
      folderName,
    });
  }
  return out;
}

/** Every query word must appear in name, source or rig (case-insensitive). */
export function searchAutoEq(entries: AutoEqEntry[], query: string, limit = 30): AutoEqEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return entries
    .filter((e) => {
      const hay = `${e.name} ${e.source} ${e.rig || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => {
      const pa = a.name.toLowerCase().startsWith(words[0]) ? 0 : 1;
      const pb = b.name.toLowerCase().startsWith(words[0]) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    })
    .slice(0, limit);
}

/** Cached index (localStorage,7 days) → network refresh → throw if both fail. */
export async function fetchAutoEqIndex(force = false): Promise<AutoEqEntry[]> {
  let cached: { at: number; md: string } | null = null;
  try {
    const raw = localStorage.getItem(INDEX_CACHE_KEY);
    if (raw) cached = JSON.parse(raw);
  } catch { /* corrupt cache */ }

  if (!force && cached && Date.now() - cached.at < INDEX_TTL_MS) {
    const entries = parseAutoEqIndex(cached.md);
    if (entries.length > 100) return entries;
  }

  const res = await fetch(`${BASE_URL}/INDEX.md`, { cache: force ? 'no-store' : 'default' });
  if (!res.ok) throw new Error(`AutoEQ index HTTP ${res.status}`);
  const md = await res.text();
  const entries = parseAutoEqIndex(md);
  if (entries.length <= 100) throw new Error('AutoEQ index looked wrong');
  try { localStorage.setItem(INDEX_CACHE_KEY, JSON.stringify({ at: Date.now(), md })); } catch { /* quota */ }
  return entries;
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%20/g, ' ');
}

/** Mean correction (target − raw) in an octave window around `freq`. */
function correctionAt(freqs: number[], raws: number[], targets: number[], freq: number): number | null {
  const lo = freq / 1.5;
  const hi = freq * 1.5;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] < lo || freqs[i] > hi) continue;
    if (!isFinite(targets[i]) || !isFinite(raws[i])) continue;
    sum += targets[i] - raws[i];
    n++;
  }
  if (!n) return null;
  return sum / n;
}

export interface AutoEqCustomProfile {
  name: string;
  bands: number[];
  at: number;
}

/** Downloads one headphone's measurement CSV and folds it into 5 EQ bands. */
export async function fetchAutoEqProfile(entry: AutoEqEntry): Promise<AutoEqCustomProfile> {
  const url = `${BASE_URL}/${entry.encodedPath}/${encodeSegment(`${entry.folderName}.csv`)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`AutoEQ profile HTTP ${res.status}`);
  const csv = await res.text();
  const lines = csv.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) throw new Error('AutoEQ CSV too short');
  const header = lines[0].split(',').map((c) => c.trim().toLowerCase());
  const iF = header.indexOf('frequency');
  const iRaw = header.indexOf('raw');
  const iTarget = header.indexOf('target');
  if (iF < 0 || iRaw < 0 || iTarget < 0) throw new Error('AutoEQ CSV missing columns');

  const freqs: number[] = [];
  const raws: number[] = [];
  const targets: number[] = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(',');
    const f = Number(cols[iF]);
    const r = Number(cols[iRaw]);
    const t = Number(cols[iTarget]);
    if (!isFinite(f) || !isFinite(r)) continue;
    freqs.push(f);
    raws.push(r);
    targets.push(isFinite(t) ? t : NaN);
  }
  if (freqs.length < 3) throw new Error('AutoEQ CSV has no rows');

  const bands = EQ_FREQS.map((f) => {
    const c = correctionAt(freqs, raws, targets, f);
    if (c === null) return 0;
    return Math.max(-12, Math.min(12, Math.round(c * 2) / 2));
  });
  return { name: entry.name, bands, at: Date.now() };
}
