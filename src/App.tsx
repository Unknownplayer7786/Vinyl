import React, { useEffect, useRef, useState } from 'react';
import { useRoute, navigate } from './state/router';
import { setRouteBaseTitle, APP_TITLE } from './lib/title';
import { useSettings, library } from './state/library';
import { player, usePlayerSelector } from './player/controller';
import { useUI } from './state/ui';
import Sidebar from './components/Sidebar';
import MobileNav from './components/MobileNav';
import PlayerBar from './components/PlayerBar';
import FullPlayer from './components/FullPlayer';
import QueuePanel from './components/QueuePanel';
import Toasts from './components/Toasts';
import AddToPlaylistModal from './components/AddToPlaylistModal';
import PlaylistEditor from './components/PlaylistEditor';
import CommandPalette from './components/CommandPalette';
import PlaylistImportModal from './components/PlaylistImportModal';
import ListenTogetherModal from './components/ListenTogetherModal';
import StreamInfoSheet from './components/StreamInfoSheet';
import Radio from './pages/Radio';
import FloatingMiniPlayer from './components/FloatingMiniPlayer';
import RouteBoundary from './components/RouteBoundary';
import { isArrowKey, uiOwnsArrowKey } from './lib/shortcuts';
import { createOverlayHistory, type OverlayHistory } from './lib/overlayHistory';
import SearchBar from './components/SearchBar';
import Home from './pages/Home';
// Pages are code-split: Home is the only route that must be in the initial
// bundle. Everything else is fetched the first time it is opened and then cached,
// which keeps the first paint on a phone from parsing Settings/Stats/Downloads.
const Search = React.lazy(() => import('./pages/Search'));
const LibraryPage = React.lazy(() => import('./pages/Library'));
const PlaylistPage = React.lazy(() => import('./pages/PlaylistPage'));
const AlbumPage = React.lazy(() => import('./pages/AlbumPage'));
const ArtistPage = React.lazy(() => import('./pages/ArtistPage'));
const Stats = React.lazy(() => import('./pages/Stats'));
const Wrapped = React.lazy(() => import('./pages/Wrapped'));
const Settings = React.lazy(() => import('./pages/Settings'));
const LocalFiles = React.lazy(() => import('./pages/LocalFiles'));
const Downloads = React.lazy(() => import('./pages/Downloads'));
const History = React.lazy(() => import('./pages/History'));
const About = React.lazy(() => import('./pages/About'));
const ForYou = React.lazy(() => import('./pages/ForYou'));
const Account = React.lazy(() => import('./pages/Account'));
import { initAutoSync } from './lib/sync';
import { initCloudSync, useAccount } from './state/account';
import { initHomeFeed } from './lib/feed';
import { startListenRoom, getListenRoomSnapshot, useListenRoom } from './lib/listenTogether';
import { initAutoMiniPlayer } from './lib/pip';
import StartupSplash from './components/StartupSplash';
import GlobalContextMenu from './components/GlobalContextMenu';
import { initAdaptivePerfMonitor, syncPerfMode, deviceClass, applyDisplayModeFlag } from './lib/perf';

/**
 * Idle prefetch for the split routes.
 *
 * Code-splitting keeps the first paint small, but a cached-nav-to-uncached-route
 * should still be instant. Once the app has painted and the machine looks
 * healthy, the remaining page chunks are fetched in the background on an idle
 * callback — biggest first, a couple of seconds apart — so a real dwell on Home
 * usually means every other route is already warm. On a lite tier or a
 * data-saver connection nothing is prefetched: first paint matters more than a
 * slightly faster second page there.
 */

/**
 * Suspense fallback for split routes.
 *
 * A warm chunk resolves in one frame, so showing a spinner immediately would
 * flash it on every navigation. This waits 180 ms — long enough that cached
 * routes show nothing at all — and only then reveals a quiet spinner, so a cold
 * deep link never looks like a blank page.
 */
