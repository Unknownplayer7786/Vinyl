import { describe, expect, it, vi } from 'vitest';
import { fetchStations, stationToTrack, toggleRadioFav, radioFavs, RADIO_TAGS } from '../src/lib/radio';

const ROW = {
  stationuuid: 'u-1',
  name: 'Jazz FM',
  url: 'http://insecure.example/jazz',
  url_resolved: 'https://secure.example/jazz',
  codec: 'AAC',
  bitrate: 128,
  country: 'Germany',
  tags: 'jazz,saxophone,cool',
  favicon: 'https://img.example/jazz.png',
};

describe('fetchStations', () => {
  it('queries the Radio Browser search endpoint with click-count ordering', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => [ROW] })) as any;
    const list = await fetchStations({ tag: 'jazz' }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = String(fetchImpl.mock.calls[0][0]);
    expect(url).toContain('de1.api.radio-browser.info/json/stations/search');
    expect(url).toContain('tag=jazz');
    expect(url).toContain('order=clickcount');
    expect(url).toContain('hidebroken=true');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'u-1', name: 'Jazz FM', url: 'https://secure.example/jazz', bitrate: 128, country: 'Germany' });
    expect(list[0].tags).toEqual(['jazz', 'saxophone', 'cool']);
  });

  it('drops non-HTTPS streams and nameless rows (mixed-content safety)', async () => {
    const rows = [
      { ...ROW, stationuuid: 'http-only', url_resolved: 'http://plain.example/x', url: 'http://plain.example/x' },
      { ...ROW, stationuuid: 'no-name', name: '   ' },
      { ...ROW, stationuuid: 'ok' },
    ];
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => rows })) as any;
    const list = await fetchStations({}, fetchImpl);
    expect(list.map((s) => s.id)).toEqual(['ok']);
  });

  it('never throws — network failure yields []', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); }) as any;
    await expect(fetchStations({}, fetchImpl)).resolves.toEqual([]);
  });

  it('exposes a stable tag list for the chips', () => {
    expect(RADIO_TAGS).toContain('lofi');
    expect(RADIO_TAGS.length).toBeGreaterThanOrEqual(8);
  });
});

describe('stationToTrack', () => {
  it('builds a direct-audio track with an honest live codec label', () => {
    const t = stationToTrack({ id: 'u-1', name: 'Jazz FM', url: 'https://secure.example/jazz', codec: 'AAC', bitrate: 128, country: 'Germany', tags: ['jazz', 'cool'], favicon: 'https://img.example/x.png' });
    expect(t.id).toBe('radio:u-1');
    expect(t.source).toBe('radio');
    expect(t.url).toBe('https://secure.example/jazz');
    expect(t.mime).toBe('audio/aac');
    expect(t.sourceLabel).toBe('Live · AAC 128kbps');
    expect(t.duration).toBe(0);
    expect(t.artist).toBe('jazz · cool');
  });

  it('maps ogg/flac/mp3 codecs to playable mimes', () => {
    const base = { id: 'x', name: 'N', url: 'https://s/x', bitrate: 0, country: '', tags: [], favicon: '' };
    expect(stationToTrack({ ...base, codec: 'OGG' }).mime).toBe('audio/ogg');
    expect(stationToTrack({ ...base, codec: 'FLAC' }).mime).toBe('audio/flac');
    expect(stationToTrack({ ...base, codec: 'MP3' }).mime).toBe('audio/mpeg');
    expect(stationToTrack({ ...base, codec: '' }).mime).toBe('audio/mpeg');
  });
});

describe('favourites', () => {
  it('toggles and persists station ids', () => {
    // vitest runs in node — give storage.ts a minimal localStorage.
    const mem = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => { mem.set(k, String(v)); },
      removeItem: (k: string) => { mem.delete(k); },
      clear: () => { mem.clear(); },
    };
    localStorage.removeItem('vinyl:radioFavs');
    expect(radioFavs()).toEqual([]);
    expect(toggleRadioFav('a')).toEqual(['a']);
    expect(toggleRadioFav('b')).toEqual(['a', 'b']);
    expect(toggleRadioFav('a')).toEqual(['b']);
    expect(radioFavs()).toEqual(['b']);
    localStorage.removeItem('vinyl:radioFavs');
  });
});
