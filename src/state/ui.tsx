import React, { createContext, useContext, useState } from 'react';
import type { Track } from '../lib/types';

interface UIState {
  fullPlayerOpen: boolean;
  setFullPlayerOpen: (v: boolean) => void;
  queueOpen: boolean;
  setQueueOpen: (v: boolean) => void;
  addToPlaylistTrack: Track | null;
  setAddToPlaylistTrack: (t: Track | null) => void;
  playlistEditorId: string | null;
  setPlaylistEditorId: (id: string | null) => void;
  playerTab: 'lyrics' | 'queue' | 'eq';
  setPlayerTab: (t: 'lyrics' | 'queue' | 'eq') => void;
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;
  importModalOpen: boolean;
  setImportModalOpen: (v: boolean) => void;
  listenRoomOpen: boolean;
  setListenRoomOpen: (v: boolean) => void;
  streamInfoOpen: boolean;
  setStreamInfoOpen: (v: boolean) => void;
}

const Ctx = createContext<UIState | null>(null);

export function UIProvider({ children }: { children: React.ReactNode }) {
  const [fullPlayerOpen, setFullPlayerOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<Track | null>(null);
  const [playlistEditorId, setPlaylistEditorId] = useState<string | null>(null);
  const [playerTab, setPlayerTab] = useState<'lyrics' | 'queue' | 'eq'>('queue');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [listenRoomOpen, setListenRoomOpen] = useState(false);
  const [streamInfoOpen, setStreamInfoOpen] = useState(false);
  const value = {
    fullPlayerOpen, setFullPlayerOpen,
    queueOpen, setQueueOpen,
    addToPlaylistTrack, setAddToPlaylistTrack,
    playlistEditorId, setPlaylistEditorId,
    playerTab, setPlayerTab,
    sidebarOpen, setSidebarOpen,
    commandOpen, setCommandOpen,
    importModalOpen, setImportModalOpen,
    listenRoomOpen, setListenRoomOpen,
    streamInfoOpen, setStreamInfoOpen,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUI(): UIState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUI outside provider');
  return v;
}
