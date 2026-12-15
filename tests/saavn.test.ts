import { describe, it, expect } from 'vitest';
import {
  decodeHtml,
  coreTitle,
  extractVariants,
  buildSaavnQuery,
  matchSaavnSong,
  swapDeadSaavnMirror,
} from '../src/lib/saavn';
import type { Track } from '../src/lib/types';

function mkTrack(title: string, artist: string, duration = 200): Track {
  return {
    id: 'yt:test1234567',
    title,
    artist,
    duration,
    source: 'youtube',
    videoId: 'test1234567',
  };
}

function mkSaavnItem(opts: {
  name: string;
  primary?: string[];
  all?: string[];
  label?: string;
  duration?: number;
  qualities?: string[];
}) {
  const qualities = opts.qualities ?? ['48kbps', '96kbps', '160kbps', '320kbps'];
  return {
    id: 'saavn1',
    name: opts.name,
    duration: opts.duration ?? 200,
    label: opts.label ?? 'Universal Music',
    artists: {
      primary: (opts.primary ?? []).map((name) => ({ name })),
      featured: [],
      all: (opts.all ?? opts.primary ?? []).map((name) => ({ name })),
    },
    downloadUrl: qualities.map((q) => ({
      quality: q,
      url: `https://aac.saavncdn.com/123/song_${parseInt(q, 10)}.mp4`,
    })),
  };
}

