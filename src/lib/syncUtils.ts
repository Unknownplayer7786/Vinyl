/** Pure helpers for the release-radar / auto-sync diffing logic (unit-testable, no DOM). */

/** Ids present in `fetched` that we have never seen for this source. */
export function diffNewTracks(fetchedIds: string[], seenIds: string[], baselineIds: string[] = []): string[] {
  const known = new Set<string>([...seenIds, ...baselineIds]);
  const out: string[] = [];
  const dedupe = new Set<string>();
  for (const id of fetchedIds) {
    if (!id || known.has(id) || dedupe.has(id)) continue;
    dedupe.add(id);
    out.push(id);
  }
  return out;
}

/** Union of previously-seen ids and freshly fetched ids, capped (most-recent first). */
export function unionSeen(prev: string[], fetched: string[], cap = 400): string[] {
  const set = new Set<string>();
  const out: string[] = [];
  for (const id of [...fetched, ...prev]) {
    if (!id || set.has(id)) continue;
    set.add(id);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

/** First run for a source should seed a baseline instead of flooding the drops feed. */
export function isBaselineRun(seenIds: string[], baselineIds: string[]): boolean {
  return seenIds.length === 0 && baselineIds.length === 0;
}

export function sourceKey(kind: 'artist' | 'playlist' | 'album', id: string): string {
  return `${kind}:${id}`;
}

/** Run async tasks with a concurrency limit, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
