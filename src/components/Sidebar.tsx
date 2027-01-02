import { Home, Search, Library, BarChart3, Settings, Plus, ListMusic, HardDrive, Download, History, Info, Sparkles, UserCheck, Server, Users, Heart } from 'lucide-react';
import { useLibrarySelector } from '../state/library';
import { useAccount } from '../state/account';
import { useRoute, navigate } from '../state/router';
import { useUI } from '../state/ui';
import { useListenRoom } from '../lib/listenTogether';
import ArtImg from './ArtImg';

export default function Sidebar() {
  const acc = useAccount();
  const route = useRoute();
  const ui = useUI();
  const room = useListenRoom();
  // Slice subscriptions: a history flush (every ~10s of playback) must not
  // repaint the whole sidebar — only the counts/arrays below trigger it.
  const hasExternalSync = useLibrarySelector((s) => Boolean(s.settings.lastfmUsername?.trim() || s.settings.listenbrainzUsername?.trim()));
  const unseenDrops = useLibrarySelector((s) => s.drops.reduce((n, d) => n + (d.seen ? 0 : 1), 0));
  const likedCount = useLibrarySelector((s) => s.liked.length);
  const playlists = useLibrarySelector((s) => s.playlists);
  const tracks = useLibrarySelector((s) => s.tracks);
  const accountSynced = Boolean(acc.token || hasExternalSync);

  const items = [
    { path: '/', label: 'Home', icon: Home },
    { path: '/search', label: 'Search', icon: Search },
    { path: '/foryou', label: 'For You', icon: Sparkles },
    { path: '/account', label: 'Account', icon: UserCheck },
    { path: '/library', label: 'Library', icon: Library },
    { path: '/stats', label: 'Stats', icon: BarChart3 },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];
  const active = (p: string) => route.path === p || (p !== '/' && route.path.startsWith(p));
  const go = (p: string) => { navigate(p); ui.setSidebarOpen(false); };
  return (
    <aside className={`sidebar ${ui.sidebarOpen ? 'open' : ''}`}>
      <div className="sb-panel sb-top">
      <div className="sidebar-logo">
        <img src="./vinyl.svg" alt="Vinyl" />
        <span className="name">Vinyl</span>
      </div>
      <nav className="sidebar-nav">
        {items.map((it) => (
          <button key={it.path} className={`nav-item ${active(it.path) ? 'active' : ''}`} onClick={() => go(it.path)}>
            <it.icon size={19} /> {it.label}
            {it.path === '/foryou' && unseenDrops > 0 && <span className="nav-badge">{unseenDrops}</span>}
            {it.path === '/account' && accountSynced && <span className="nav-badge">Synced</span>}
          </button>
        ))}
        <button
          className={`nav-item ${room.active ? 'active' : ''}`}
          onClick={() => { ui.setSidebarOpen(false); ui.setListenRoomOpen(true); }}
        >
          <Users size={19} /> Listen Together
          {room.active && <span className="nav-badge">{room.code}</span>}
        </button>
      </nav>
      </div>
      <div className="sb-panel sb-lib">
      <div className="sidebar-section">
        <span><Library size={20} /> Your Library</span>
        <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => ui.setPlaylistEditorId('new')} aria-label="New playlist"><Plus size={16} /></button>
      </div>
      <div className="sidebar-playlists">
        <button className="sidebar-pl" onClick={() => go('/library?tab=liked')}>
          <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', flex: 'none' }}><Heart size={16} fill="currentColor" /></span>
          Liked songs <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--faint)' }}>{likedCount}</span>
        </button>
        {playlists.map((p) => (
          <button
            key={p.id}
            data-ctx-playlist-id={p.id}
            className={`sidebar-pl ${route.path === `/playlist/${p.id}` ? 'active' : ''}`}
            onClick={() => go(`/playlist/${encodeURIComponent(p.id)}`)}
          >
            {p.cover || p.trackIds[0] ? <ArtImg src={p.cover || tracks[p.trackIds[0]]?.thumbnail} alt="" /> : <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--surface2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><ListMusic size={16} /></span>}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
          </button>
        ))}
        <div className="sidebar-section" style={{ padding: '16px 8px 8px' }}>More</div>
        <button className="sidebar-pl" onClick={() => go('/library?tab=server')}><Server size={16} /> Media server</button>
        <button className="sidebar-pl" onClick={() => go('/local')}><HardDrive size={16} /> Local files</button>
        <button className="sidebar-pl" onClick={() => go('/downloads')}><Download size={16} /> Downloads</button>
        <button className="sidebar-pl" onClick={() => go('/history')}><History size={16} /> History</button>
        <button className="sidebar-pl" onClick={() => go('/about')}><Info size={16} /> About</button>
      </div>
      <div className="sidebar-footer">Vinyl · open source · GPLv3</div>
      </div>
    </aside>
  );
}
