import React from 'react';
import { Home, Search, Library, ListMusic, Settings } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { useUI } from '../state/ui';

export default function MobileNav() {
  const route = useRoute();
  const ui = useUI();
  const items = [
    { path: '/', label: 'Home', icon: Home },
    { path: '/search', label: 'Search', icon: Search },
    { path: '/library', label: 'Library', icon: Library },
    { path: '/queue', label: 'Queue', icon: ListMusic, action: () => ui.setQueueOpen(true) },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];
  return (
    <nav className="mobile-nav">
      {items.map((it) => (
        <button key={it.label} className={route.path === it.path ? 'active' : ''} onClick={() => it.action ? it.action() : navigate(it.path)}>
          <it.icon size={21} />
          <span>{it.label}</span>
        </button>
      ))}
    </nav>
  );
}
