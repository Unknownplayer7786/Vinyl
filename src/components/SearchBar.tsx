import { useEffect, useRef, useState } from 'react';
import { Search, X, Clock, TrendingUp, Command } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { library } from '../state/library';
import { useUI } from '../state/ui';
import { suggestions } from '../lib/api';
import { debounce } from '../lib/format';

export default function SearchBar() {
  const route = useRoute();
  const ui = useUI();
  const [value, setValue] = useState(route.query.get('q') || '');
  const [sugg, setSugg] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const lib = library.getSnapshot();

  useEffect(() => { setValue(route.query.get('q') || ''); }, [route.query]);

  // Keyboard/palette navigation changes the route without an outside
  // mousedown, so the dropdown would otherwise linger over the new page.
  useEffect(() => { setOpen(false); }, [route.path]);

  const fetchSugg = useRef(debounce(async (q: string) => {
    if (!q.trim()) { setSugg([]); return; }
    const s = await suggestions(q);
    setSugg(s.slice(0, 8));
  }, 250)).current;

  useEffect(() => { fetchSugg(value); }, [value]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const submit = (q: string) => {
    if (!q.trim()) return;
    library.addSearchHistory(q.trim());
    setOpen(false);
    navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  };

  const history = lib.searchHistory.slice(0, 5);
  const showDropdown = open && (sugg.length > 0 || (!value && history.length > 0));

  return (
    <div className="search-wrap" ref={ref}>
      <Search size={17} className="search-icon" />
      <input
        id="global-search"
        className="search-input"
        // A placeholder is not an accessible name: screen readers announce it
        // inconsistently and it disappears as soon as the user types.
        aria-label="Search songs, albums and artists"
        role="searchbox"
        type="search"
        placeholder="Search"
        value={value}
        onChange={(e) => { setValue(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(value); if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}
      />
      {value ? (
        <button className="search-clear icon-btn" style={{ width: 30, height: 30 }} onClick={() => { setValue(''); setSugg([]); }} aria-label="Clear"><X size={15} /></button>
      ) : (
        // On a phone there is no keyboard and the chip is hidden by `.desktop-only`,
        // which left the command palette unreachable by touch altogether. Touch
        // layouts get the same trigger as a normal icon button.
        <>
          <button
            type="button"
            className="search-kbd desktop-only"
            onClick={() => ui.setCommandOpen(true)}
            aria-label="Open command palette"
            title="Quick command palette (Ctrl+K / ⌘K)"
          >
            <Command size={12} strokeWidth={2.2} aria-hidden="true" /><span>K</span>
          </button>
          <button
            type="button"
            className="icon-btn search-cmd-mobile mobile-only"
            onClick={() => ui.setCommandOpen(true)}
            aria-label="Open command palette"
            title="Command palette"
          >
            <Command size={16} />
          </button>
        </>
      )}
      {showDropdown && (
        <div className="suggestions">
          {!value && history.map((h) => (
            <button key={h} className="suggestion" onClick={() => submit(h)}><Clock size={15} /> {h}</button>
          ))}
          {sugg.map((s) => (
            <button key={s} className="suggestion" onClick={() => submit(s)}><TrendingUp size={15} /> {s}</button>
          ))}
        </div>
      )}
    </div>
  );
}
