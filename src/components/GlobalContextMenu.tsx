import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Play, Shuffle, ListStart, ListPlus, BookmarkPlus, ExternalLink, Heart, UserPlus, UserCheck,
  Disc3, Music4, Link2, Search as SearchIcon,
} from 'lucide-react';
import { library } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { playlistTracks, channelTracks } from '../lib/api';
import { shuffleArray } from '../lib/format';
import { cleanArtistName } from '../lib/taste';
import type { Playlist } from '../lib/types';

/**
 * Entity-level contextual menu (item #12). Cards anywhere in the app advertise
 * what they are with `data-ctx-*` attributes; this component catches every
 * right-click / long-press that a component did not already handle itself and
 * renders Vinyl's own "More options" sheet, so the native browser menu never
 * appears inside the app.
 *
 * Attribute contract (all optional):
 *   data-ctx-handled="true"        → the card owns its own menu, skip it
 *   data-ctx-entity-kind           → song | video | album | artist | playlist
 *   data-ctx-entity-id/title/sub/thumb
 *   data-ctx-track-id              → a specific track id
 *   data-ctx-playlist-id           → a local playlist id
 */
export interface CtxTarget {
  x: number;
  y: number;
  kind: 'song' | 'video' | 'album' | 'artist' | 'playlist' | 'track' | 'local-playlist' | 'app' | 'none';
  id?: string;
  title?: string;
  subtitle?: string;
  thumbnail?: string;
}

const ENTITY_TTL = 5 * 60 * 1000;
const entityCache = new Map<string, { at: number; label: string; tracks: any[] }>();

async function resolveEntity(target: CtxTarget): Promise<{ label: string; tracks: any[] }> {
  const key = `${target.kind}:${target.id}`;
  const cached = entityCache.get(key);
  if (cached && Date.now() - cached.at < ENTITY_TTL) return cached;
  let label = target.title || 'Collection';
  let tracks: any[] = [];
  if (target.kind === 'album' || target.kind === 'playlist') {
    const remote = await playlistTracks(String(target.id));
    label = remote.title || label;
    tracks = remote.tracks;
    if (tracks.length) library.addTracks(tracks);
  } else if (target.kind === 'artist') {
    const remote = await channelTracks(String(target.id), false, target.title);
    label = remote.name || label;
    tracks = remote.tracks;
    if (tracks.length) library.addTracks(tracks);
  }
  const value = { at: Date.now(), label, tracks };
  entityCache.set(key, value);
  return value;
}

function readTarget(el: Element | null): CtxTarget {
  let node: Element | null = el;
  let depth = 0;
  while (node && depth < 8) {
    if (node instanceof HTMLElement) {
      if (node.dataset.ctxHandled === 'true') return { x: 0, y: 0, kind: 'none' };
      const ds = node.dataset;
      if (ds.ctxTrackId) {
        const t = library.getTrack(ds.ctxTrackId);
        return { x: 0, y: 0, kind: 'track', id: ds.ctxTrackId, title: t?.title, subtitle: t?.artist, thumbnail: t?.thumbnail };
      }
      if (ds.ctxPlaylistId) {
        const p = library.getSnapshot().playlists.find((x) => x.id === ds.ctxPlaylistId);
        return { x: 0, y: 0, kind: 'local-playlist', id: ds.ctxPlaylistId, title: p?.name, subtitle: p?.description, thumbnail: p?.cover };
      }
      if (ds.ctxEntityKind) {
        return {
          x: 0, y: 0,
          kind: ds.ctxEntityKind as CtxTarget['kind'],
          id: ds.ctxEntityId,
          title: ds.ctxEntityTitle,
          subtitle: ds.ctxEntitySub,
          thumbnail: ds.ctxEntityThumb || undefined,
        };
      }
      // Nothing identifiable: fall through to the generic app menu rather than
      // letting the browser paint its own menu inside Vinyl.
      if (node === document.body) return { x: 0, y: 0, kind: 'app' };
    }
    node = node.parentElement;
    depth += 1;
  }
  return { x: 0, y: 0, kind: 'none' };
}