function RouteFallback() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setShow(true), 180);
    return () => clearTimeout(id);
  }, []);
  if (!show) return <div className="page-loading" aria-busy="true" />;
  return (
    <div className="page-loading page-loading-visible" aria-busy="true" role="status" aria-label="Loading page">
      <span className="page-loading-spinner" aria-hidden="true" />
    </div>
  );
}

const ROUTE_CHUNKS: Array<() => Promise<unknown>> = [
  () => import('./pages/Search'),
  () => import('./pages/Library'),
  () => import('./pages/PlaylistPage'),
  () => import('./pages/Settings'),
  () => import('./pages/Stats'),
  () => import('./pages/Wrapped'),
  () => import('./pages/ForYou'),
  () => import('./pages/History'),
  () => import('./pages/Downloads'),
  () => import('./pages/AlbumPage'),
  () => import('./pages/ArtistPage'),
  () => import('./pages/LocalFiles'),
  () => import('./pages/Account'),
  () => import('./pages/About'),
];

function prefetchRoutes() {
  if (typeof window === 'undefined') return;
  const conn = (navigator as never as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData) return;
  if (conn?.effectiveType && /2g/.test(conn.effectiveType)) return;
  if (document.documentElement.dataset.perf === 'lite') return;
  const idle = typeof requestIdleCallback === 'function'
    ? (cb: () => void) => requestIdleCallback(cb, { timeout: 3000 })
    : (cb: () => void) => setTimeout(cb, 1500);
  let i = 0;
  const next = () => {
    if (i >= ROUTE_CHUNKS.length) return;
    const load = ROUTE_CHUNKS[i++];
    // A failed prefetch is not an error: the route will fetch it on demand.
    load().catch(() => {});
    idle(next);
  };
  idle(next);
}
import { warmStreamHosts } from './lib/api';
import { toast } from './state/toast';
import { extractAccent } from './lib/color';
import { Menu, ChevronLeft, ChevronRight, Cloud, Users } from 'lucide-react';

const ROUTE_TITLES: Record<string, string> = {
  '/': APP_TITLE, '/home': APP_TITLE,
  '/search': 'Search · Vinyl', '/library': 'Your Library · Vinyl', '/foryou': 'For You · Vinyl',
  '/stats': 'Stats · Vinyl', '/settings': 'Settings · Vinyl', '/account': 'Account · Vinyl',
  '/radio': 'Radio · Vinyl', '/history': 'History · Vinyl', '/downloads': 'Downloads · Vinyl',
  '/local': 'Local files · Vinyl', '/about': 'About · Vinyl',
};
const ROUTE_SEG_TITLES: Record<string, string> = {
  playlist: 'Playlist · Vinyl', album: 'Album · Vinyl', artist: 'Artist · Vinyl',
};

let themeSwitchTimer = 0;
function applyTheme() {
  const s = library.getSnapshot().settings;
  const root = document.documentElement;
  const prevThemeKey = root.dataset.theme ? `${root.dataset.theme}|${root.dataset.pureBlack}|${root.style.getPropertyValue('--accent')}` : '';
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = s.theme === 'dark' || (s.theme === 'system' && systemDark);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.pureBlack = s.pureBlack && dark ? 'true' : 'false';
  root.dataset.animations = s.animations ? 'true' : 'false';
  root.dataset.blur = s.blur ? 'true' : 'false';
  root.dataset.compact = s.compact ? 'true' : 'false';
  // Capability class for the CSS budget: phones/tablets never pay for the
  // desktop effect stack, whatever the Performance setting says.
  root.dataset.cap = deviceClass() === 'desktop' ? 'full' : 'touch';
  root.style.setProperty('--accent', s.accent);
  // Suppress transitions for the swap so colors don't smear (better-motion).
  const themeKey = `${root.dataset.theme}|${root.dataset.pureBlack}|${s.accent}`;
  if (prevThemeKey && prevThemeKey !== themeKey) {
    root.classList.add('theme-switching');
    window.clearTimeout(themeSwitchTimer);
    themeSwitchTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 350);
  }
}

applyDisplayModeFlag();

