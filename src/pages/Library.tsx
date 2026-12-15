import React, { useEffect, useMemo, useState } from 'react';
import { Heart, ListMusic, Disc3, User, HardDrive, Download, Plus, Upload, Play, Shuffle, MoreHorizontal, Server, RefreshCw, Search as SearchIcon, Settings as SettingsIcon } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useRoute, navigate } from '../state/router';
import { useUI } from '../state/ui';
import { player } from '../player/controller';
import TrackRow from '../components/TrackRow';
import PlaylistMenu from '../components/PlaylistMenu';
import { shuffleArray, plural } from '../lib/format';
import { buildTasteProfile, isFrequentedArtist, cleanArtistName, splitArtistCredits } from '../lib/taste';
import type { Playlist, Track } from '../lib/types';
import {
  fetchMediaServerOverview,
  fetchMediaServerPlaylistTracks,
  isMediaServerConfigured,
  searchMediaServer,
  type ServerPlaylistSummary,
} from '../lib/mediaserver';
import { toast } from '../state/toast';
import ArtImg from '../components/ArtImg';
import SmartPlaylistEditor from '../components/SmartPlaylistEditor';
import { loadSmartPlaylists, saveSmartPlaylists, evaluateSmart, newSmartPlaylist, summarizeRule, type SmartPlaylist } from '../lib/smart';