export default function GlobalContextMenu() {
  const [target, setTarget] = useState<CtxTarget | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const longPress = useRef<{ timer: any; x: number; y: number } | null>(null);

  /* ---- open on right-click anywhere ---- */
  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const found = readTarget(e.target as Element);
      // Cards that own their menu already called preventDefault + stopPropagation,
      // but the app must never fall through to the browser menu either way.
      e.preventDefault();
      if (found.kind === 'none') return;
      setTarget({ ...found, x: e.clientX, y: e.clientY });
      setPos({ left: e.clientX, top: e.clientY });
    };
    // iOS/Android: a long press is the "right click" (contextmenu is unreliable there).
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      longPress.current = {
        timer: setTimeout(() => {
          const found = readTarget(e.target as Element);
          if (found.kind === 'none') return;
          setTarget({ ...found, x: t.clientX, y: t.clientY });
          setPos({ left: t.clientX, top: t.clientY });
          if (navigator.vibrate) { try { navigator.vibrate(12); } catch { /* ignore */ } }
        }, 480),
        x: t.clientX, y: t.clientY,
      };
    };
    const cancel = () => { if (longPress.current) { clearTimeout(longPress.current.timer); longPress.current = null; } };
    const move = (e: TouchEvent) => {
      if (!longPress.current) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - longPress.current.x) > 12 || Math.abs(t.clientY - longPress.current.y) > 12) cancel();
    };
    document.addEventListener('contextmenu', onContext);
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: true });
    document.addEventListener('touchend', cancel, { passive: true });
    document.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      cancel();
      document.removeEventListener('contextmenu', onContext);
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', cancel);
      document.removeEventListener('touchcancel', cancel);
    };
  }, []);

  /* ---- keep the sheet on screen ---- */
  useLayoutEffect(() => {
    if (!target || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(target.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(target.y, window.innerHeight - r.height - 12)),
    });
  }, [target]);

  /* ---- dismiss ---- */
  useEffect(() => {
    if (!target) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setTarget(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setTarget(null); } };
    const scroll = () => setTarget(null);
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', scroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [target]);

  if (!target || target.kind === 'none') return null;

  const close = () => setTarget(null);

  const playNow = async (shuffle = false) => {
    if (busy) return;
    setBusy(true);
    try {
      if (target.kind === 'track' && target.id) {
        const t = library.getTrack(target.id);
        if (t) player.playTrack(t);
        return;
      }
      if (target.kind === 'local-playlist' && target.id) {
        const p = library.getSnapshot().playlists.find((x) => x.id === target.id);
        const tracks = p ? library.getTracks(p.trackIds) : [];
        if (tracks.length) {
          if (shuffle) { player.setShuffle(true); player.playTracks(shuffleArray(tracks)); }
          else player.playTracks(tracks);
        }
        return;
      }
      const { tracks, label } = await resolveEntity(target);
      if (!tracks.length) { toast('Nothing playable in there yet', 'info'); return; }
      if (shuffle) { player.setShuffle(true); player.playTracks(shuffleArray(tracks)); }
      else player.playTracks(tracks);
      toast(`Playing ${label}`, 'success');
    } catch {
      toast('Could not load that right now', 'error');
    } finally {
      setBusy(false);
      close();
    }
  };

  const queue = async (mode: 'next' | 'end') => {
    if (busy) return;
    setBusy(true);
    try {
      let tracks: any[] = [];
      if (target.kind === 'track' && target.id) {
        const t = library.getTrack(target.id);
        tracks = t ? [t] : [];
      } else if (target.kind === 'local-playlist' && target.id) {
        const p = library.getSnapshot().playlists.find((x) => x.id === target.id);
        tracks = p ? library.getTracks(p.trackIds) : [];
      } else {
        tracks = (await resolveEntity(target)).tracks;
      }
      if (!tracks.length) { toast('Nothing to queue', 'info'); return; }
      if (mode === 'next') player.playNext(tracks); else player.addToQueue(tracks);
      toast(mode === 'next' ? `Playing ${tracks.length} next` : `Added ${tracks.length} to queue`, 'success');
    } catch { toast('Could not queue that right now', 'error'); }
    finally { setBusy(false); close(); }
  };

  const saveAsPlaylist = async () => {
    if (busy) return;
    setBusy(true);
    try {
      let tracks: any[] = [];
      let name = target.title || 'Saved collection';
      if (target.kind === 'track' && target.id) {
        const t = library.getTrack(target.id);
        tracks = t ? [t] : [];
        name = t ? `${t.title}` : name;
      } else if (target.kind === 'local-playlist') {
        toast('That is already a playlist', 'info');
        close(); return;
      } else {
        const r = await resolveEntity(target);
        tracks = r.tracks;
        name = r.label;
      }
      if (!tracks.length) { toast('Nothing to save', 'info'); close(); return; }
      const p: Playlist = library.createPlaylist(name, `Saved from Vinyl`, tracks.map((t) => t.id));
      library.updatePlaylist(p.id, { cover: tracks[0]?.thumbnail });
      toast(`Saved “${name}” to your library`, 'success');
    } catch { toast('Could not save that right now', 'error'); }
    finally { setBusy(false); close(); }
  };

  const openEntity = () => {
    if (!target.id) { close(); return; }
    if (target.kind === 'album' || target.kind === 'artist' || target.kind === 'playlist') {
      navigate(`/${target.kind}/${encodeURIComponent(target.id)}${target.kind === 'artist' && target.title ? `?name=${encodeURIComponent(target.title)}` : ''}`);
    }
    close();
  };

  const searchArtist = () => {
    if (!target.subtitle) { close(); return; }
    navigate(`/search?q=${encodeURIComponent(cleanArtistName(target.subtitle))}&type=artists`);
    close();
  };

  const followToggle = () => {
    if (!target.title) { close(); return; }
    const name = cleanArtistName(target.title);
    const existing = library.getSnapshot().following.find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (existing) { library.unfollowArtist(existing.id); toast(`Unfollowed ${name}`, 'info'); }
    else { library.followArtist({ id: `artist:${name.toLowerCase()}`, name, thumbnail: target.thumbnail }, false); toast(`Following ${name}`, 'success'); }
    close();
  };

  const isTrackish = target.kind === 'track';
  const followLabel = target.title
    ? (library.getSnapshot().following.some((f) => f.name.toLowerCase() === cleanArtistName(target.title!).toLowerCase()) ? 'Following' : 'Follow artist')
    : 'Follow artist';

  return createPortal(
    <div className="ctx-menu global-ctx" style={pos} ref={ref} role="menu" aria-label="More options">
      <div className="ctx-head">
        {target.thumbnail ? <img src={target.thumbnail} alt="" /> : <Disc3 size={16} />}
        <div>
          <div className="ctx-title" title={target.title}>{target.title || 'More options'}</div>
          {target.subtitle && <div className="ctx-sub" title={target.subtitle}>{target.subtitle}</div>}
        </div>
      </div>
      <div className="ctx-sep" />
      <button className="ctx-item" disabled={busy} onClick={() => playNow(false)}><Play size={15} /> Play</button>
      <button className="ctx-item" disabled={busy} onClick={() => playNow(true)}><Shuffle size={15} /> Shuffle play</button>
      <button className="ctx-item" disabled={busy} onClick={() => queue('next')}><ListStart size={15} /> Play next</button>
      <button className="ctx-item" disabled={busy} onClick={() => queue('end')}><ListPlus size={15} /> Add to queue</button>
      {isTrackish && target.id && (
        <button className="ctx-item" onClick={() => { library.toggleLike(target.id!); toast(library.isLiked(target.id!) ? 'Added to Liked songs' : 'Removed from Liked songs', 'success'); close(); }}>
          <Heart size={15} fill={library.isLiked(target.id) ? 'currentColor' : 'none'} /> {library.isLiked(target.id) ? 'Unlike' : 'Like'}
        </button>
      )}
      <div className="ctx-sep" />
      {(target.kind === 'album' || target.kind === 'artist' || target.kind === 'playlist') && (
        <button className="ctx-item" onClick={openEntity}><ExternalLink size={15} /> Open</button>
      )}
      {target.subtitle && target.kind !== 'artist' && (
        <button className="ctx-item" onClick={searchArtist}><UserPlus size={15} /> More from this artist</button>
      )}
      {(target.kind === 'artist' || target.kind === 'song' || target.kind === 'video') && (
        <button className="ctx-item" onClick={followToggle}>{followLabel === 'Following' ? <UserCheck size={15} /> : <UserPlus size={15} />} {followLabel}</button>
      )}
      {target.kind === 'artist' && (
        <button className="ctx-item" onClick={() => { navigate(`/search?q=${encodeURIComponent(target.title || '')}`); close(); }}><SearchIcon size={15} /> Find songs</button>
      )}
      <div className="ctx-sep" />
      <button className="ctx-item" disabled={busy} onClick={saveAsPlaylist}><BookmarkPlus size={15} /> Save as playlist</button>
      {target.id && (
        <button
          className="ctx-item"
          onClick={async () => {
            const link = target.kind === 'track' ? '' : `${location.origin}${location.pathname}#/${target.kind}/${target.id}`;
            if (!link) { close(); return; }
            try { await navigator.clipboard.writeText(link); toast('Link copied', 'success'); }
            catch { toast('Could not copy the link', 'error'); }
            close();
          }}
        >
          <Link2 size={15} /> Copy link
        </button>
      )}
      <div className="ctx-sep" />
      <div className="ctx-foot"><Music4 size={12} /> Vinyl · More options</div>
    </div>,
    document.body,
  );
}