export default function App() {
  const route = useRoute();
  const mainRef = useRef<HTMLElement | null>(null);
  const firstRouteRef = useRef(true);
  // Route change (better-accessibility): update the document title and move
  // focus to the new view's landmark, so keyboard/screen-reader users land
  // at the top of the new screen instead of wherever focus was left behind.
  useEffect(() => {
    const seg = route.path.split('/').filter(Boolean);
    setRouteBaseTitle(ROUTE_TITLES[route.path] ?? ROUTE_SEG_TITLES[seg[0] ?? ''] ?? APP_TITLE);
    if (firstRouteRef.current) { firstRouteRef.current = false; return; }
    const m = mainRef.current;
    if (m) { m.scrollTop = 0; m.focus({ preventScroll: true }); }
  }, [route.path]);
  const settings = useSettings();
  // Selector, not the whole snapshot: App rendered the routed page on every
  // 250ms poll tick while music played — the single biggest source of
  // main-thread churn in the app. Only a track change re-renders App now;
  // the keyboard handler reads player.getSnapshot() directly.
  const current = usePlayerSelector((s) => s.current);
  const ui = useUI();
  const acc = useAccount();
  const room = useListenRoom();
  const [dynamicAccent, setDynamicAccent] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // Hold the recession layer until the close transition has finished, so the
  // app pays for an offscreen surface only while the sheet is actually moving.
  const [sheetLayer, setSheetLayer] = useState(false);
  useEffect(() => {
    if (ui.fullPlayerOpen) { setSheetLayer(true); return; }
    if (!settings.animations) { setSheetLayer(false); return; }
    const id = setTimeout(() => setSheetLayer(false), 520);
    return () => clearTimeout(id);
  }, [ui.fullPlayerOpen, settings.animations]);

  useEffect(() => { applyTheme(); }, [settings.theme, settings.pureBlack, settings.animations, settings.blur, settings.compact, settings.accent]);
  useEffect(() => initAutoSync(), [settings.autoSync, settings.syncIntervalMinutes, settings.syncOnStart, settings.syncArtists, settings.syncPlaylists]);
  useEffect(() => initCloudSync(), []);
  useEffect(() => initHomeFeed(), []);
  // Warm the lossless / JioSaavn / Piped hosts off the critical path: the old
  // fixed 1.2s timer fired mid-initialization on phones (DNS+TLS probes for
  // every mirror at once) — idle-callback keeps it after the boot settles.
  useEffect(() => {
    let cancel: () => void;
    if (typeof window.requestIdleCallback === 'function') {
      const h = window.requestIdleCallback(() => warmStreamHosts(), { timeout: 6000 });
      cancel = () => window.cancelIdleCallback(h);
    } else {
      const h = window.setTimeout(() => warmStreamHosts(), 3000);
      cancel = () => window.clearTimeout(h);
    }
    return cancel;
  }, []);
  useEffect(() => initAutoMiniPlayer(), []);
  useEffect(() => initAdaptivePerfMonitor(settings.perfMode), []);
  useEffect(() => {
    const id = setTimeout(prefetchRoutes, 2500);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => { syncPerfMode(settings.perfMode); }, [settings.perfMode]);

  // Auto-join Listen-Together room when invited via `#/?room=XXXXXX`
  const roomParam = route.query.get('room');
  useEffect(() => {
    if (!roomParam) return;
    const clean = roomParam.trim().toUpperCase();
    if (clean.length >= 4 && getListenRoomSnapshot().code !== clean) {
      startListenRoom({ code: clean, role: 'guest' });
    }
  }, [roomParam]);

  // Sheet progress drives the backdrop recession, the scrim and the sheet
  // position from one interpolated value (also updated live while dragging).
  useEffect(() => {
    const root = document.documentElement;
    const canRegister = typeof CSS !== 'undefined' && typeof (CSS as any).registerProperty === 'function';
    root.dataset.sheetFallback = canRegister ? 'false' : 'true';
    delete root.dataset.sheetDragging;
    root.dataset.fullPlayer = ui.fullPlayerOpen ? 'true' : 'false';
    const target = ui.fullPlayerOpen ? 1 : 0;
    root.style.setProperty('--sheet-p', String(target));
    // WebKit can stall a reversing @property transition: a close followed by a
    // fast reopen left the inline style at 1 while the computed value stayed
    // at 0 — sheet visually closed, state open, invisible full-screen scrim
    // swallowing every tap (every sidebar/button click dead on macOS Safari).
    // Re-check once the .5s transition window has passed and hard-set the
    // value (transition suppressed for one flush) if it never moved; a second
    // pass covers a first snap that WebKit re-stalled while the main thread
    // was busy. Browsers whose transition is healthy see no change.
    const repair = () => {
      const now = parseFloat(getComputedStyle(root).getPropertyValue('--sheet-p'));
      if (Number.isFinite(now) && Math.abs(now - target) > 0.02) {
        root.style.transition = 'none';
        root.style.setProperty('--sheet-p', String(target));
        void document.body.offsetHeight;
        root.style.transition = '';
      }
    };
    const timers = [window.setTimeout(repair, 580), window.setTimeout(repair, 1600)];
    return () => timers.forEach((t) => clearTimeout(t));
  }, [ui.fullPlayerOpen]);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const fn = () => applyTheme();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);

  useEffect(() => {
    if (!settings.dynamicTheme || !current?.thumbnail) { setDynamicAccent(null); return; }
    let cancelled = false;
    // Same reason as the full player: decoding a cover for its accent colour is
    // not allowed to sit in the commit that a route change is waiting on.
    const run = () => {
      extractAccent(current!.thumbnail!)
        .then((c) => { if (!cancelled && c) setDynamicAccent(c); })
        .catch(() => {});
    };
    const idle = typeof requestIdleCallback === 'function'
      ? requestIdleCallback(run, { timeout: 400 })
      : setTimeout(run, 60);
    return () => {
      cancelled = true;
      if (typeof cancelIdleCallback === 'function' && typeof idle === 'number') cancelIdleCallback(idle);
      else clearTimeout(idle as ReturnType<typeof setTimeout>);
    };
  }, [current?.id, settings.dynamicTheme]);

  useEffect(() => {
    const root = document.documentElement;
    if (dynamicAccent && settings.dynamicTheme) root.style.setProperty('--accent', dynamicAccent);
    else root.style.setProperty('--accent', settings.accent);
  }, [dynamicAccent, settings.accent, settings.dynamicTheme]);

  // Keyboard shortcuts. The handler is registered once and reads live state
  // through player.getSnapshot(): re-binding on every render dropped
  // keystrokes that landed between teardown and setup.
  const liveRef = useRef({ ui });
  liveRef.current = { ui };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { ui } = liveRef.current;
      // Global Command Palette shortcut (⌘K / Ctrl+K) works even inside search inputs
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.setCommandOpen(!ui.commandOpen);
        return;
      }
      if (ui.commandOpen || ui.importModalOpen || ui.listenRoomOpen || ui.streamInfoOpen) return;

      const target = e.target as HTMLElement;
      const isRangeInput = target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range';
      const isNonTextControl =
        target.tagName === 'INPUT' &&
        ['range', 'checkbox', 'radio', 'color', 'file'].includes((target as HTMLInputElement).type);
      if ((target.tagName === 'INPUT' && !isNonTextControl) || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      if (isRangeInput && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      if (e.key === 'Enter' && target.closest('button, a, [role="button"], select, summary')) return;
      if (e.key === ' ' && target.closest('button, [role="button"], select, summary')) return;
      // Arrows belong to the platform while focus is on UI: TV browsers and
      // Steam Deck move the D-pad cursor with them, and a focused button must
      // not stop the page scrolling. The media shortcuts own the arrows only
      // when focus is on the page background.
      if (isArrowKey(e.key) && uiOwnsArrowKey(target)) return;
      switch (e.key) {
        case ' ': e.preventDefault(); player.toggle(); break;
        case 'ArrowRight': if (e.shiftKey) player.next(); else player.seek(player.getSnapshot().time + 5); break;
        case 'ArrowLeft': if (e.shiftKey) player.prev(); else player.seek(player.getSnapshot().time - 5); break;
        case 'ArrowUp': e.preventDefault(); player.setVolume(Math.min(1, player.getSnapshot().volume + 0.05)); break;
        case 'ArrowDown': e.preventDefault(); player.setVolume(Math.max(0, player.getSnapshot().volume - 0.05)); break;
        case 'n': player.next(); break;
        case 'p': player.prev(); break;
        case 's': player.setShuffle(!player.getSnapshot().shuffle); break;
        case 'r': player.setRepeat(player.getSnapshot().repeat === 'off' ? 'all' : player.getSnapshot().repeat === 'all' ? 'one' : 'off'); break;
        case 'm': player.toggleMute(); break;
        case 'l': ui.setFullPlayerOpen(true); ui.setPlayerTab('lyrics'); break;
        case 'q': ui.setQueueOpen(!ui.queueOpen); break;
        case '/': e.preventDefault(); (document.getElementById('global-search') as HTMLInputElement)?.focus(); break;
        case 'Escape': ui.setFullPlayerOpen(false); ui.setQueueOpen(false); ui.setSidebarOpen(false); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Android back-gesture / browser Back closes overlays before leaving the
  // route: the first overlay pushes one history entry, Back pops it and closes
  // the group, and an in-UI close pops our own entry so the next Back still
  // means "close". Without this, Back under the queue sheet navigated away.
  const anyOverlay =
    ui.fullPlayerOpen || ui.queueOpen || ui.sidebarOpen ||
    ui.commandOpen || ui.importModalOpen || ui.listenRoomOpen || ui.streamInfoOpen;
  const overlayHistRef = useRef<OverlayHistory | null>(null);
  if (!overlayHistRef.current) {
    overlayHistRef.current = createOverlayHistory(
      window.history,
      () => {
        ui.setFullPlayerOpen(false);
        ui.setQueueOpen(false);
        ui.setSidebarOpen(false);
        ui.setCommandOpen(false);
        ui.setImportModalOpen(false);
        ui.setListenRoomOpen(false);
      },
      (fn) => {
        window.addEventListener('popstate', fn);
        return () => window.removeEventListener('popstate', fn);
      },
    );
  }
  useEffect(() => {
    overlayHistRef.current?.onOverlayChange(anyOverlay);
  }, [anyOverlay]);
  useEffect(() => () => overlayHistRef.current?.dispose(), []);

  // drag & drop local files
  useEffect(() => {
    const onDragOver = (e: DragEvent) => { e.preventDefault(); setDragOver(true); };
    const onDragLeave = () => setDragOver(false);
    const onDrop = async (e: DragEvent) => {
      e.preventDefault(); setDragOver(false);
      if (!e.dataTransfer?.files?.length) return;
      const { importLocalFiles } = await import('./lib/metadata');
      const tracks = await importLocalFiles(e.dataTransfer.files);
      if (tracks.length) { library.addTracks(tracks); toast(`Imported ${tracks.length} local track(s)`, 'success'); player.playTracks(tracks); }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => { window.removeEventListener('dragover', onDragOver); window.removeEventListener('dragleave', onDragLeave); window.removeEventListener('drop', onDrop); };
  }, []);

  let page: React.ReactNode;
  const seg = route.path.split('/').filter(Boolean);
  if (route.path === '/' || route.path === '/home') page = <Home />;
  else if (seg[0] === 'search') page = <Search />;
  else if (seg[0] === 'library') page = <LibraryPage />;
  else if (seg[0] === 'playlist') page = <PlaylistPage id={route.params.id} />;
  else if (seg[0] === 'album') page = <AlbumPage id={route.params.id} />;
  else if (seg[0] === 'artist') page = <ArtistPage id={route.params.id} />;
  else if (seg[0] === 'radio') page = <Radio />;
  else if (seg[0] === 'stats') page = <Stats />;
  else if (seg[0] === 'wrapped') page = <Wrapped />;
  else if (seg[0] === 'settings') page = <Settings />;
  else if (seg[0] === 'local') page = <LocalFiles />;
  else if (seg[0] === 'downloads') page = <Downloads />;
  else if (seg[0] === 'history') page = <History />;
  else if (seg[0] === 'about') page = <About />;
  else if (seg[0] === 'foryou') page = <ForYou />;
  else if (seg[0] === 'account') page = <Account />;
  else page = <Home />;

  const rootTabs = ['/', '/home', '/search', '/foryou', '/library', '/settings', '/account', '/stats'];
  const pageMotion = rootTabs.includes(route.path) ? 'page-fade' : 'page-slide';

  return (
    <div className="app-shell">
        <a className="skip-link" href="#main-content" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <div className="ambient-bg" aria-hidden="true"><span /><span /><span /></div>
      <div className={`nav-layer ${sheetLayer ? 'sheet-open' : ''}`}>
      <Sidebar />
      <div className="main-col">
        <header className="topbar">
          <button className="icon-btn mobile-only" onClick={() => ui.setSidebarOpen(true)} aria-label="Menu"><Menu size={20} /></button>
          <div className="nav-arrows desktop-only">
            <button className="icon-btn" onClick={() => window.history.back()} aria-label="Back"><ChevronLeft size={20} /></button>
            <button className="icon-btn" onClick={() => window.history.forward()} aria-label="Forward"><ChevronRight size={20} /></button>
          </div>
          <SearchBar />
          <div className="topbar-right">
            <button
              type="button"
              className={`chip desktop-only ${room.active ? 'active' : ''}`}
              onClick={() => ui.setListenRoomOpen(true)}
              aria-label="Listen Together"
            >
              <Users size={14} style={{ verticalAlign: -2, marginRight: 5 }} />
              {room.active ? `Room ${room.code}` : 'Listen Together'}
            </button>
            <button className="chip desktop-only topbar-extra" onClick={() => navigate('/local')}>Local files</button>
            <button className="chip desktop-only topbar-extra" onClick={() => navigate('/stats')}>Stats</button>
            <button
              type="button"
              className={`icon-btn mobile-only cloud-topbar ${room.active ? 'active' : ''}`}
              onClick={() => ui.setListenRoomOpen(true)}
              aria-label="Listen Together"
              title={room.active ? `Room ${room.code}` : 'Listen Together'}
            >
              <Users size={19} />
              {room.active && <span className="cloud-dot" />}
            </button>
            <button className={`icon-btn cloud-topbar ${acc.token ? 'active' : ''}`} onClick={() => navigate('/account')} aria-label="Account" title={acc.token ? `Synced as ${acc.login}` : 'Account'}>
              <Cloud size={19} />
              {acc.token && <span className={`cloud-dot ${acc.status === 'error' ? 'err' : acc.status === 'syncing' ? 'busy' : ''}`} />}
            </button>
          </div>
        </header>
        <main ref={mainRef} tabIndex={-1} className="content" id="main-content">
          <div key={route.path} className={pageMotion}>
            {/* A split page shows nothing for a few hundred ms at most on a cold
                cache. Keeping the previous route's shell in place (rather than a
                spinner) means a navigation never looks like a stall. */}
            <RouteBoundary routeKey={route.path}>
              <React.Suspense fallback={<RouteFallback />}>{page}</React.Suspense>
            </RouteBoundary>
          </div>
        </main>
      </div>
      <PlayerBar />
      <MobileNav />
      {ui.sidebarOpen && <div className="sidebar-scrim mobile-only" onClick={() => ui.setSidebarOpen(false)} />}
      </div>
      <div className={`sheet-scrim ${ui.fullPlayerOpen ? 'active' : ''}`} onClick={() => ui.setFullPlayerOpen(false)} aria-hidden="true" />
      <FullPlayer />
      <QueuePanel />
      <Toasts />
      <AddToPlaylistModal />
      <PlaylistEditor />
      <CommandPalette />
      <PlaylistImportModal />
      <ListenTogetherModal />
      <StreamInfoSheet />
      <FloatingMiniPlayer />
      <GlobalContextMenu />
      <StartupSplash />
      {dragOver && <div className="drop-overlay"><div>Drop audio files to import</div></div>}
    </div>
  );
}