export default function LibraryPage() {
  const lib = useLibrary();
  const route = useRoute();
  const ui = useUI();
  const [tab, setTab] = useState(route.query.get('tab') || 'playlists');
  const [plMenu, setPlMenu] = useState<{ playlist: Playlist; x: number; y: number } | null>(null);

  // Media Server state (Navidrome / Subsonic / Jellyfin)
  const [srvLoading, setSrvLoading] = useState(false);
  const [srvError, setSrvError] = useState<string | null>(null);
  const [srvTracks, setSrvTracks] = useState<Track[]>([]);
  const [srvPlaylists, setSrvPlaylists] = useState<ServerPlaylistSummary[]>([]);
  const [srvActivePl, setSrvActivePl] = useState<{ id: string; name: string } | null>(null);
  const [srvQuery, setSrvQuery] = useState('');
  // Smart playlists (research shortlist): rules over local listening data.
  const [smart, setSmart] = useState<SmartPlaylist[]>(() => loadSmartPlaylists());
  const [smartEditing, setSmartEditing] = useState<SmartPlaylist | null>(null);
  const commitSmart = (list: SmartPlaylist[]) => { setSmart(list); saveSmartPlaylists(list); };

  const urlTab = route.query.get('tab');
  useEffect(() => { if (urlTab && urlTab !== tab) setTab(urlTab); }, [urlTab]);

  const srvConfigured = isMediaServerConfigured(lib.settings.mediaServer);

  const loadServerOverview = async () => {
    if (!srvConfigured) return;
    setSrvLoading(true);
    setSrvError(null);
    setSrvActivePl(null);
    try {
      const res = await fetchMediaServerOverview(lib.settings.mediaServer, lib.settings.lowDataMode);
      library.addTracks(res.tracks);
      setSrvTracks(res.tracks);
      setSrvPlaylists(res.playlists);
    } catch (e: any) {
      setSrvError(e?.message || 'Could not load tracks from media server.');
    } finally {
      setSrvLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'server' && srvConfigured && !srvTracks.length && !srvLoading) {
      void loadServerOverview();
    }
  }, [tab, srvConfigured]);

  const runServerSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!srvConfigured) return;
    if (!srvQuery.trim()) {
      void loadServerOverview();
      return;
    }
    setSrvLoading(true);
    setSrvError(null);
    setSrvActivePl(null);
    try {
      const found = await searchMediaServer(lib.settings.mediaServer, srvQuery, 40, lib.settings.lowDataMode);
      library.addTracks(found);
      setSrvTracks(found);
    } catch (err: any) {
      setSrvError(err?.message || 'Media server search failed.');
    } finally {
      setSrvLoading(false);
    }
  };

  const openServerPlaylist = async (pl: ServerPlaylistSummary) => {
    setSrvLoading(true);
    setSrvError(null);
    try {
      const tracks = await fetchMediaServerPlaylistTracks(lib.settings.mediaServer, pl.id, lib.settings.lowDataMode);
      library.addTracks(tracks);
      setSrvTracks(tracks);
      setSrvActivePl({ id: pl.id, name: pl.name });
    } catch {
      toast('Could not open server playlist', 'error');
    } finally {
      setSrvLoading(false);
    }
  };

  const likedTracks = library.getTracks(lib.liked);
  const localTracks = Object.values(lib.tracks).filter((t) => t.source === 'local');
  const offlineTracks = Object.values(lib.tracks).filter((t) => t.offline && t.source !== 'local');

  /**
   * Curation (item #9): Albums only ever shows albums that belong to artists
   * the user actually frequents, follows, has liked, or saved — never the
   * untouched chart cache that just happens to be sitting in `lib.tracks`.
   */
  const tasteSig = useMemo(
    () => buildTasteProfile(lib),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lib.history.length, lib.liked.length, lib.following.length, lib.playlists.length, lib.stats],
  );

  const engagedIds = useMemo(() => {
    // Track ids this user genuinely touched (played past 2s, liked, or saved
    // into one of their own playlists).
    const ids = new Set<string>(lib.liked);
    for (const h of lib.history) if (!h.skipped && (h.seconds || 0) >= 2) ids.add(h.trackId);
    for (const p of lib.playlists) for (const id of p.trackIds) ids.add(id);
    return ids;
  }, [lib.liked, lib.history, lib.playlists]);

  const albums = useMemo(() => {
    const map = new Map<string, { title: string; artist: string; thumbnail?: string; ids: string[] }>();
    for (const t of Object.values(lib.tracks)) {
      if (!t.album) continue;
      if (!isFrequentedArtist(t.artist, lib, tasteSig) && !engagedIds.has(t.id)) continue;
      const key = `${t.album}::${t.artist}`;
      if (!map.has(key)) map.set(key, { title: t.album, artist: t.artist, thumbnail: t.thumbnail, ids: [] });
      map.get(key)!.ids.push(t.id);
    }
    return Array.from(map.values()).sort((a, b) => b.ids.length - a.ids.length);
  }, [lib, tasteSig, engagedIds]);

  /**
   * Artists tab shows ONLY followed artists (item #9): `lib.following` is the
   * single source of truth, enriched with any local tracks we hold for them.
   */
  const artists = useMemo(() => {
    const byKey = new Map<string, string[]>();
    const thumbByKey = new Map<string, string>();
    for (const t of Object.values(lib.tracks)) {
      const credits = splitArtistCredits(t.artist);
      for (const raw of credits) {
        const name = cleanArtistName(raw);
        if (!name) continue;
        const k = name.toLowerCase();
        const arr = byKey.get(k) || [];
        arr.push(t.id);
        byKey.set(k, arr);
        if (t.thumbnail && !thumbByKey.has(k)) thumbByKey.set(k, t.thumbnail);
      }
    }
    return lib.following
      .map((f) => {
        const k = cleanArtistName(f.name).toLowerCase();
        const ids = byKey.get(k) || [];
        return { id: f.id, name: f.name, thumbnail: f.thumbnail || thumbByKey.get(k), ids, auto: Boolean(f.auto) };
      })
      .sort((a, b) => b.ids.length - a.ids.length);
  }, [lib.following, lib.tracks]);

  const tabs = [
    { id: 'playlists', label: 'Playlists', icon: ListMusic },
    { id: 'liked', label: 'Liked', icon: Heart },
    { id: 'albums', label: 'Albums', icon: Disc3 },
    { id: 'artists', label: 'Artists', icon: User },
    { id: 'server', label: 'Server', icon: Server },
    { id: 'local', label: 'Local', icon: HardDrive },
    { id: 'downloads', label: 'Downloads', icon: Download },
  ];

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Library</h1><div className="page-sub">{plural(Object.keys(lib.tracks).length, 'track')} · {plural(lib.playlists.length, 'playlist')}</div></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn secondary" onClick={() => ui.setImportModalOpen(true)}><Upload size={15} /> Import</button>
          <button className="btn" onClick={() => ui.setPlaylistEditorId('new')}><Plus size={16} /> New playlist</button>
        </div>
      </div>
      <div className="tabs">
        {tabs.map((t) => <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}><t.icon size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{t.label}</button>)}
      </div>

      {tab === 'playlists' && (
        <>
        <div className="card-grid">
          <div className="card" onClick={() => setTab('liked')}>
            <div className="card-art-wrap" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, var(--accent), #ffb86b)', color: '#14101a' }}>
              <Heart size={48} fill="currentColor" />
              {likedTracks.length > 0 && (
                <button
                  type="button"
                  className="card-play"
                  onClick={(e) => { e.stopPropagation(); player.playTracks(likedTracks); }}
                  aria-label="Play liked songs"
                >
                  <Play size={20} fill="currentColor" />
                </button>
              )}
            </div>
            <div className="card-title">Liked songs</div><div className="card-sub">{plural(likedTracks.length, 'track')}</div>
          </div>
          {lib.playlists.map((p) => {
            const cover = p.cover || lib.tracks[p.trackIds[0]]?.thumbnail;
            const pTracks = library.getTracks(p.trackIds);
            return (
              <div
                key={p.id}
                data-ctx-playlist-id={p.id}
                className="card"
                onClick={() => navigate(`/playlist/${encodeURIComponent(p.id)}`)}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setPlMenu({ playlist: p, x: e.clientX, y: e.clientY }); }}
              >
                <div className="card-art-wrap">
                  <img className="card-art" src={cover || './vinyl.svg'} alt="" loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} />
                  <button
                    type="button"
                    className="card-more"
                    onClick={(e) => {
                      e.stopPropagation();
                      const r = e.currentTarget.getBoundingClientRect();
                      setPlMenu({ playlist: p, x: r.right - 190, y: r.bottom + 6 });
                    }}
                    aria-label={`More options for ${p.name}`}
                    title="More options"
                  >
                    <MoreHorizontal size={17} />
                  </button>
                  {pTracks.length > 0 && (
                    <button
                      type="button"
                      className="card-play"
                      onClick={(e) => { e.stopPropagation(); player.playTracks(pTracks); }}
                      aria-label={`Play ${p.name}`}
                    >
                      <Play size={20} fill="currentColor" />
                    </button>
                  )}
                </div>
                <div className="card-title">{p.name}</div><div className="card-sub">{plural(p.trackIds.length, 'track')}</div>
              </div>
            );
          })}
        </div>

        <div style={{ marginTop: 26 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, letterSpacing: .2 }}>Smart playlists</h3>
            <button className="btn secondary" onClick={() => setSmartEditing(newSmartPlaylist())}><Plus size={15} /> New</button>
          </div>
          <div className="page-sub" style={{ marginBottom: 12 }}>
            Rules over your library and listening history — they re-evaluate every time you open them.
          </div>
          {smart.length === 0 ? (
            <div className="empty" style={{ padding: '22px 12px' }}>
              <ListMusic size={30} />
              <div>No smart playlists yet. Try “liked, played at least 5 times, in the last 7 days”.</div>
            </div>
          ) : (
            <div className="card-grid">
              {smart.map((sp) => {
                const matches = evaluateSmart(sp, { tracks: lib.tracks, stats: lib.stats, liked: lib.liked, history: lib.history });
                return (
                  <div key={sp.id} className="card" onClick={() => { if (matches.length) player.playTracks(matches); }}
                    title={sp.rules.map(summarizeRule).join(' AND ')}>
                    <div className="card-art-wrap" style={{ display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg, var(--accent), #7dd3fc)', color: '#14101a' }}>
                      <Disc3 size={42} />
                      <button type="button" className="card-more"
                        onClick={(e) => { e.stopPropagation(); setSmartEditing(sp); }}
                        aria-label={`Edit ${sp.name}`} title="Edit rules"><MoreHorizontal size={17} /></button>
                      {matches.length > 0 && (
                        <button type="button" className="card-play"
                          onClick={(e) => { e.stopPropagation(); player.playTracks(matches); }}
                          aria-label={`Play ${sp.name}`}><Play size={20} fill="currentColor" /></button>
                      )}
                    </div>
                    <div className="card-title">{sp.name}</div>
                    <div className="card-sub">{plural(matches.length, 'match')} · {sp.rules.length} rule{sp.rules.length === 1 ? '' : 's'}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </>)}

      {plMenu && (
        <PlaylistMenu
          playlist={plMenu.playlist}
          tracks={library.getTracks(plMenu.playlist.trackIds)}
          x={plMenu.x}
          y={plMenu.y}
          onClose={() => setPlMenu(null)}
        />
      )}

      {smartEditing && (
        <SmartPlaylistEditor
          initial={smartEditing}
          onCancel={() => setSmartEditing(null)}
          onSave={(sp) => { commitSmart(smart.some((x) => x.id === sp.id) ? smart.map((x) => (x.id === sp.id ? sp : x)) : [...smart, sp]); setSmartEditing(null); }}
          onDelete={(sp) => { commitSmart(smart.filter((x) => x.id !== sp.id)); setSmartEditing(null); }}
        />
      )}

      {tab === 'liked' && (
        likedTracks.length ? (
          <>
            <div className="detail-actions" style={{ marginBottom: 18 }}>
              <button className="btn" onClick={() => player.playTracks(likedTracks)}><Play size={16} fill="currentColor" /> Play</button>
              <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(likedTracks))}><Shuffle size={15} /> Shuffle</button>
            </div>
            <div className="track-list">{likedTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(likedTracks, i)} onRemove={() => library.toggleLike(t.id)} />)}</div>
          </>
        ) : <div className="empty"><Heart size={36} /><div>No liked songs yet. Tap the heart on any track.</div></div>
      )}

      {tab === 'albums' && (
        albums.length ? <div className="card-grid">{albums.map((a) => (
          <div key={a.title + a.artist} className="card" data-ctx-entity-kind="album" data-ctx-entity-title={a.title} data-ctx-entity-sub={a.artist} data-ctx-entity-thumb={a.thumbnail || ''} onClick={() => player.playTracks(library.getTracks(a.ids))}>
            <div className="card-art-wrap"><ArtImg className="card-art" src={a.thumbnail} loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} /></div><div className="card-title">{a.title}</div><div className="card-sub">{a.artist}</div>
          </div>
        ))}</div> : <div className="empty"><Disc3 size={36} /><div>Albums from artists you listen to appear here as you save and play their music.</div></div>
      )}

      {tab === 'artists' && (
        artists.length ? <div className="card-grid">{artists.map((a) => (
          <div
            key={a.id}
            className="card artist-card"
            data-ctx-handled="true"
            onClick={() => {
              const tracks = library.getTracks(a.ids);
              if (tracks.length) player.playTracks(tracks);
              else navigate(`/search?q=${encodeURIComponent(a.name)}&type=artists`);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              navigate(`/search?q=${encodeURIComponent(a.name)}&type=artists`);
            }}
          >
            <div className="card-art-wrap" style={{ borderRadius: '50%' }}>
              {a.thumbnail
                ? <ArtImg className="card-art" src={a.thumbnail} loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} />
                : <img className="card-art" src="./vinyl.svg" alt="" loading="lazy" />}
            </div>
            <div className="card-title">{a.name}</div>
            <div className="card-sub">{a.ids.length ? plural(a.ids.length, 'track') : 'Followed artist'}</div>
          </div>
        ))}</div> : (
          <div className="empty">
            <User size={36} />
            <div style={{ maxWidth: 420 }}>
              <strong>No followed artists yet</strong>
              <div style={{ marginTop: 6, color: 'var(--muted)' }}>Follow artists you love and they will live here — Library keeps only the artists you actually chose.</div>
            </div>
          </div>
        )
      )}

      {tab === 'server' && (
        !srvConfigured ? (
          <div className="empty">
            <Server size={36} />
            <div style={{ maxWidth: 460 }}>
              <strong>Stream from your own PC or NAS</strong>
              <div style={{ marginTop: 6, color: 'var(--muted)' }}>
                Connect a <b>Navidrome</b>, <b>Subsonic / OpenSubsonic</b>, or <b>Jellyfin</b> server to browse and stream your personal FLAC & MP3 collection directly in Vinyl.
              </div>
            </div>
            <button className="btn" style={{ marginTop: 12 }} onClick={() => navigate('/settings')}>
              <SettingsIcon size={16} /> Connect Media Server
            </button>
          </div>
        ) : (
          <div>
            <form onSubmit={runServerSearch} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
              <input
                className="input"
                style={{ flex: '1 1 220px' }}
                placeholder={`Search your ${lib.settings.mediaServer.type === 'jellyfin' ? 'Jellyfin' : 'Navidrome / Subsonic'} library…`}
                value={srvQuery}
                onChange={(e) => setSrvQuery(e.target.value)}
              />
              <button type="submit" className="btn secondary"><SearchIcon size={15} /> Search</button>
              <button type="button" className="btn ghost" onClick={() => { setSrvQuery(''); void loadServerOverview(); }} disabled={srvLoading}>
                <RefreshCw size={15} className={srvLoading ? 'vinyl-spin' : ''} /> Refresh
              </button>
              {srvTracks.length > 0 && (
                <button type="button" className="btn" onClick={() => player.playTracks(srvTracks)}>
                  <Play size={15} fill="currentColor" /> Play all
                </button>
              )}
            </form>

            {srvPlaylists.length > 0 && !srvQuery.trim() && (
              <div style={{ marginBottom: 22 }}>
                <div className="chips">
                  <button className={`chip ${!srvActivePl ? 'active' : ''}`} onClick={() => void loadServerOverview()}>
                    Recent tracks
                  </button>
                  {srvPlaylists.map((sp) => (
                    <button key={sp.id} className={`chip ${srvActivePl?.id === sp.id ? 'active' : ''}`} onClick={() => void openServerPlaylist(sp)}>
                      <ListMusic size={13} style={{ verticalAlign: -2 }} /> {sp.name} ({sp.trackCount})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {srvLoading && <div className="loading-wrap"><div className="spinner" /> Loading media server…</div>}
            {srvError && <div className="empty"><Server size={34} /><div>{srvError}</div></div>}
            {!srvLoading && !srvError && srvTracks.length > 0 && (
              <div className="track-list">
                {srvTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} showAlbum onPlay={() => player.playTracks(srvTracks, i)} />)}
              </div>
            )}
            {!srvLoading && !srvError && !srvTracks.length && (
              <div className="empty"><Server size={34} /><div>No audio tracks returned from server.</div></div>
            )}
          </div>
        )
      )}

      {tab === 'local' && (
        localTracks.length ? <div className="track-list">{localTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(localTracks, i)} onRemove={() => library.removeTrack(t.id)} />)}</div>
          : <div className="empty"><HardDrive size={36} /><div>Import local files from the <a onClick={() => navigate('/local')} style={{ cursor: 'pointer' }}>Local files</a> page or drag & drop anywhere.</div></div>
      )}

      {tab === 'downloads' && (
        offlineTracks.length ? <div className="track-list">{offlineTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(offlineTracks, i)} />)}</div>
          : <div className="empty"><Download size={36} /><div>Save tracks offline from the track menu.</div></div>
      )}
    </div>
  );
}
