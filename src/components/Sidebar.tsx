import { Home, Search, Library, BarChart3, Settings, Plus, ListMusic, HardDrive, Download, History, Info, Sparkles, Cloud, Server, Users, PictureInPicture2 } from 'lucide-react';
import { useLibrary } from '../state/library';
import { useRoute, navigate } from '../state/router';
import { useUI } from '../state/ui';
import { useListenRoom } from '../lib/listenTogether';
import { useMiniPlayer, toggleMiniPlayer } from '../lib/pip';

export default function Sidebar() {
  const lib = useLibrary();
  const route = useRoute();
  const ui = useUI();
  const room = useListenRoom();
  const mini = useMiniPlayer();
  const items = [
    { path: '/', label: 'Home', icon: Home },
    { path: '/search', label: 'Search', icon: Search },
    { path: '/foryou', label: 'For You', icon: Sparkles },
    { path: '/account', label: 'Cloud account', icon: Cloud },
    { path: '/library', label: 'Library', icon: Library },
    { path: '/stats', label: 'Stats', icon: BarChart3 },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];
  const active = (p: string) => route.path === p || (p !== '/' && route.path.startsWith(p));
  const go = (p: string) => { navigate(p); ui.setSidebarOpen(false); };
  return (
    <aside className={`sidebar ${ui.sidebarOpen ? 'open' : ''}`}>
      <div className="sidebar-logo">
        <img src="./vinyl.svg" alt="Vinyl" />
        <span className="name">Vinyl</span>
      </div>
      <nav className="sidebar-nav">
        {items.map((it) => (
          <button key={it.path} className={`nav-item ${active(it.path) ? 'active' : ''}`} onClick={() => go(it.path)}>
            <it.icon size={19} /> {it.label}
            {it.path === '/foryou' && lib.drops.some((d) => !d.seen) && <span className="nav-badge">{lib.drops.filter((d) => !d.seen).length}</span>}
          </button>
        ))}
        <button
          className={`nav-item ${room.active ? 'active' : ''}`}
          onClick={() => { ui.setSidebarOpen(false); ui.setListenRoomOpen(true); }}
        >
          <Users size={19} /> Listen Together
          {room.active && <span className="nav-badge">{room.code}</span>}
        </button>
        <button
          className={`nav-item ${mini.open ? 'active' : ''}`}
          onClick={() => { ui.setSidebarOpen(false); void toggleMiniPlayer(); }}
        >
          <PictureInPicture2 size={19} /> Mini-Player
          {mini.open && <span className="nav-badge">On</span>}
        </button>
      </nav>
      <div className="sidebar-section">
        <span>Playlists</span>
        <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => ui.setPlaylistEditorId('new')} aria-label="New playlist"><Plus size={16} /></button>
      </div>
      <div className="sidebar-playlists">
        <button className="sidebar-pl" onClick={() => go('/library?tab=liked')}>
          <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}>♥</span>
          Liked songs <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--faint)' }}>{lib.liked.length}</span>
        </button>
        {lib.playlists.map((p) => (
          <button key={p.id} className={`sidebar-pl ${route.path === `/playlist/${p.id}` ? 'active' : ''}`} onClick={() => go(`/playlist/${encodeURIComponent(p.id)}`)}>
            {p.cover || p.trackIds[0] ? <img src={p.cover || lib.tracks[p.trackIds[0]]?.thumbnail || './vinyl.svg'} alt="" /> : <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--surface2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><ListMusic size={16} /></span>}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
          </button>
        ))}
        <div className="sidebar-section" style={{ padding: '14px 8px 6px' }}>More</div>
        <button className="sidebar-pl" onClick={() => go('/library?tab=server')}><Server size={16} /> Media server</button>
        <button className="sidebar-pl" onClick={() => go('/local')}><HardDrive size={16} /> Local files</button>
        <button className="sidebar-pl" onClick={() => go('/downloads')}><Download size={16} /> Downloads</button>
        <button className="sidebar-pl" onClick={() => go('/history')}><History size={16} /> History</button>
        <button className="sidebar-pl" onClick={() => go('/about')}><Info size={16} /> About</button>
      </div>
      <div className="sidebar-footer">Vinyl · open source · GPLv3</div>
    </aside>
  );
}
