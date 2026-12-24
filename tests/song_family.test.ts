/* ------------------------------------------------------------------------- */
/* Song families — the "eleven Blinding Lights" contract.                     */
/*                                                                            */
/* A real queue screenshot showed one composition filling a mood queue through */
/* eleven different recordings, each by a different "artist": vocal, extended  */
/* remix, Bossa Nova, lullabies, Hans instrumental, Spanglish salsa, acoustic, */
/* karaoke, Nashville mix, "made popular by" instrumental. id-dedupe and the   */
/* per-artist cap both sailed past them because every artist string differed.  */
/* These tests pin the fix at the unit level, then through the three user      */
/* paths: mood tile (playCategory), the Flow continuation tail, and Smart      */
/* Shuffle picks.                                                             */
/* ------------------------------------------------------------------------- */
import { describe, it, expect } from 'vitest';
import type { Track } from '../src/lib/types';
import {
  canonSongTitle,
  songFamilyKey,
  isDerivativeVersion,
  familyCap,
} from '../src/lib/songFamily';
import { moodContinuation } from '../src/lib/continueQueue';
import { smartShufflePicks } from '../src/lib/smartShuffle';
import { libraryTracksForChip } from '../src/lib/categoryQueue';
import { trackCategories } from '../src/lib/categories';
import type { TasteProfile } from '../src/lib/taste';
import { buildTasteProfile } from '../src/lib/taste';

const mk = (id: string, artist: string, title: string, extra: Partial<Track> = {}): Track => ({
  id, artist, title,
  duration: 200000, explicit: false, source: 'youtube',
  ...extra,
});

/** Every recording from the user's screenshot, verbatim. */
const SCREENSHOT: [artist: string, title: string][] = [
  ['The Weeknd', 'Blinding Lights'],
  ['Alex Frew (Official Vocal Cover)', 'Blinding Lights (vocal)'],
  ['Weeknd Tribute', 'Blinding Lights'],
  ['The Weeknd x Arctic Monkeys', 'Blinding Lights'],
  ['DJ Raversday', 'Blinding Lights (Extended Raversday Remix)'],
  ['Kane & Lupo', 'Blinding Lights'],
  ['Bossa Nova Covers', 'Blinding Lights'],
  ['Retro Weeknd', 'Blinding Lights'],
  ['Wonderful Lullabies', 'Blinding Lights'],
  ['The Weeknd (Hans Zimmer)', 'Blinding Lights'],
  ['Mestizaje Band', 'Blinding Lights (Spanglish Salsa Version)'],
  ['Acoustic Covers', 'Blinding Lights (Acoustic)'],
  ['Party Tyme Karaoke', 'Blinding Lights (instrumental)'],
  ['Blinding Lights', 'Country Version (Nashville Mix)'],
  ['Party Tyme Karaoke', 'Blinding Lights (Made Popular By The Weeknd) [Instrumental Version]'],
];

describe('canonSongTitle', () => {
  it('collapses every screenshot recording of Blinding Lights to one key', () => {
    const keys = new Set(SCREENSHOT.map(([a, t]) => songFamilyKey(mk('x', a, t))));
    // "Country Version (Nashville Mix)" carries no song title of its own — it
    // groups under its own (meaningless) key, but it IS flagged derivative so
    // the queue gates still drop it. Everything else shares ONE key.
    expect(keys.has('blinding lights')).toBe(true);
    const blindingKeys = [...keys].filter((k) => k.includes('blinding') || k.includes('country'));
    expect(blindingKeys.length).toBeLessThanOrEqual(2);
    for (const [, title] of SCREENSHOT) {
      if (title.startsWith('Country')) continue;
      expect(canonSongTitle(title)).toBe('blinding lights');
    }
  });

  it('keeps genuinely different songs apart', () => {
    expect(canonSongTitle('Blinded By The Lights')).not.toBe('blinding lights');
    expect(canonSongTitle('505')).toBe('505');
    expect(canonSongTitle('I Wanna Be Yours')).toBe('i wanna be yours');
    expect(canonSongTitle('Blinding Lights')).not.toBe(canonSongTitle('Home'));
  });

  it('strips feat credits', () => {
    expect(canonSongTitle('Song (feat. Some Artist)')).toBe('song');
    expect(canonSongTitle('Song feat. Some Artist')).toBe('song');
  });
});

