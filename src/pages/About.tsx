import { Github, Heart, Shield, Music2 } from 'lucide-react';

export default function About() {
  return (
    <div style={{ maxWidth: 760 }}>
      <div className="page-header"><div><h1 className="page-title">About Vinyl</h1><div className="page-sub">A responsive, open-source web music player.</div></div></div>
      <div className="settings-section">
        <h3><Music2 size={17} /> What is Vinyl?</h3>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          Vinyl is a web reimagining of the YumaPlayer Android music client. It brings the core experience — search, streaming,
          queues, synced lyrics, an audio lab, local files, playlists and listening stats — to any modern browser on desktop and mobile.
        </p>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          Vinyl is a client-side app. Your library, settings and history live in your browser, with optional cross-device sync
          through your own private GitHub repository. Remote catalog data comes from public Piped / Invidious instances, lossless
          FLAC streams from Monochrome / Hi-Res addons, 320kbps AAC from JioSaavn with Piped/Invidious and YouTube IFrame fallback,
          lyrics from LRCLIB (with lyrics.ovh as a plain-text fallback), and segment skipping from SponsorBlock.
        </p>
      </div>
      <div className="settings-section">
        <h3><Shield size={17} /> Privacy</h3>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          Everything is stored locally (localStorage + IndexedDB). Optional integrations such as ListenBrainz scrobbling only send data
          when you enable them and provide a token. You can export or wipe your data at any time from Settings.
        </p>
      </div>
      <div className="settings-section">
        <h3><Heart size={17} /> Credits</h3>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          Inspired by <strong>YumaPlayer</strong> (MuwMx), which builds on ArchiveTune, Metrolist, SimpMusic and InnerTune.
          Music and artwork from the YouTube catalogue via Piped. Lyrics by LRCLIB. Icons by Lucide.
        </p>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          Licensed under GPL-3.0, consistent with the upstream project.
        </p>
        <a className="btn secondary" href="https://github.com/Unknownplayer7786/Vinyl" target="_blank" rel="noreferrer"><Github size={16} /> Source on GitHub</a>
      </div>
    </div>
  );
}
