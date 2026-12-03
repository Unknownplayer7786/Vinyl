# Privacy

Vinyl is a client-side application. It does not run a backend, collect telemetry, or require an account.

## What is stored locally

- **localStorage**: settings, track metadata, playlists, liked songs, listening history, play stats, queue, search history.
- **IndexedDB**: imported local audio files and offline audio cache.

## What leaves your device

- **Catalog search / trending / playlists / channels**: requests go to the public Piped / Invidious instances you configure (defaults are listed in Settings → Network).
- **Playback**: remote tracks may be played through a direct audio stream from those instances or through the official YouTube IFrame player. YouTube may set cookies / collect data according to its own policies when the IFrame player is used.
- **Lyrics**: track title / artist / duration are sent to LRCLIB. Optional translation uses a public translation endpoint.
- **SponsorBlock**: video IDs are sent to the SponsorBlock API when enabled.
- **ListenBrainz**: optional scrobbling sends track metadata and your token only when you enable it.

## Your controls

- Export / import a JSON backup at any time (Settings → Storage).
- Clear offline cache, history, stats, or reset the library.
- Disable any integration.
- Use local files for fully offline playback.

No credentials are bundled. Tokens you enter are stored locally in your browser and are never committed to the repository.
