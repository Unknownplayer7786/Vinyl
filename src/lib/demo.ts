import type { Track } from './types';

function cover(hue: number, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${hue},70%,55%)"/><stop offset="100%" stop-color="hsl(${(hue + 60) % 360},70%,35%)"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="95" fill="rgba(0,0,0,.35)"/><circle cx="150" cy="150" r="70" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="2"/><circle cx="150" cy="150" r="45" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="2"/><circle cx="150" cy="150" r="16" fill="rgba(255,255,255,.8)"/><text x="150" y="270" font-family="sans-serif" font-size="20" fill="rgba(255,255,255,.9)" text-anchor="middle">${label}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

const base = 'https://mdn.github.io/webaudio-examples';
const raw = 'https://raw.githubusercontent.com/mdn/webaudio-examples/main';

export const DEMO_TRACKS: Track[] = [
  { id: 'demo:outfoxing', title: 'Outfoxing', artist: 'MDN Web Audio', album: 'Web Audio Demos', duration: 62, thumbnail: cover(18, 'Outfoxing'), source: 'demo', url: `${base}/audio-basics/outfoxing.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:viper', title: 'Viper', artist: 'MDN Web Audio', album: 'Web Audio Demos', duration: 65, thumbnail: cover(280, 'Viper'), source: 'demo', url: `${base}/audio-analyser/viper.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:lofi', title: 'R&B Lo-fi Melody Loop', artist: 'MDN Web Audio', album: 'Lo-fi Loops', duration: 16, thumbnail: cover(200, 'Lo-fi'), source: 'demo', url: `${raw}/audio-buffer-source-node/loop/rnb-lofi-melody-loop.wav`, mime: 'audio/wav' },
  { id: 'demo:drums', title: 'Drums Stem', artist: 'MDN Multi-track', album: 'Multi-track Demo', duration: 32, thumbnail: cover(40, 'Drums'), source: 'demo', url: `${raw}/multi-track/drums.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:bass', title: 'Bass Guitar Stem', artist: 'MDN Multi-track', album: 'Multi-track Demo', duration: 32, thumbnail: cover(120, 'Bass'), source: 'demo', url: `${raw}/multi-track/bassguitar.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:horns', title: 'Horns Stem', artist: 'MDN Multi-track', album: 'Multi-track Demo', duration: 32, thumbnail: cover(330, 'Horns'), source: 'demo', url: `${raw}/multi-track/horns.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:lead', title: 'Lead Guitar Stem', artist: 'MDN Multi-track', album: 'Multi-track Demo', duration: 32, thumbnail: cover(60, 'Lead'), source: 'demo', url: `${raw}/multi-track/leadguitar.mp3`, mime: 'audio/mpeg' },
  { id: 'demo:clav', title: 'Clav Stem', artist: 'MDN Multi-track', album: 'Multi-track Demo', duration: 32, thumbnail: cover(160, 'Clav'), source: 'demo', url: `${raw}/multi-track/clav.mp3`, mime: 'audio/mpeg' },
];

export function demoPlaylist() {
  return {
    id: 'playlist:demo',
    name: 'Vinyl Demo Library',
    description: 'Royalty-free / CC demo audio so the player works even when YouTube APIs are unavailable.',
    trackIds: DEMO_TRACKS.map((t) => t.id),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    cover: DEMO_TRACKS[0].thumbnail,
  };
}