describe('isDerivativeVersion', () => {
  it('flags every alternate recording from the screenshot', () => {
    const derivatives = SCREENSHOT.filter(([, t]) => t !== 'Blinding Lights');
    for (const [artist, title] of derivatives) {
      expect(isDerivativeVersion(mk('x', artist, title)), `${artist} — ${title}`).toBe(true);
    }
    // The plain primary cut is not a derivative even when a cover artist
    // shares the title (that one is caught by the family key instead).
    expect(isDerivativeVersion(mk('x', 'The Weeknd', 'Blinding Lights'))).toBe(false);
  });

  it('never flags ordinary tracks', () => {
    for (const t of [
      mk('a', 'Arctic Monkeys', '505'),
      mk('b', 'Arctic Monkeys', 'I Wanna Be Yours'),
      mk('c', 'The Weeknd', 'Blinded By The Lights'),
      mk('d', 'Fred again..', 'Delilah (pull me out of this)'),
      mk('e', 'Hans Zimmer', 'Time (Inception)'),
    ]) expect(isDerivativeVersion(t), t.title).toBe(false);
  });

  it('flags cover-factory artists even with clean titles', () => {
    expect(isDerivativeVersion(mk('x', 'Party Tyme Karaoke', 'Some Song'))).toBe(true);
    expect(isDerivativeVersion(mk('x', 'Wonderful Lullabies', 'Some Song'))).toBe(true);
    expect(isDerivativeVersion(mk('x', 'Bossa Nova Covers', 'Some Song'))).toBe(true);
  });
});

describe('familyCap', () => {
  it('keeps one recording per composition, preferring the clean cut', () => {
    const list = [
      mk('1', 'Karaoke Corp', 'Blinding Lights (Karaoke Version)'),
      mk('2', 'The Weeknd', 'Blinding Lights'),
      mk('3', 'Some Cover Band', 'Blinding Lights (Acoustic)'),
      mk('4', 'Arctic Monkeys', '505'),
    ];
    const out = familyCap(list);
    expect(out.map((t) => t.id)).toEqual(['2', '4']); // clean cut won, 505 survived
  });

  it('keeps a family whose only recordings are derivatives', () => {
    const out = familyCap([
      mk('1', 'Karaoke Corp', 'Blinding Lights (Karaoke Version)'),
      mk('2', 'More Karaoke', 'Blinding Lights (Karaoke Version)'),
    ]);
    expect(out.map((t) => t.id)).toEqual(['1']);
  });

  it('applies to the screenshot flood directly', () => {
    const flood = SCREENSHOT.map(([a, t], i) => mk(`s${i}`, a, t));
    const out = familyCap(flood);
    expect(out.length).toBeLessThanOrEqual(2); // blinding lights ×1 + country version ×1
    for (const t of out) {
      if (t.title !== 'Country Version (Nashville Mix)') {
        expect(t.title).toBe('Blinding Lights');
      }
    }
  });
});

/* ---------------------------------- paths --------------------------------- */

const tasteProfile = (historyIds: string[], tracks: Track[]): TasteProfile =>
  buildTasteProfile({
    tracks: Object.fromEntries(tracks.map((t) => [t.id, t])),
    history: historyIds.map((id, i) => ({ trackId: id, at: 1_700_000_000_000 + i * 60_000, seconds: 120, duration: 200, completed: 1, skipped: false })),
    liked: [], stats: {}, searchHistory: [], settings: { tasteHalfLifeDays: 30, discoveryIntensity: 0.5, personalization: true },
  }, 1_700_000_000_000);

