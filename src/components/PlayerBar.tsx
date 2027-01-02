import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Heart, ListMusic, Volume2, VolumeX, Mic2, Loader2, PictureInPicture2, Users } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { library, useLibrarySelector } from '../state/library';
import { useUI } from '../state/ui';
import { formatTime } from '../lib/format';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { toggleMiniPlayer, useMiniPlayer } from '../lib/pip';
import { useListenRoom } from '../lib/listenTogether';
import Artwork from './Artwork';
import WaveformBar from './WaveformBar';

export default function PlayerBar() {
  const snap = usePlayer();
  const showSpin = useDelayedFlag(!!snap.loading, 300);
  const ui = useUI();
  const room = useListenRoom();
  const mini = useMiniPlayer();
  const t = snap.current;
  const liked = useLibrarySelector((s) => !!t && s.liked.includes(t.id));
  const showCodecInfo = useLibrarySelector((s) => s.settings.showCodecInfo);
  const RepeatIcon = snap.repeat === 'one' ? Repeat1 : Repeat;
  const dur = snap.duration || t?.duration || 0;
  const pct = dur > 0 ? Math.min(100, (snap.time / dur) * 100) : 0;
  return (
    <div className="player-bar glass" data-ctx-track-id={t?.id || ''}>
      <div className="pb-mobile-progress" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
      {/* V-19: the open-player action is a real <button> with an accessible
          name — a clickable div was invisible to Tab, Enter/Space and screen
          readers. Like stays a SIBLING (never a button inside a button). */}
      <div className="pb-left">
        <button
          type="button"
          className="pb-open"
          onClick={() => t && ui.setFullPlayerOpen(true)}
          aria-label={t ? `Open now playing — ${t.title} by ${t.artist}` : 'Nothing playing — open now playing'}
        >
          {t ? <Artwork className="pb-art" track={t} /> : <div className="pb-art" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><img src="./vinyl.svg" width={30} alt="" /></div>}
          <div className="pb-meta">
            <div className="pb-title">{t ? t.title : 'Nothing playing'}</div>
            <div className="pb-artist">{t ? t.artist : 'Pick a song to start'}</div>
          </div>
        </button>
        {t && <button className={`icon-btn ${liked ? 'liked' : ''} desktop-only`} onClick={(e) => { e.stopPropagation(); library.toggleLike(t.id, t); }} aria-label="Like" aria-pressed={liked}><Heart size={17} fill={liked ? 'currentColor' : 'none'} /></button>}
      </div>
      <div className="pb-center">
        <div className="pb-controls">
          <button className={`icon-btn ${snap.shuffle ? 'active' : ''}`} onClick={() => player.setShuffle(!snap.shuffle)} aria-label="Shuffle"><Shuffle size={17} /></button>
          <button className="icon-btn" onClick={() => player.prev()} aria-label="Previous"><SkipBack size={19} fill="currentColor" /></button>
          <button className="play-btn" onClick={() => player.toggle()} aria-label={snap.playing ? 'Pause' : 'Play'}>
            <span className="play-icon-stack" aria-hidden="true"><Play size={20} fill="currentColor" className={`play-ic${!snap.playing && !showSpin ? ' on' : ''}`} style={{ marginLeft: 2 }} /><Pause size={20} fill="currentColor" className={`play-ic${snap.playing && !showSpin ? ' on' : ''}`} />{showSpin ? <Loader2 size={20} className="vinyl-spin play-ic on" /> : null}</span>
          </button>
          <button className="icon-btn" onClick={() => player.next()} aria-label="Next"><SkipForward size={19} fill="currentColor" /></button>
          <button className={`icon-btn ${snap.repeat !== 'off' ? 'active' : ''}`} onClick={() => player.setRepeat(snap.repeat === 'off' ? 'all' : snap.repeat === 'all' ? 'one' : 'off')} aria-label="Repeat"><RepeatIcon size={17} /></button>
        </div>
        <div className="pb-progress">
          <span className="time">{formatTime(snap.time)}</span>
          <WaveformBar
            track={t}
            pct={pct}
            bufferedPct={dur > 0 ? Math.min(100, ((snap.time + (snap.bufferedAhead || 0)) / dur) * 100) : 0}
            duration={dur}
            sbSegments={snap.sbSegments}
          >
            <input className="progress-range" style={{ ['--pct' as any]: pct }} type="range" min={0} max={dur} step={0.1} value={snap.time} onChange={(e) => player.seek(Number(e.target.value))} disabled={!t} aria-label="Seek" />
          </WaveformBar>
          <span className="time">{formatTime(snap.duration || t?.duration || 0)}</span>
        </div>
      </div>
      <div className="pb-right">
        {showCodecInfo && snap.codec && (
          <button
            type="button"
            className={`badge desktop-only ${/flac|lossless/i.test(snap.codec) ? 'lossless' : ''}`}
            title="Source — tap for stream info"
            aria-label={`Stream info: ${snap.codec}`}
            onClick={() => ui.setStreamInfoOpen(true)}
          >{snap.codec}</button>
        )}
        <button
          className={`icon-btn desktop-only ${room.active ? 'active' : ''}`}
          onClick={() => ui.setListenRoomOpen(true)}
          aria-label="Listen Together"
          title={room.active ? `Listen Together · Room ${room.code}` : 'Listen Together'}
        >
          <Users size={17} />
        </button>
        <button
          className={`icon-btn ${mini.open ? 'active' : ''}`}
          onClick={() => { void toggleMiniPlayer(); }}
          aria-label="Mini player"
          title="Mini-Player (PiP)"
        >
          <PictureInPicture2 size={17} />
        </button>
        <button className="icon-btn desktop-only" onClick={() => { ui.setFullPlayerOpen(true); ui.setPlayerTab('lyrics'); }} aria-label="Lyrics"><Mic2 size={17} /></button>
        <button className={`icon-btn ${ui.queueOpen ? 'active' : ''}`} onClick={() => ui.setQueueOpen(!ui.queueOpen)} aria-label="Queue"><ListMusic size={18} /></button>
        <div className="volume-wrap desktop-only">
          <button className="icon-btn" onClick={() => player.toggleMute()} aria-label="Mute">{snap.muted || snap.volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          <input className="volume-range" style={{ ['--pct' as any]: (snap.muted ? 0 : snap.volume) * 100 }} type="range" min={0} max={1} step={0.01} value={snap.muted ? 0 : snap.volume} onChange={(e) => player.setVolume(Number(e.target.value))} aria-label="Volume" />
        </div>
      </div>
      {/* Mobile: the centre cluster (shuffle / prev / play / next / repeat) is
          hidden, so the essential transport lives here — Play, Next and the
          opened queue — and the bar keeps exactly one control group. */}
      <div className="pb-mobile-controls">
        <button className="play-btn pb-mobile-play" onClick={() => player.toggle()} aria-label={snap.playing ? 'Pause' : 'Play'} aria-busy={snap.loading}>
          <span className="play-icon-stack" aria-hidden="true"><Play size={20} fill="currentColor" className={`play-ic${!snap.playing && !showSpin ? ' on' : ''}`} style={{ marginLeft: 2 }} /><Pause size={20} fill="currentColor" className={`play-ic${snap.playing && !showSpin ? ' on' : ''}`} />{showSpin ? <Loader2 size={20} className="vinyl-spin play-ic on" /> : null}</span>
        </button>
        <button className="icon-btn" onClick={() => player.next()} aria-label="Next"><SkipForward size={20} fill="currentColor" /></button>
      </div>
    </div>
  );
}
