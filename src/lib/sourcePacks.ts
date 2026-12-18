/**
 * Source packs (inspired by Mornye/SpotiFLAC's extension registry — the
 * data-only half of it): a same-origin JSON registry of instance-list presets
 * that fill Settings → Network in one tap. No scripts, no remote code — just
 * validated URL lists, so there is nothing to sandbox.
 */
import type { Settings } from './types';

const LIST_KEYS = ['losslessInstances', 'saavnInstances', 'pipedInstances', 'invidiousInstances'] as const;
type ListKey = (typeof LIST_KEYS)[number];

export interface SourcePack {
  id: string;
  name: string;
  description: string;
  instances: Partial<Pick<Settings, ListKey>>;
}

/** Strict shape check — anything malformed is dropped, never partially applied. */
export function normalizePacks(json: unknown): SourcePack[] {
  const root = json as { packs?: unknown };
  if (!root || !Array.isArray(root.packs)) return [];
  const out: SourcePack[] = [];
  for (const raw of root.packs as any[]) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.name !== 'string' || !raw.name.trim()) continue;
    const instances: Partial<Pick<Settings, ListKey>> = {};
    if (raw.instances && typeof raw.instances === 'object') {
      for (const key of LIST_KEYS) {
        const value = raw.instances[key];
        if (Array.isArray(value) && value.every((x) => typeof x === 'string')) {
          instances[key] = (value as string[]).map((x) => x.trim()).filter(Boolean);
        }
      }
    }
    if (Object.keys(instances).length === 0) continue;
    out.push({
      id: raw.id.trim(),
      name: raw.name.trim(),
      description: typeof raw.description === 'string' ? raw.description : '',
      instances,
    });
  }
  return out;
}

/** Fetch the same-origin registry. Never throws — [] on any failure. */
export async function fetchSourcePacks(fetchImpl: typeof fetch = fetch): Promise<SourcePack[]> {
  try {
    const res = await fetchImpl('./source_registry.json', {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    });
    if (!res.ok) return [];
    return normalizePacks(await res.json());
  } catch {
    return [];
  }
}

/** The settings patch an apply produces (pure — arrays copied, never aliased). */
export function patchFromPack(pack: SourcePack): Partial<Settings> {
  const patch: Partial<Settings> = {};
  for (const key of Object.keys(pack.instances) as (keyof SourcePack['instances'])[]) {
    const value = pack.instances[key];
    if (value !== undefined) (patch as Record<string, unknown>)[key] = Array.isArray(value) ? [...value] : value;
  }
  return patch;
}
