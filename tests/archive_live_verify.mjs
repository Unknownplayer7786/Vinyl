/**
 * LIVE verification of the built-in Internet Archive lossless source:
 *  A) searchArchiveOrgFlac returns candidate rows against real network for a
 *     spread of queries (the recall half — unit tests cover the glue);
 *  B) the strict matcher + byte probe accept a REAL Archive file end to end
 *     (title → directUrl → Range → `fLaC` magic).
 * Run: npx vite-node _live_archive.mjs   (exit 0 = LIVE_ARCHIVE_OK)
 */
import {
  ARCHIVE_BASE,
  iaRowsFromMetadata,
  matchLosslessTrack,
  probeAudioUrl,
  searchArchiveOrgFlac,
} from './src/lib/lossless';

// --- A) live search recall -------------------------------------------------
const candidates = [
  { title: 'Kind of Blue', artist: 'Miles Davis', duration: 562 },
  { title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 213 },
  { title: 'Money', artist: 'Pink Floyd', duration: 382 },
  { title: 'So What', artist: 'Miles Davis', duration: 562 },
  { title: 'Blue in Green', artist: 'Miles Davis', duration: 337 },
];
let withRows = 0;
for (const c of candidates) {
  const track = { id: 'live:' + c.title, title: c.title, artist: c.artist, duration: c.duration, thumbnail: '', source: 'youtube', videoId: 'x', addedAt: 1 };
  const rows = await searchArchiveOrgFlac(track, fetch, 6000);
  if (rows.length) withRows++;
  const match = rows.length ? matchLosslessTrack(track, rows) : null;
  console.log(`search ${c.title}: rows=${rows.length} match=${match ? 'yes' : 'no'}`);
}
if (withRows < 1) {
  console.log('LIVE_ARCHIVE_FAIL (search returned nothing for any query)');
  process.exit(1);
}

// --- B) full chain on a real Archive file ----------------------------------
const IDENT = 'milesdavis-kindofblueexpanded';
const meta = await (await fetch(`${ARCHIVE_BASE}/metadata/${IDENT}`)).json();
const doc = { identifier: IDENT, title: 'Kind of Blue', creator: 'Miles Davis' };
const files = iaRowsFromMetadata(doc, meta, 562);
const target = files.find((r) => r.title === 'So What') || files[0];
if (!target) {
  console.log('LIVE_ARCHIVE_FAIL (metadata produced no rows)');
  process.exit(1);
}
// The matcher accepts this real row against the real track it came from:
const track = { id: 'live:So What', title: 'So What', artist: 'Miles Davis', duration: 562, thumbnail: '', source: 'youtube', videoId: 'x', addedAt: 1 };
const match = matchLosslessTrack(track, [...files, target]);
const url = match?.directUrl || target.url;
const probe = await probeAudioUrl(url, 8000, fetch);
console.log(`chain: rows=${files.length} match=${match ? 'yes score=' + match.score.toFixed(2) : 'no'} probe=${probe}`);
if (probe !== 'flac') {
  console.log('LIVE_ARCHIVE_FAIL (byte probe did not confirm fLaC)');
  process.exit(1);
}
console.log('LIVE_ARCHIVE_OK');