describe('Flow continuation tail — family gates', () => {
  it('never follows a seed with its own versions, and caps one per family', () => {
    const seed = mk('seed', 'The Weeknd', 'Blinding Lights');
    const variants = SCREENSHOT.map(([a, t], i) => mk(`v${i}`, a, t));
    const others = ['Starboy', 'The Hills', 'Save Your Tears', 'Out of Time', 'Sacrifice'].map((title, i) =>
      mk(`o${i}`, 'The Weeknd', title));
    const tracks = [seed, ...variants, ...others];
    const out = moodContinuation([seed], {
      tracks, exclude: new Set([seed.id]), limit: 10,
      history: [{ trackId: seed.id, at: 1_700_000_000_000, seconds: 120, duration: 200, completed: 1, skipped: false }],
      settings: { tasteHalfLifeDays: 30, discoveryIntensity: 0.5, personalization: true },
    });
    expect(out.length).toBeGreaterThan(0); // non-vacuous: the same-artist cuts connect
    const families = out.map((t) => songFamilyKey(t));
    expect(new Set(families).size).toBe(families.length); // one per family
    expect(families).not.toContain('blinding lights');    // seed family excluded
    for (const t of out) expect(isDerivativeVersion(t), t.title).toBe(false);
  });

  it('ranks the clean cut and holds the karaoke back', () => {
    const seed = mk('seed', 'The Weeknd', 'Starboy');
    const tracks = [
      seed,
      mk('clean', 'The Weeknd', 'Blinding Lights'),              // same artist → bucket 3
      mk('karaoke', 'Karaoke Corp', 'Blinding Lights (Karaoke Version)'),
      mk('friend', 'The Weeknd', 'The Hills'),
    ];
    const out = moodContinuation([seed], {
      tracks, exclude: new Set([seed.id]), limit: 5,
    });
    const ids = out.map((t) => t.id);
    expect(ids).toContain('clean');       // the primary cut ranks
    expect(ids).not.toContain('karaoke'); // its derivative never does
    expect(new Set(out.map((t) => songFamilyKey(t))).size).toBe(out.length);
  });

  it('never returns the seed itself even in the derivative fallback', () => {
    const seed = mk('seed', 'Arctic Monkeys', '505');
    const out = moodContinuation([seed], {
      tracks: [seed, mk('k2', 'Karaoke Corp', 'Another Song (Karaoke Version)')],
      exclude: new Set([seed.id]), limit: 5,
    });
    expect(out.every((t) => t.id !== 'seed')).toBe(true);
  });
});

describe('mood tile opening (libraryTracksForChip) — family cap', () => {
  it('opens with one recording per composition even when taste loves the variants', () => {
    const tracks = SCREENSHOT.map(([a, t], i) => mk(`s${i}`, a, t));
    const profile = tasteProfile([], tracks);
    // Derive the chip from the taxonomy so every plain-title recording of the
    // composition matches (categoriesOf reads title/artist, not extra fields).
    const chipId = trackCategories(tracks[0])[0];
    expect(chipId, 'screenshot titles must map to a category').toBeTruthy();
    const out = libraryTracksForChip({
      chip: { id: chipId, label: 'Chip', seeds: ['seed query'] } as never,
      pool: tracks, profile,
    });
    const families = out.map((t) => songFamilyKey(t));
    expect(new Set(families).size).toBe(families.length); // one recording per composition
    expect(out.length).toBeGreaterThan(0);                // non-vacuous
    // The flood is gone: at most ONE 'blinding lights' survives, and it is
    // the PRIMARY cut — familyCap prefers the clean recording over derivatives.
    expect(families.filter((f) => f === 'blinding lights').length).toBeLessThanOrEqual(1);
    for (const t of out) {
      if (songFamilyKey(t) === 'blinding lights') {
        expect(t.title).toBe('Blinding Lights');
        expect(isDerivativeVersion(t)).toBe(false);
      }
    }
  });
});

describe('Smart Shuffle picks — family gates', () => {
  it('never picks a cover of a playlist song nor two of one composition', () => {
    const playlist = Array.from({ length: 16 }, (_, i) =>
      mk(`p${i}`, `Playsit Artist ${i}`, `Playlist Song ${i}`));
    playlist.push(mk('p16', 'The Weeknd', 'Blinding Lights'));
    const pool = [
      mk('c1', 'Cover Act', 'Blinding Lights (Acoustic)'),   // family of a playlist song
      mk('c2', 'Karaoke Band', 'Blinding Lights (Karaoke)'), // same family again
      mk('n1', 'Fresh Artist', 'Blinding Lights'),           // clean cut, same family
      ...Array.from({ length: 6 }, (_, i) => mk(`f${i}`, `Fresh ${i}`, `Fresh Song ${i}`)),
    ];
    const out = smartShufflePicks(playlist, pool, { taste: () => 1 });
    const fams = out.map((t) => songFamilyKey(t));
    expect(fams).not.toContain('blinding lights'); // playlist already owns it
    expect(new Set(fams).size).toBe(fams.length);
  });
});
