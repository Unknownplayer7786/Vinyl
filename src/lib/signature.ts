/**
 * Cloud change signature (audit N-01).
 *
 * The previous signature hashed a hand-picked subset of the library: counts,
 * a track content digest, playlist id/length tuples. That caught the common
 * same-count edit but not a playlist reorder, a search-history change, a drop
 * being marked seen, or any field added to BackupData tomorrow — the push
 * simply never fired and the other device never learned.
 *
 * The fix is structural: hash a **canonical serialization of the entire
 * redacted cloud payload**. Every field that exists today is covered by
 * construction, and a field added tomorrow is covered the moment it joins the
 * payload — no signature maintenance, no per-field checklist to forget.
 *
 * Canonical = keys sorted at every level, so insertion order cannot make two
 * identical states hash differently. `exportedAt` is a wall-clock stamp of the
 * export call itself; it is zeroed before hashing or every call would differ.
 *
 * Secrets are already redacted by buildBackup() before this sees them — a
 * credential change must NOT trigger a library push (the payload would be
 * identical after redaction anyway).
 */

import type { BackupData } from './types';

/** Deterministic JSON: object keys sorted recursively, arrays in order. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

/** 32-bit FNV-1a — a fingerprint only needs to change when content changes. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Signature of a redacted cloud payload. Two payloads sign equal iff their
 * canonical serializations are equal (modulo `exportedAt`).
 */
export function cloudSignature(payload: BackupData): string {
  const canonical = stableStringify({ ...payload, exportedAt: 0 });
  // Length folded in: a hash collision must not mask a size change, and the
  // length is free to read off the string we already built.
  return `${canonical.length}:${fnv1a(canonical)}`;
}
