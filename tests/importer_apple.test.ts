import { describe, expect, it } from 'vitest';
import { parseAppleMusicHtml, parsePlaylistInput } from '../src/lib/importer';

const pageWithBlob = `<!doctype html><html><head>
<script id="serialized-server-data" type="application/json">{"context":{"content":true},"data":[{"attributes":{"trackName":"VOGUE (feat. Tame Impala)","artistName":"Don Toliver","albumName":"Fountain Baby","duration":"PT3M7S"}},{"attributes":{"trackName":"White Keys","artistName":"Dominic Fike","duration":"PT2M41S"}}],"playlistName":"Bohra Buzz"}</script>
</head><body></body></html>`;

const pageWithLdJson = `<!doctype html><html><head>
<script type="application/ld+json">{"@context":"http://schema.org","@type":"MusicPlaylist","name":"Indie Mix","itemListElement":[{"@type":"ListItem","position":1,"item":{"@type":"MusicRecording","name":"Solar Eclipse","byArtist":{"@type":"MusicGroup","name":"Drake"}}},{"@type":"ListItem","position":2,"item":{"@type":"MusicRecording","name":"Minibar"}}]}</script>
</head><body></body></html>`;

describe('Apple Music page import (ported from LastWave)', () => {
  it('parses tier-1 serialized-server-data with artists and ISO durations', () => {
    const parsed = parseAppleMusicHtml(pageWithBlob);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('Bohra Buzz');
    expect(parsed!.seeds).toHaveLength(2);
    expect(parsed!.seeds[0]).toMatchObject({ title: 'VOGUE (feat. Tame Impala)', artist: 'Don Toliver', album: 'Fountain Baby', duration: 187 });
    expect(parsed!.seeds[1].duration).toBe(161);
  });

  it('falls back to tier-2 JSON-LD when the blob is missing (titles only)', () => {
    const parsed = parseAppleMusicHtml(pageWithLdJson);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('Indie Mix');
    expect(parsed!.seeds).toHaveLength(2);
    expect(parsed!.seeds[0]).toMatchObject({ title: 'Solar Eclipse', artist: 'Drake' });
    expect(parsed!.seeds[1].title).toBe('Minibar');
  });

  it('never throws on garbage and returns null when nothing matches', () => {
    expect(parseAppleMusicHtml('')).toBeNull();
    expect(parseAppleMusicHtml('<html><body>403 Forbidden</body></html>')).toBeNull();
    expect(parseAppleMusicHtml('<script type="application/ld+json">{broken</script>')).toBeNull();
  });

  it('ignores navigation links that look like titles in ld+json', () => {
    const parsed = parseAppleMusicHtml(pageWithLdJson.replace('Solar Eclipse', 'https://music.apple.com/browse'));
    expect(parsed!.seeds.some((s) => s.title.startsWith('https://'))).toBe(false);
  });

  it('detects Apple Music playlist and album URLs in the importer input', () => {
    const pl = parsePlaylistInput('https://music.apple.com/in/playlist/bohra-buzz/pl.f4d106fed2bd41149aaacabb233eb5eb?si=xyz');
    expect(pl.format).toBe('apple-url');
    expect(pl.appleUrl).toBe('https://music.apple.com/in/playlist/bohra-buzz/pl.f4d106fed2bd41149aaacabb233eb5eb');
    const al = parsePlaylistInput('https://music.apple.com/us/album/after-hours/1499378608');
    expect(al.format).toBe('apple-url');
    // non-Apple URLs still route elsewhere
    expect(parsePlaylistInput('https://music.apple.com/').format).not.toBe('apple-url');
  });
});
