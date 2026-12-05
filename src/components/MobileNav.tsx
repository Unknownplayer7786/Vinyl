import React from 'react';
import { Home, Search, Library, Sparkles, Settings } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { useLibrary } from '../state/library';

export default function MobileNav() {
  const route = useRoute();
  const lib = useLibrary();
  const unseen = lib.drops.filter((d) => !d.seen).length;
  const items = [
    { path: '/', label: 'Home', icon: Home },
    { path: '/search', label: 'Search', icon: Search },
    { path: '/foryou', label: 'For You', icon: Sparkles, badge: unseen },
    { path: '/library', label: 'Library', icon: Library },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];
  return (
    <nav className="mobile-nav">
      {items.map((it) => (
        <button key={it.label} className={route.path === it.path ? 'active' : ''} onClick={() => navigate(it.path)}>
          <span className="nav-ico">
            <span className="nav-pill" aria-hidden="true" />
            <it.icon size={20} />
            {!!it.badge && <span className="nav-badge mobile">{it.badge}</span>}
          </span>
          <span className="nav-label">{it.label}</span>
        </button>
      ))}
    </nav>
  );
}
