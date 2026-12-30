import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Play, Disc3, Sparkles, Wifi, Activity, PictureInPicture2,
  Users, Upload, Moon, SlidersHorizontal, ListMusic, Mic2, BarChart3, Settings as SettingsIcon, Download,
} from 'lucide-react';
import { useUI } from '../state/ui';
import { useLibrary, library, useSettings } from '../state/library';
import { usePlayer, player } from '../player/controller';
import { navigate } from '../state/router';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';
import { toggleMiniPlayer } from '../lib/pip';
import { networkMonitor } from '../lib/network';

interface CmdItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  run: () => void;
}

export default function CommandPalette() {
  const ui = useUI();
  const lib = useLibrary();
  const settings = useSettings();
  const snap = usePlayer();
  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setQuery('');
    setIdx(0);
    ui.setCommandOpen(false);
  };

  useEscape(ui.commandOpen, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, ui.commandOpen);

  useEffect(() => {
    if (ui.commandOpen) {
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [ui.commandOpen]);

  const items = useMemo<CmdItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CmdItem[] = [];

    // Matching tracks in queue + library
    const seenTrackIds = new Set<string>();
    const allTracks = [...snap.queue, ...Object.values(lib.tracks)];
    let trackCount = 0;
    for (const tr of allTracks) {
      if (!tr || seenTrackIds.has(tr.id)) continue;
      seenTrackIds.add(tr.id);
      if (q && !`${tr.title} ${tr.artist} ${tr.album || ''}`.toLowerCase().includes(q)) continue;
      if (!q && trackCount >= 4) continue;
      if (trackCount >= 8) break;
      trackCount++;
      list.push({
        id: `tr:${tr.id}`,
        group: 'Tracks',
        title: tr.title,
        subtitle: tr.artist,
        icon: <Play size={15} fill="currentColor" />,
        run: () => { void player.playTrack(tr); },
      });
    }

    // Matching playlists
    for (const pl of lib.playlists) {
      if (q && !pl.name.toLowerCase().includes(q)) continue;
      list.push({
        id: `pl:${pl.id}`,
        group: 'Playlists',
        title: pl.name,
        subtitle: `${pl.trackIds.length} tracks`,
        icon: <ListMusic size={16} />,
        run: () => navigate(`/playlist/${encodeURIComponent(pl.id)}`),
      });
    }

    // Core actions & audio controls
    const actions: CmdItem[] = [
      {
        id: 'act:vinyl',
        group: 'Player & Audio',
        title: settings.vinylMode ? 'Switch Fullscreen to Album Sleeve' : 'Switch Fullscreen to Vinyl Turntable',
        subtitle: `Currently: ${settings.vinylMode ? 'Vinyl Record Player' : 'Album Sleeve'}`,
        icon: <Disc3 size={16} />,
        run: () => {
          library.updateSettings({ vinylMode: !settings.vinylMode });
          ui.setFullPlayerOpen(true);
        },
      },
      {
        id: 'act:lossless',
        group: 'Player & Audio',
        title: settings.preferLossless ? 'Pause Lossless FLAC' : 'Enable Lossless FLAC (Primary)',
        subtitle: 'Bit-perfect FLAC → JioSaavn → Piped → YT Music',
        icon: <Sparkles size={16} />,
        run: () => {
          if (!settings.preferLossless) networkMonitor.clearPenalty();
          library.updateSettings({ preferLossless: !settings.preferLossless, lowDataMode: false });
        },
      },
      {
        id: 'act:adaptive',
        group: 'Player & Audio',
        title: settings.adaptiveQuality ? 'Disable Adaptive Network Switching' : 'Enable Adaptive Network Switching',
        subtitle: 'Auto-drop to JioSaavn on weak signal & regain FLAC on fast signal',
        icon: <Activity size={16} />,
        run: () => library.updateSettings({ adaptiveQuality: !settings.adaptiveQuality }),
      },
      {
        id: 'act:lowdata',
        group: 'Player & Audio',
        title: settings.lowDataMode ? 'Turn Off Low Data Mode' : 'Turn On Low Data Mode (~96kbps)',
        subtitle: 'Conserve mobile bandwidth',
        icon: <Wifi size={16} />,
        run: () => library.updateSettings({ lowDataMode: !settings.lowDataMode }),
      },
      {
        id: 'act:pip',
        group: 'Features',
        title: 'Toggle Floating Mini-Player (Picture-in-Picture)',
        subtitle: 'Always-on-top mini vinyl player',
        icon: <PictureInPicture2 size={16} />,
        run: () => { void toggleMiniPlayer(); },
      },
      {
        id: 'act:room',
        group: 'Features',
        title: 'Listen Together (Live Sync Room)',
        subtitle: 'Start or join a real-time listening room',
        icon: <Users size={16} />,
        run: () => ui.setListenRoomOpen(true),
      },
      {
        id: 'act:import',
        group: 'Features',
        title: 'Import Playlist (URL / Spotify / CSV / M3U8)',
        subtitle: 'Import external playlists into your library',
        icon: <Upload size={16} />,
        run: () => ui.setImportModalOpen(true),
      },
      {
        id: 'act:lyrics',
        group: 'Navigation',
        title: 'Open Word-Synced Karaoke Lyrics',
        icon: <Mic2 size={16} />,
        run: () => { ui.setFullPlayerOpen(true); ui.setPlayerTab('lyrics'); },
      },
      {
        id: 'act:eq',
        group: 'Navigation',
        title: 'Open Audio Lab & AutoEQ Headphone Profiles',
        icon: <SlidersHorizontal size={16} />,
        run: () => { ui.setFullPlayerOpen(true); ui.setPlayerTab('eq'); },
      },
      {
        id: 'act:sleep30',
        group: 'Player & Audio',
        title: 'Sleep Timer · 30 minutes',
        icon: <Moon size={16} />,
        run: () => player.setSleepTimer(30),
      },
      {
        id: 'nav:foryou',
        group: 'Navigation',
        title: 'Go to For You (Taste & Smart Mixes)',
        icon: <Sparkles size={16} />,
        run: () => navigate('/foryou'),
      },
      {
        id: 'nav:downloads',
        group: 'Navigation',
        title: 'Go to Offline Downloads',
        icon: <Download size={16} />,
        run: () => navigate('/downloads'),
      },
      {
        id: 'nav:stats',
        group: 'Navigation',
        title: 'Go to Listening Stats',
        icon: <BarChart3 size={16} />,
        run: () => navigate('/stats'),
      },
      {
        id: 'nav:settings',
        group: 'Navigation',
        title: 'Go to Settings',
        icon: <SettingsIcon size={16} />,
        run: () => navigate('/settings'),
      },
    ];

    for (const a of actions) {
      if (!q || `${a.title} ${a.subtitle || ''} ${a.group}`.toLowerCase().includes(q)) {
        list.push(a);
      }
    }

    if (q.length >= 2) {
      list.push({
        id: 'search-web',
        group: 'Catalog Search',
        title: `Search catalog for “${query.trim()}”`,
        subtitle: 'Songs, albums, artists & open catalogs',
        icon: <Search size={16} />,
        run: () => {
          library.addSearchHistory(query.trim());
          navigate(`/search?q=${encodeURIComponent(query.trim())}`);
        },
      });
    }

    return list.slice(0, 18);
  }, [query, snap.queue, lib.tracks, lib.playlists, settings]);

  if (!ui.commandOpen) return null;

  const safeIdx = Math.min(idx, Math.max(0, items.length - 1));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[safeIdx]) {
      e.preventDefault();
      const chosen = items[safeIdx];
      close();
      chosen.run();
    }
  };

  return (
    <div className="modal-scrim" onClick={close}>
      <div
        className="modal cmd-modal" ref={trapRef} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command palette"
      >
        <div className="cmd-input-wrap">
          <Search size={17} style={{ color: 'var(--muted)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            className="cmd-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIdx(0); }}
            onKeyDown={onKeyDown}
            placeholder="Jump to song, playlist, AutoEQ, Listen Together, or search…"
            aria-label="Command search"
          />
          <span className="cmd-kbd">ESC</span>
        </div>
        <div className="cmd-list" role="listbox">
          {items.length ? items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={i === safeIdx}
              className={`cmd-item ${i === safeIdx ? 'active' : ''}`}
              onMouseEnter={() => setIdx(i)}
              onClick={() => { close(); item.run(); }}
            >
              <span className="cmd-icon">{item.icon}</span>
              <span className="cmd-body">
                <span className="cmd-title">{item.title}</span>
                {item.subtitle && <span className="cmd-sub">{item.subtitle}</span>}
              </span>
              <span className="cmd-group">{item.group}</span>
            </button>
          )) : (
            <div className="empty" style={{ padding: '24px 12px' }}>No matching commands.</div>
          )}
        </div>
      </div>
    </div>
  );
}
