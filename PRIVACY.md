# Privacy

Vinyl is a client-side application. It does not run a backend, collect telemetry, or require an account.

## What is stored locally

- **localStorage**: settings, track metadata, playlists, liked songs, listening history, play stats, queue, search history, followed artists, release-radar drops, sync state, and your daily For You mixes.
- **IndexedDB**: imported local audio files and offline audio cache.

Your **taste profile is computed on-device** from this local data. By default nothing is uploaded and no account is required.

## Optional cloud sync (your own GitHub repo)

If you connect a cloud account, Vinyl stores your library snapshot in a **private GitHub repository you own** (`vinyl-cloud`). The GitHub token you paste is kept only in this browser's localStorage and is sent only to `api.github.com`. No Vinyl server exists and no third-party cloud is used. You can revoke the token or delete the repo at any time, and sign out keeps your local library intact.

## What leaves your device

- **Catalog search / trending / playlists / channels**: requests go to the public Piped / Invidious instances you configure (defaults are listed in Settings → Network).
- **Auto-sync / release radar**: when enabled, the same instances are queried periodically for new uploads from followed artists and new tracks in mirrored playlists. Only catalog identifiers are sent — your taste profile, history and likes stay on your device.
- **Playback**: remote tracks may be played through a direct audio stream from those instances or through the official YouTube IFrame player. YouTube may set cookies / collect data according to its own policies when the IFrame player is used.
- **Lyrics**: track title / artist / duration are sent to LRCLIB. Optional translation uses a public translation endpoint.
- **SponsorBlock**: video IDs are sent to the SponsorBlock API when enabled.
- **ListenBrainz**: optional scrobbling sends track metadata and your token only when you enable it.

## Your controls

- Export / import a JSON backup at any time (Settings → Storage).
- Clear offline cache, history, stats, or reset the library.
- Reset your taste profile, turn personalization off, or disable auto-sync entirely (Settings → Personalization / Auto-sync).
- Disable any integration.
- Use local files for fully offline playback.

No credentials are bundled. Tokens you enter are stored locally in your browser and are never committed to the repository.