describe('JioSaavn resolver & strict track matcher', () => {
  it('decodes HTML entities and normalizes soundtrack / featured metadata', () => {
    expect(decodeHtml('Gehra Hua (From &quot;Dhurandhar&quot;)')).toBe('Gehra Hua (From "Dhurandhar")');
    expect(coreTitle('Gehra Hua (From &quot;Dhurandhar&quot;)')).toBe('gehra hua');
    expect(coreTitle('Promiscuous (feat. Timbaland) [Official Video]')).toBe('promiscuous');
    expect(coreTitle('I Want to Know What Love Is (1999 Remaster)')).toBe('i want to know what love is');
  });

  it('matches Bollywood soundtrack songs and picks the 320kbps AAC stream', () => {
    const track = mkTrack('Gehra Hua (From "Dhurandhar")', 'Shashwat Sachdev - Topic', 362);
    const items = [
      mkSaavnItem({
        name: 'Gehra Hua (From &quot;Dhurandhar&quot;)',
        primary: ['Shashwat Sachdev', 'Arijit Singh'],
        duration: 362,
      }),
    ];
    const res = matchSaavnSong(track, items);
    expect(res).not.toBeNull();
    expect(res?.source).toBe('JioSaavn');
    expect(res?.bitrate).toBe(320000);
    expect(res?.url).toBe('https://aac.saavncdn.com/123/song_320.mp4');
  });

  it('handles curly apostrophes while rejecting covers and live versions', () => {
    const track = mkTrack("That's So True", 'Gracie Abrams', 167);
    const items = [
      mkSaavnItem({ name: "That's So True", primary: ['Vikki Leigh'], duration: 163 }),
      mkSaavnItem({ name: 'That’s So True (Live From Radio City Music Hall)', primary: ['Gracie Abrams'], duration: 194 }),
      mkSaavnItem({ name: 'That’s So True', primary: ['Gracie Abrams'], duration: 166 }),
    ];
    const res = matchSaavnSong(track, items);
    expect(res).not.toBeNull();
    expect(res?.bitrate).toBe(320000);
  });

  it('rejects Nightcore, Slowed, Remix, and Club Mix variants when studio version was requested', () => {
    const track = mkTrack('Promiscuous (feat. Timbaland)', 'Nelly Furtado', 243);
    const badOnly = [
      mkSaavnItem({ name: 'Promiscuous (Nightcore)', primary: ['Nelly Furtado'], duration: 240 }),
      mkSaavnItem({ name: 'Promiscuous (Slowed + Reverb)', primary: ['Nelly Furtado'], duration: 250 }),
      mkSaavnItem({ name: 'Promiscuous (Major Lazer Remix)', primary: ['Nelly Furtado'], duration: 242 }),
      mkSaavnItem({ name: 'Promiscuous (PSY Trance Mix)', primary: ['Nelly Furtado'], duration: 242 }),
    ];
    expect(matchSaavnSong(track, badOnly)).toBeNull();
  });

  it('matches an Unplugged or Remix variant only when the requested track asks for it', () => {
    const wantUnplugged = mkTrack('Pavazha Malli (Unplugged)', 'Sai Abhyankkar', 180);
    const items = [
      mkSaavnItem({ name: 'Pavazha Malli (From &quot;Think Indie&quot;)', primary: ['Sai Abhyankkar'], duration: 180 }),
      mkSaavnItem({ name: 'Channa Mereya (Unplugged)', primary: ['Sai Abhyankkar'], duration: 180 }),
      mkSaavnItem({ name: 'Pavazha Malli Unplugged (From &quot;Think Indie&quot;)', primary: ['Sai Abhyankkar'], duration: 182 }),
    ];
    const res = matchSaavnSong(wantUnplugged, items);
    expect(res).not.toBeNull();
    expect(extractVariants(wantUnplugged.title).has('unplugged')).toBe(true);
  });

  it('matches primary artist even when songwriters appear in artists.all', () => {
    const track = mkTrack('Headlines', 'Drake', 237);
    const items = [
      mkSaavnItem({
        name: 'Headlines (Explicit Version)',
        primary: ['Drake'],
        all: ['A. Graham', 'M. Samuels', 'N. Shebib'],
        duration: 236,
      }),
    ];
    expect(matchSaavnSong(track, items)?.bitrate).toBe(320000);
  });

  it('matches Indian label uploaders without false-matching generic words like Music or India', () => {
    const saregamaTrack = mkTrack('Gehra Hua', 'Saregama Music', 362);
    const wrongLabelTrack = mkTrack('Gehra Hua', 'Sony Music India', 362);
    const items = [
      mkSaavnItem({
        name: 'Gehra Hua',
        primary: ['Shashwat Sachdev'],
        label: 'SaReGaMA India Ltd',
        duration: 362,
      }),
      mkSaavnItem({
        name: 'Gehra Hua',
        primary: ['Unknown Cover'],
        label: 'Warner Music India',
        duration: 362,
      }),
    ];
    expect(matchSaavnSong(saregamaTrack, [items[0]])).not.toBeNull();
    expect(matchSaavnSong(wrongLabelTrack, [items[1]])).toBeNull();
  });

  it('rejects candidates whose duration differs wildly from the requested track', () => {
    const track = mkTrack('Blinding Lights', 'The Weeknd', 200);
    const items = [
      mkSaavnItem({ name: 'Blinding Lights', primary: ['The Weeknd'], duration: 85 }),
    ];
    expect(matchSaavnSong(track, items)).toBeNull();
  });

  it('builds a clean search query without bracketed noise', () => {
    const track = mkTrack('Gehra Hua (From "Dhurandhar")', 'Shashwat Sachdev - Topic', 362);
    expect(buildSaavnQuery(track)).toBe('gehra hua shashwat sachdev');
  });
});

describe('dead saavn mirror swap (saved settings migration)', () => {
  it('replaces only the dead default and keeps custom mirrors', () => {
    const out = swapDeadSaavnMirror([
      'https://saavnx.vercel.app',
      'https://saavn.sumit.co',
      'https://my-private-saavn.example',
    ]);
    expect(out).toEqual([
      'https://saavn.vercel.app',
      'https://saavn.sumit.co',
      'https://my-private-saavn.example',
    ]);
  });

  it('is a no-op for lists that never pinned the dead default', () => {
    const list = ['https://saavn.vercel.app', 'https://custom.example'];
    expect(swapDeadSaavnMirror(list)).toBe(list);
  });

  it('dedupes if the verified mirror was already present', () => {
    const out = swapDeadSaavnMirror(['https://saavnx.vercel.app', 'https://saavn.vercel.app']);
    expect(out).toEqual(['https://saavn.vercel.app']);
  });
});
