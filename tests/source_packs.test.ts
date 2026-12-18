import { describe, expect, it, vi } from 'vitest';
import { normalizePacks, fetchSourcePacks, patchFromPack } from '../src/lib/sourcePacks';

const GOOD = {
  version: 1,
  packs: [
    {
      id: 'p1',
      name: 'Pack One',
      description: 'desc',
      instances: {
        losslessInstances: [' https://a.example ', 'https://b.example'],
        pipedInstances: ['https://p.example'],
        unknownKey: ['nope'],
      },
    },
    { id: 'p2', name: 'Archive only', instances: { losslessInstances: [] } },
  ],
};

describe('normalizePacks', () => {
  it('keeps valid packs, trims URLs, and ignores unknown instance keys', () => {
    const packs = normalizePacks(GOOD);
    expect(packs).toHaveLength(2);
    expect(packs[0].instances.losslessInstances).toEqual(['https://a.example', 'https://b.example']);
    expect(packs[0].instances.pipedInstances).toEqual(['https://p.example']);
    expect((packs[0].instances as any).unknownKey).toBeUndefined();
    expect(packs[1].instances.losslessInstances).toEqual([]);
  });

  it('drops malformed packs instead of partially applying them', () => {
    const packs = normalizePacks({
      packs: [
        { name: 'no id', instances: { pipedInstances: ['x'] } },
        { id: 'no-name', instances: { pipedInstances: ['x'] } },
        { id: 'no-lists', name: 'x' },
        { id: 'bad-types', name: 'x', instances: { pipedInstances: [1, 2] } },
        'not-an-object',
      ],
    });
    expect(packs).toEqual([]);
  });

  it('returns [] for non-registry JSON', () => {
    expect(normalizePacks(null)).toEqual([]);
    expect(normalizePacks({})).toEqual([]);
    expect(normalizePacks({ packs: 'nope' })).toEqual([]);
  });
});

describe('fetchSourcePacks', () => {
  it('fetches the same-origin registry and normalises it', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => GOOD })) as any;
    const packs = await fetchSourcePacks(fetchImpl);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('source_registry.json');
    expect(packs.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('returns [] on HTTP error or network failure', async () => {
    await expect(fetchSourcePacks(vi.fn(async () => ({ ok: false })) as any)).resolves.toEqual([]);
    await expect(fetchSourcePacks(vi.fn(async () => { throw new Error('x'); }) as any)).resolves.toEqual([]);
  });
});

describe('patchFromPack', () => {
  it('produces a settings patch copy (never the pack’s own object)', () => {
    const [pack] = normalizePacks(GOOD);
    const patch = patchFromPack(pack);
    expect(patch.losslessInstances).toEqual(['https://a.example', 'https://b.example']);
    patch.losslessInstances!.push('mutated');
    expect(pack.instances.losslessInstances).toEqual(['https://a.example', 'https://b.example']);
  });
});
