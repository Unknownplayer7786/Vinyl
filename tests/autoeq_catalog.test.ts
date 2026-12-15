import { describe, expect, it } from 'vitest';
import { parseAutoEqIndex, searchAutoEq } from '../src/lib/autoeqCatalog';

const SAMPLE = `# Index
- [1Custom SA02](./crinacle/711%20in-ear/1Custom%20SA02) by crinacle on 711
- [Beyerdynamic DT 770 Pro](./oratory1990/over-ear/Beyerdynamic%20DT%20770%20Pro) by oratory1990
- [1MORE ComfoBuds Mini](./DHRME/in-ear/1MORE%20ComfoBuds%20Mini) by DHRME
not a list item
`;

describe('AutoEQ remote catalog (ported from LastWave)', () => {
  it('parses the INDEX.md bullet format with decoded folder names', () => {
    const entries = parseAutoEqIndex(SAMPLE);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      name: '1Custom SA02',
      source: 'crinacle',
      rig: '711',
      encodedPath: 'crinacle/711%20in-ear/1Custom%20SA02',
      folderName: '1Custom SA02',
    });
    expect(entries[1].rig).toBeUndefined();
    expect(entries[1].folderName).toBe('Beyerdynamic DT 770 Pro');
  });

  it('requires every query word and prefers name-prefix matches', () => {
    const entries = parseAutoEqIndex(SAMPLE);
    expect(searchAutoEq(entries, 'beyerdynamic').map((e) => e.name)).toEqual(['Beyerdynamic DT 770 Pro']);
    expect(searchAutoEq(entries, 'crinacle 1custom')).toHaveLength(1); // every word must hit the same entry
    expect(searchAutoEq(entries, 'crinacle nonexistent')).toHaveLength(0);
    expect(searchAutoEq(entries, '')).toHaveLength(0);
    const multi = parseAutoEqIndex(SAMPLE + '- [1MORE Piston](./crinacle/in-ear/1MORE%20Piston) by crinacle\n');
    const res = searchAutoEq(multi, '1more');
    expect(res[0].name.startsWith('1MORE')).toBe(true); // prefix first
    expect(res).toHaveLength(2); // ComfoBuds Mini + Piston (1Custom does not match)
  });
});
