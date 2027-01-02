import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle, RefreshCw, Palette, SlidersHorizontal, Globe, Mic2, Network, Plug, Database, Trash2, Download, Upload, RotateCcw, Shield, Info, Sparkles, Radio, Cloud, Server, CheckCircle2, AlertCircle, Package } from 'lucide-react';
import { useAccount } from '../state/account';
import { syncNow, requestSyncNotifications } from '../lib/sync';
import { refreshSuggestions } from '../lib/recommend';
import { formatRelative } from '../lib/format';
import { useLibrary } from '../state/library';
import { useSettings, library } from '../state/library';
import { Button } from '../components/ui/button';

/** Built-in accent presets (ported from LastWave's AccentPresetGrid). */
const ACCENT_PRESETS: ReadonlyArray<readonly [string, string]> = [
  ['Crimson', '#E03030'], ['Violet', '#7C4DFF'], ['Ocean', '#2196C6'], ['Sage', '#6B9E6B'],
  ['Amber', '#E0A030'], ['Rose', '#E0507A'], ['Vanilla Gold', '#D9BD82'],
];
import { player } from '../player/controller';
import { COUNTRIES, SB_CATEGORIES } from '../lib/defaults';
import { downloadBackup, inspectBackup, clearFiles, storageEstimate, idbHealthy } from '../lib/storage';
import { clearApiCache } from '../lib/api';
import { clearLyricsCache } from '../lib/lyrics';
import { clearSbCache } from '../lib/sponsorblock';
import { testMediaServer, type ServerStatus } from '../lib/mediaserver';
import { networkMonitor, useNetworkQuality, useMirrorHealth } from '../lib/network';
import { refreshMirrorHealth } from '../lib/api';
import { getEffectivePerfTier } from '../lib/perf';
import { AUTOEQ_PROFILES } from '../lib/autoeq';
import { authenticateLastFm } from '../lib/scrobble';
import { toast } from '../state/toast';
import { navigate } from '../state/router';
import { fetchSourcePacks, patchFromPack, type SourcePack } from '../lib/sourcePacks';
import type { MediaServerKind, PerfMode, ThemeMode } from '../lib/types';

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="switch"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span className="slider" /></label>;
}
function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={`info-tip ${open ? 'open' : ''}`}>
      <button
        type="button"
        className="info-tip-btn"
        aria-label={open ? 'Hide explanation' : 'What does this do?'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
      >
        <HelpCircle size={13} />
      </button>
      {open && <span className="info-tip-body" role="tooltip">{text}</span>}
    </span>
  );
}

function Row({ label, desc, info, children }: { label: string; desc?: string; info?: string; children: React.ReactNode }) {
  // Every control in a row inherits the row's label as its accessible name, so a
  // screen reader hears "Taste memory, slider" instead of "slider". Done at the
  // row level because a slider/colour swatch has nowhere to put a <label>.
  const named = React.Children.map(children, (child) => {
    if (!React.isValidElement(child)) return child;
    const el = child as React.ReactElement<Record<string, unknown>>;
    const type = el.type as unknown;
    const isControl = typeof type === 'string' && ['input', 'select', 'textarea'].includes(type);
    if (!isControl || el.props['aria-label']) return child;
    return React.cloneElement(el, { 'aria-label': label });
  });
  return (
    <div className="setting-row">
      <div>
        <div className="setting-label">{label}{info && <InfoTip text={info} />}</div>
        {desc && <div className="setting-desc">{desc}</div>}
      </div>
      <div className="setting-control">{named}</div>
    </div>
  );
}
function Range({ value, min, max, step, onChange, suffix, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; suffix?: string; label?: string }) {
  return (
    <div className="range-with-value">
      <input
        type="range" min={min} max={max} step={step} value={value}
        aria-label={label} aria-valuetext={`${value}${suffix || ''}`}
        onChange={(e) => onChange(Number(e.target.value))} style={{ width: 140 }}
      />
      <span>{value}{suffix}</span>
    </div>
  );
}

export default function Settings() {
  const [sourcePacks, setSourcePacks] = useState<SourcePack[]>([]);
  const [packState, setPackState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [appliedPack, setAppliedPack] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetchSourcePacks().then((packs) => {
      if (cancelled) return;
      setSourcePacks(packs);
      setPackState(packs.length ? 'ready' : 'unavailable');
    });
    return () => { cancelled = true; };
  }, []);
  const s = useSettings();
  const lib = useLibrary();
  const acc = useAccount();
  const net = useNetworkQuality();
  const mirrors = useMirrorHealth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [usage, setUsage] = useState(0);
  const [srvTesting, setSrvTesting] = useState(false);
  const [srvStatus, setSrvStatus] = useState<ServerStatus | null>(null);
  const [lfmPassword, setLfmPassword] = useState('');
  const [lfmBusy, setLfmBusy] = useState(false);
  React.useEffect(() => { storageEstimate().then((e) => setUsage(e.usage)); }, []);
  const [durable, setDurable] = React.useState<boolean | null>(null);
  React.useEffect(() => { setDurable(idbHealthy()); }, []);
  const set = library.updateSettings.bind(library);
  const connectLastFm = async () => {
    setLfmBusy(true);
    try {
      const sess = await authenticateLastFm(s.lastfmUsername, lfmPassword, s.lastfmApiKey, s.lastfmApiSecret);
      set({ lastfmSessionKey: sess.key, lastfmUsername: sess.name, lastfmEnabled: true });
      setLfmPassword('');
      toast(`Connected to Last.fm as ${sess.name}`, 'success');
    } catch (e: any) {
      toast(e?.message || 'Last.fm authentication failed', 'error');
    } finally {
      setLfmBusy(false);
    }
  };
  const setServer = (patch: Partial<typeof s.mediaServer>) => {
    setSrvStatus(null);
    set({ mediaServer: { ...s.mediaServer, ...patch } });
  };
  const runServerTest = async () => {
    setSrvTesting(true);
    setSrvStatus(null);
    const res = await testMediaServer({ ...s.mediaServer, enabled: true });
    setSrvTesting(false);
    setSrvStatus(res);
    if (res.ok) {
      set({ mediaServer: { ...s.mediaServer, enabled: true } });
      toast(`Connected to ${res.serverName}${res.version ? ` (${res.version})` : ''}`, 'success');
    } else {
      toast(res.error || 'Could not reach server', 'error');
    }
  };

  /**
   * Restoring replaces the library, so the user is told what the file holds
   * before it lands — and an invalid file is refused outright instead of being
   * half-applied over a library that was fine.
   */
  const importBackup = async (file: File) => {
    try {
      const text = await file.text();
      const preview = inspectBackup(text);
      const lines = [
        `${preview.tracks} tracks`,
        `${preview.playlists} playlists`,
        `${preview.liked} liked`,
        `${preview.history} plays`,
      ];
      if (preview.skipped) lines.push(`${preview.skipped} unusable entries skipped`);
      if (preview.warnings.length) lines.push(preview.warnings.join(' '));
      const ok = confirm(`Restore this backup?\n\n${lines.join(' · ')}\n\nThis replaces your current library on this device.`);
      if (!ok) return;
      library.importBackup(preview.data);
      toast(`Backup restored — ${preview.tracks} tracks, ${preview.playlists} playlists`, 'success');
    } catch (e: any) { toast(e?.message || 'Invalid backup', 'error'); }
  };

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-header"><div><h1 className="page-title">Settings</h1><div className="page-sub">Everything is stored locally in your browser.</div></div></div>

      <div className="settings-section">
        <h3><Cloud size={17} /> Cloud account</h3>
        <Row label="Sync across devices" desc={acc.token ? `Connected as ${acc.login} — your library syncs to a private GitHub repo (free forever).` : 'Connect your GitHub account to sync your taste profile, playlists and history anywhere — free, no third-party cloud.'}>
          <Button variant="secondary" size="sm" onClick={() => navigate('/account')}>{acc.token ? 'Manage' : 'Connect'}</Button>
        </Row>
      </div>

      <div className="settings-section">
        <h3><Palette size={17} /> Appearance</h3>
        <Row label="Theme"><select className="select" value={s.theme} onChange={(e) => set({ theme: e.target.value as ThemeMode })}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></Row>
        <Row label="Accent color" info="Pick freely, roll a random color, or tap a preset — saved accents stay one tap away. Picking any color switches Adaptive accents (next row) off; tap Adaptive to return to the normal adaptive look.">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <input type="color" aria-label="Accent color" className="color-input" value={s.accent.startsWith('#') ? s.accent : '#1ed760'} onChange={(e) => set({ accent: e.target.value, dynamicTheme: false })} />
              <Button variant="secondary" size="sm" title="Roll a random accent" onClick={() => {
                const h = Math.floor(Math.random() * 360);
                const sat = 58 + Math.random() * 36;
                const light = 38 + Math.random() * 28;
                const a = sat / 100, l = light / 100;
                const k = (n: number) => (n + h / 30) % 12;
                const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
                const to2 = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x))).toString(16).padStart(2, '0');
                set({ accent: `#${to2(f(0))}${to2(f(8))}${to2(f(4))}`, dynamicTheme: false });
              }}>Roll</Button>
              <Button variant="secondary" size="sm" title="Save the current accent" onClick={() => {
                const cur = (s.accent.startsWith('#') ? s.accent : '#1ed760').toLowerCase();
                if (s.accentPresets.some((p) => p.hex.toLowerCase() === cur)) return;
                set({ accentPresets: [...s.accentPresets, { name: `Accent ${s.accentPresets.length + 1}`, hex: cur }] });
              }}>Save</Button>
              <Button variant="secondary" size="sm"
                title="Return to the normal adaptive accents — the accent follows the now-playing artwork"
                onClick={() => set({ accent: '#1ed760', dynamicTheme: true })}
                style={s.dynamicTheme ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
              >Adaptive</Button>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {ACCENT_PRESETS.map(([name, hex]) => (
                <button key={hex} title={name} onClick={() => set({ accent: hex, dynamicTheme: false })}
                  style={{ width: 26, height: 26, borderRadius: '50%', background: hex, cursor: 'pointer', border: s.accent.toLowerCase() === hex ? '2px solid var(--fg, #fff)' : '2px solid transparent', outline: '1px solid rgba(128,128,128,.45)' }} />
              ))}
              {s.accentPresets.map((p, i) => (
                <span key={p.hex + i} title={`${p.name} — ${p.hex}`} onClick={() => set({ accent: p.hex, dynamicTheme: false })}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, padding: '2px 4px 2px 6px', borderRadius: 10, cursor: 'pointer', background: p.hex, color: '#fff', textShadow: '0 1px 2px rgba(0,0,0,.55)' }}>
                  {p.name}
                  <button aria-label={`Delete ${p.name}`} onClick={(e) => { e.stopPropagation(); set({ accentPresets: s.accentPresets.filter((_, j) => j !== i) }); }}
                    style={{ background: 'transparent', border: 0, color: '#fff', cursor: 'pointer', fontSize: 13, lineHeight: 1, minWidth: 24, minHeight: 24, padding: 0 }}>×</button>
                </span>
              ))}
            </div>
          </div>
        </Row>
        <Row
          label="Adaptive accents"
          info="Vinyl's normal look: the accent (and the full-player theme) follow the now-playing artwork. Choosing any fixed color above flips this off — flip it back on, or tap Adaptive above, to revert."
        >
          <Toggle checked={s.dynamicTheme} onChange={(v) => set({ dynamicTheme: v })} />
        </Row>
        <Row label="Pure black"><Toggle checked={s.pureBlack} onChange={(v) => set({ pureBlack: v })} /></Row>
        <Row label="Animations"><Toggle checked={s.animations} onChange={(v) => set({ animations: v })} /></Row>
        <Row label="Blur / glass effects" info="Frosted panels. Costs GPU time on weak devices — Lite tier turns it off automatically."><Toggle checked={s.blur} onChange={(v) => set({ blur: v })} /></Row>
        <Row label="Compact mode"><Toggle checked={s.compact} onChange={(v) => set({ compact: v })} /></Row>
        <Row label="Turntable in fullscreen" info="Shows the interactive spinning turntable and tonearm instead of the cover art."><Toggle checked={s.vinylMode} onChange={(v) => set({ vinylMode: v })} /></Row>
        <Row label="Spinning vinyl hero on Home" info="Shows the rotating vinyl sleeve block at the top of Home. Off by default — Home opens with a compact greeting header instead."><Toggle checked={s.showHomeVinyl} onChange={(v) => set({ showHomeVinyl: v })} /></Row>
        <Row label="Codec badge" info="Shows the active source (FLAC · JioSaavn · Piped · YT Music) next to the title."><Toggle checked={s.showCodecInfo} onChange={(v) => set({ showCodecInfo: v })} /></Row>
        <Row label="Swipe to change song"><Toggle checked={s.swipeToSong} onChange={(v) => set({ swipeToSong: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><SlidersHorizontal size={17} /> Playback</h3>
        <Row label="Lossless FLAC" info="The source order is always FLAC → JioSaavn → Piped/Invidious → YT Music. Turning this on starts every song at FLAC. Built-in FLAC sources (no setup needed): GDStudio/NetEase (full commercial catalogue, br=999 verified), the Internet Archive (live tapes, bootlegs, netlabels), Wikimedia Commons (public-domain recordings), and Instable/Qobuz hi-res when a custom proxy is set below — plus community lossless mirrors you can add in Network & sources. Coverage varies by song and source, and the codec badge only claims FLAC when the file itself was verified (otherwise it shows the honest format it was served). Every source — built-in or added below — is listed in the connection panel above and re-checked the moment the list changes.">
          <Toggle
            checked={s.preferLossless && !s.lowDataMode}
            onChange={(v) => {
              if (v) networkMonitor.clearPenalty();
              set(v ? { preferLossless: true, lowDataMode: false } : { preferLossless: false });
            }}
          />
        </Row>
        <Row label="Show buzz rail (Agent Reach)" info="Optional Home rail of viral song posts buzzing on TikTok, Reddit, X and YouTube, fetched from Agent Reach Cloud with your own API key below. The key is stored only in this browser (like instance URLs) and sent only to agent-reach.ai. Native searches cost $0.005 per platform per refresh (about 2¢; results are cached for an hour). Off by default, and the rail stays hidden until a key is set and the endpoint answers.">
          <Toggle checked={s.buzzEnabled} onChange={(v) => set({ buzzEnabled: v })} />
        </Row>
        <div className="form-field"><label>Agent Reach API key (for the buzz rail)</label><input aria-label="Agent Reach API key" className="input" type="password" autoComplete="off" placeholder="Paste key from agent-reach.ai/settings/apikeys" value={s.agentReachKey} onChange={(e) => set({ agentReachKey: e.target.value })} /></div>
        <Row label="Adaptive network quality" info={`When ON, a weak link or a buffer dip drops the next song to JioSaavn and goes back to FLAC when speed recovers. When OFF, Vinyl only leaves FLAC if that song is not in the lossless catalogue — never because of speed. Now: ${net.reason}`}>
          <Toggle checked={s.adaptiveQuality} onChange={(v) => set({ adaptiveQuality: v })} />
        </Row>
        <Row label="FLAC tier" info="CD Lossless (16-bit / 44.1 kHz) starts fastest and is audibly identical to the original master. Hi-Res Max (24-bit / up to 192 kHz) is the largest file and buffers the most. Tiers are only offered when a mirror reports that format for the song — this is not a guarantee that every song has a mirror.">
          <select className="select" value={s.losslessQuality} onChange={(e) => set({ losslessQuality: e.target.value as 'lossless' | 'hires' })}>
            <option value="lossless">CD Lossless (16-bit / 44.1 kHz · Zero-buffer)</option>
            <option value="hires">Hi-Res Max (24-bit / up to 192 kHz)</option>
          </select>
        </Row>
        <Row label="AutoEQ headphone profile" info="Harman-target compensation with clipping-safe headroom, applied in the audio graph.">
          <select className="select" value={s.autoEqProfile || 'none'} onChange={(e) => set({ autoEqProfile: e.target.value })}>
            {AUTOEQ_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Row>
        <Row label="Low data mode" info="Skips FLAC and prefers compact streams (~96–128 kbps) to save mobile data.">
          <Toggle checked={s.lowDataMode} onChange={(v) => set({ lowDataMode: v })} />
        </Row>
        <Row label="Crossfade"><Range label="Crossfade" value={s.crossfade} min={0} max={12} step={1} onChange={(v) => set({ crossfade: v })} suffix="s" /></Row>
        <Row label="Gapless playback"><Toggle checked={s.gapless} onChange={(v) => set({ gapless: v })} /></Row>
        <Row label="Automix" info="Keeps the queue going with related tracks when it would otherwise end."><Toggle checked={s.automix} onChange={(v) => set({ automix: v })} /></Row>
        <Row label="Loudness normalization" info="Measures each song's real level and glides the gain toward -14 LUFS (capped at +6 dB), with a safety limiter on top."><Toggle checked={s.normalize} onChange={(v) => set({ normalize: v })} /></Row>
        <Row label="Loudness mode" info="Track re-measures every song and never starts louder than unity. Album keeps the gain across consecutive tracks of one album, so quiet interludes stay quiet.">
          <select className="select" value={s.loudnessMode} onChange={(e) => set({ loudnessMode: e.target.value as 'track' | 'album' })} disabled={!s.normalize}>
            <option value="track">Track — measure each song</option>
            <option value="album">Album — hold gain across one album</option>
          </select>
        </Row>
        <Row label="Prefetch next track" info="Resolves and buffers the next song while the current one plays, so gapless switches do not stall."><Toggle checked={s.prefetch} onChange={(v) => set({ prefetch: v })} /></Row>
        <Row label="Auto mini-player when minimized" info="Floats the mini-player / Picture-in-Picture when the tab goes to the background, and closes it again when you close the OS window.">
          <Toggle checked={s.autoMiniPlayer} onChange={(v) => set({ autoMiniPlayer: v })} />
        </Row>
        <Row label="Device performance" info={`Auto picks a tier from the hardware. Now: ${getEffectivePerfTier()}.`}>
          <select className="select" value={s.perfMode} onChange={(e) => set({ perfMode: e.target.value as PerfMode })}>
            <option value="auto">Auto (recommended)</option>
            <option value="high">High — full effects</option>
            <option value="balanced">Balanced</option>
            <option value="lite">Lite — weakest devices</option>
          </select>
        </Row>
        <Row label="Default volume"><Range label="Default volume" value={Math.round(s.volume * 100)} min={0} max={100} step={1} onChange={(v) => { set({ volume: v / 100 }); player.setVolume(v / 100); }} suffix="%" /></Row>
        <Row label="Tempo"><Range label="Tempo" value={s.tempo} min={0.5} max={1.5} step={0.01} onChange={(v) => set({ tempo: v })} suffix="×" /></Row>
        <Row label="Pitch"><Range label="Pitch" value={s.pitch} min={0.5} max={1.5} step={0.01} onChange={(v) => set({ pitch: v })} suffix="×" /></Row>
        <Row label="Preserve pitch on tempo change"><Toggle checked={s.preservesPitch} onChange={(v) => set({ preservesPitch: v })} /></Row>
        <div className="setting-desc" style={{ marginTop: 10 }}>The 5-band equalizer and sleep timer live in the player's “Audio lab” tab.</div>
      </div>

      <div className="settings-section">
        <h3><Globe size={17} /> Content</h3>
        <Row label="Country / region"><select className="select" value={s.country} onChange={(e) => set({ country: e.target.value })}>{COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Row>
        <Row label="Hide explicit content" info="Filters explicit tracks out of search and mixes."><Toggle checked={s.hideExplicit} onChange={(v) => set({ hideExplicit: v })} /></Row>
        <Row label="Safe search"><Toggle checked={s.safeSearch} onChange={(v) => set({ safeSearch: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><Sparkles size={17} /> Personalization</h3>
        <Row label="Taste mapping" info="Learns artists, genres, energy and listening habits locally. Nothing leaves this device."><Toggle checked={s.personalization} onChange={(v) => { set({ personalization: v }); if (v) refreshSuggestions(); }} /></Row>
        <Row label="Don't count this session" info="Plays, skips and listening time from now on stay private: playback works normally, but history, stats and your taste profile stop learning until you switch this back off."><Toggle checked={s.sessionPrivate} onChange={(v) => set({ sessionPrivate: v })} /></Row>
        <Row label="Taste memory" info="Half-life: how fast old listening fades. Your profile never resets on its own — it keeps decaying and re-learning every session."><Range label="Taste memory" value={s.tasteHalfLifeDays} min={3} max={90} step={1} onChange={(v) => set({ tasteHalfLifeDays: v })} suffix=" days" /></Row>
        <Row label="Discovery intensity" info="How much discovery mixes reach for artists you have not played yet. Personal mixes always stay inside your artists."><Range label="Discovery intensity" value={Math.round(s.discoveryIntensity * 100)} min={0} max={100} step={5} onChange={(v) => set({ discoveryIntensity: v / 100 })} suffix="%" /></Row>
        <Row label="Mix refresh speed" info="How quickly Home, For You and spotlights rebuild after you play, like or sync something new.">
          <select className="select" value={s.mixRefreshMinutes} onChange={(e) => set({ mixRefreshMinutes: Number(e.target.value) })}>
            {[1, 2, 5, 15, 60].map((m) => <option key={m} value={m}>{m === 1 ? 'Instant (1 min)' : `${m} min`}</option>)}
          </select>
        </Row>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button className="btn secondary small" onClick={() => navigate('/foryou')}><Sparkles size={14} /> Open For You</button>
          <button className="btn ghost small" onClick={() => { if (confirm('Reset your taste profile? This clears listening history and play stats. Your library and likes are kept.')) { library.resetTaste(); refreshSuggestions(); toast('Taste profile reset', 'info'); } }}><RotateCcw size={14} /> Reset taste profile</button>
        </div>
      </div>

      <div className="settings-section">
        <h3><Radio size={17} /> Auto-sync & release radar</h3>
        <Row label="Background auto-sync" info="Checks followed artists and mirrored playlists for new tracks on a timer."><Toggle checked={s.autoSync} onChange={(v) => set({ autoSync: v })} /></Row>
        <Row label="Sync interval"><select className="select" value={s.syncIntervalMinutes} onChange={(e) => set({ syncIntervalMinutes: Number(e.target.value) })}>
            {[5, 10, 15, 30, 60, 120, 360].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select></Row>
        <Row label="Sync on app start" info="Runs one release-radar sync when Vinyl boots. Minimum interval is 5 minutes."><Toggle checked={s.syncOnStart} onChange={(v) => set({ syncOnStart: v })} /></Row>
        <Row label="Followed artists" info="Watches new uploads from artists you follow, and auto-follows your top taste artists."><Toggle checked={s.syncArtists} onChange={(v) => set({ syncArtists: v })} /></Row>
        <Row label="Mirrored playlists" info="New tracks added to remote playlists you saved with auto-sync."><Toggle checked={s.syncPlaylists} onChange={(v) => set({ syncPlaylists: v })} /></Row>
        <Row label="Desktop notifications" info="Notifies when new drops arrive. Needs browser permission."><Toggle checked={s.syncNotifications} onChange={async (v) => { if (v) { const ok = await requestSyncNotifications(); set({ syncNotifications: ok }); if (!ok) toast('Notifications blocked by the browser', 'error'); } else set({ syncNotifications: false }); }} /></Row>
        <div className="setting-desc" style={{ marginTop: 8 }}>
          {lib.sync.running ? 'Syncing now…' : lib.sync.lastAt ? `Last sync ${formatRelative(lib.sync.lastAt)} · ${lib.following.length} artists followed · ${lib.playlists.filter((p) => p.remoteId && p.autoSync).length} playlists mirrored` : 'No sync yet.'}
          {lib.sync.error ? ` · ${lib.sync.error}` : ''}
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <Button variant="secondary" size="sm" onClick={() => syncNow()} disabled={lib.sync.running}><Radio size={14} /> {lib.sync.running ? 'Syncing…' : 'Sync now'}</Button>
          <button className="btn ghost small" onClick={() => navigate('/foryou')}>View drops</button>
        </div>
        <div className="setting-desc" style={{ marginTop: 10 }}>Release radar runs directly in your browser against public catalog instances. For cross-device library and taste sync, connect your Cloud account.</div>
      </div>

      <div className="settings-section">
        <h3><Mic2 size={17} /> Lyrics</h3>
        <Row label="Enable lyrics"><Toggle checked={s.lyricsEnabled} onChange={(v) => set({ lyricsEnabled: v })} /></Row>
        <Row label="LRCLIB provider" info="Word-timed (synced) lyrics from lrclib.net. It allows ~45 lookups a minute per connection, so Vinyl spaces its requests; if the database is busy the panel says so and retries by itself instead of claiming the song has no lyrics. Plain-only lyrics from lyrics.ovh fill the gaps and are auto-synced across the track's real duration."><Toggle checked={s.lrclibEnabled} onChange={(v) => set({ lrclibEnabled: v })} /></Row>
        <Row label="Translate lyrics"><Toggle checked={s.translationEnabled} onChange={(v) => set({ translationEnabled: v })} /></Row>
        <Row label="Translation language"><select className="select" value={s.translationLang} onChange={(e) => set({ translationLang: e.target.value })}>{['en', 'es', 'fr', 'de', 'it', 'pt', 'ja', 'ko', 'zh', 'hi', 'ar', 'ru'].map((l) => <option key={l} value={l}>{l}</option>)}</select></Row>
        <Row label="Romanization (Japanese)" info="Shows romaji under kana lines."><Toggle checked={s.romajiEnabled} onChange={(v) => set({ romajiEnabled: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><Network size={17} /> Network &amp; sources</h3>
        <div className="net-health">
          <div className="net-health-head">
            <span className="net-dot" data-online={net.online} />
            <b>{net.online ? 'Online' : 'Offline'}</b>
            <span className="net-muted">{net.effectiveType} · {net.ewmaRttMs} ms avg RTT · tier {net.tier}</span>
            <button
              className="btn ghost small"
              onClick={() => { if (mirrors.running) return; void refreshMirrorHealth(); }}
              disabled={mirrors.running}
            >
              <RefreshCw size={13} className={mirrors.running ? 'vinyl-spin' : ''} /> {mirrors.running ? 'Checking…' : 'Check now'}
            </button>
          </div>
          <div className="net-muted" style={{ marginBottom: 8 }}>
            {mirrors.lastAt ? `Mirrors checked ${formatRelative(mirrors.lastAt)} · re-checked every 90s in the background · source edits re-check instantly` : 'Checking mirrors…'}
          </div>
          {mirrors.entries.length > 0 && (
            <div className="net-mirrors">
              {mirrors.entries.map((m) => (
                <div key={m.key} className={`net-mirror ${m.ok ? 'ok' : 'bad'}`}>
                  <span className="net-dot" data-online={m.ok} />
                  <span className="net-mirror-label">{m.label}</span>
                  <span className="net-mirror-host" title={m.key}>{m.key.replace(/^[a-z-]+:https?:\/\//, '')}</span>
                  <span className="net-mirror-rtt">{m.ok ? `${m.rttMs} ms` : 'down'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="form-field">
          <label><Package size={13} style={{ verticalAlign: -2 }} /> Source packs (one tap fills the lists below)</label>
          <div className="setting-desc">Data-only presets from the bundled registry — validated URL lists, never scripts.</div>
          {packState === 'loading' && <div className="setting-desc">Loading packs…</div>}
          {packState === 'unavailable' && <div className="setting-desc">Registry unavailable — edit the lists by hand (everything still works).</div>}
          {sourcePacks.length > 0 && (
            <div className="chips" style={{ marginTop: 6 }}>
              {sourcePacks.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`chip ${appliedPack === p.id ? 'active' : ''}`}
                  title={p.description}
                  onClick={() => {
                    library.updateSettings(patchFromPack(p));
                    setAppliedPack(p.id);
                    toast(`Source pack applied: ${p.name}`, 'success');
                  }}
                >
                  <Package size={12} /> {p.name}{appliedPack === p.id ? ' ✓' : ''}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="form-field"><label>Lossless FLAC instances (Monochrome / Hi-Res addon, one per line)</label><div className="setting-desc" style={{ marginBottom: 6 }}>Built in — no instance needed: GDStudio/NetEase · Internet Archive · Wikimedia Commons · Instable/Qobuz (hi-res, uses your custom proxy below if one is set). Add community mirrors here only if you run one.</div><textarea key={`losslessInstances-` + (s.losslessInstances || []).join("|")} aria-label="Lossless FLAC instances (Monochrome / Hi-Res addon, one per line)" className="textarea" defaultValue={(s.losslessInstances || []).join('\n')} onBlur={(e) => set({ losslessInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>JioSaavn instances (ad-free 320kbps audio, one per line)</label><textarea key={`saavnInstances-` + (s.saavnInstances || []).join("|")} aria-label="JioSaavn instances (ad-free 320kbps audio, one per line)" className="textarea" defaultValue={(s.saavnInstances || []).join('\n')} onBlur={(e) => set({ saavnInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Piped instances (one per line)</label><textarea key={`pipedInstances-` + (s.pipedInstances || []).join("|")} aria-label="Piped instances (one per line)" className="textarea" defaultValue={s.pipedInstances.join('\n')} onBlur={(e) => set({ pipedInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Invidious instances (one per line)</label><textarea key={`invidiousInstances-` + (s.invidiousInstances || []).join("|")} aria-label="Invidious instances (one per line)" className="textarea" defaultValue={s.invidiousInstances.join('\n')} onBlur={(e) => set({ invidiousInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Custom CORS proxy (optional, use {'{url}'} placeholder)</label><input aria-label="Custom CORS proxy" className="input" defaultValue={s.customProxy} onBlur={(e) => set({ customProxy: e.target.value.trim() })} placeholder="https://proxy.example/?url={url}" /></div>
        <Row label="SponsorBlock" info="Skips non-music segments when a song falls back to the YouTube player."><Toggle checked={s.sponsorblockEnabled} onChange={(v) => set({ sponsorblockEnabled: v })} /></Row>
        {s.sponsorblockEnabled && (
          <>
            <div className="form-field"><label>API URL</label><input aria-label="API URL" className="input" defaultValue={s.sponsorblockApiUrl} onBlur={(e) => set({ sponsorblockApiUrl: e.target.value.trim() })} /></div>
            <div className="chips" style={{ marginBottom: 10 }}>
              {SB_CATEGORIES.map((c) => {
                const on = s.sponsorblockCategories.includes(c.id);
                return <button key={c.id} className={`chip ${on ? 'active' : ''}`} onClick={() => set({ sponsorblockCategories: on ? s.sponsorblockCategories.filter((x) => x !== c.id) : [...s.sponsorblockCategories, c.id] })}>{c.label}</button>;
              })}
            </div>
          </>
        )}
        <button className="btn secondary small" onClick={() => { clearApiCache(); clearLyricsCache(); clearSbCache(); toast('Network caches cleared', 'success'); }}>Clear network caches</button>
      </div>

      <div className="settings-section">
        <h3><Server size={17} /> Self-hosted media server (Navidrome / Subsonic / Jellyfin)</h3>
        <Row label="Enable personal media server" info="Streams your own music folder from a PC, NAS or home server.">
          <Toggle checked={s.mediaServer.enabled} onChange={(v) => setServer({ enabled: v })} />
        </Row>
        <Row label="Server protocol">
          <select className="select" value={s.mediaServer.type} onChange={(e) => setServer({ type: e.target.value as MediaServerKind })}>
            <option value="subsonic">Navidrome / Subsonic / OpenSubsonic</option>
            <option value="jellyfin">Jellyfin</option>
          </select>
        </Row>
        <div className="form-field">
          <label>Server URL</label>
          <input aria-label="Server URL"
            className="input"
            value={s.mediaServer.url}
            onChange={(e) => setServer({ url: e.target.value })}
            placeholder={s.mediaServer.type === 'jellyfin' ? 'https://jellyfin.example.com or http://192.168.1.50:8096' : 'https://music.example.com or http://192.168.1.50:4533'}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <div className="form-field">
            <label>Username</label>
            <input aria-label="Username" className="input" value={s.mediaServer.username} onChange={(e) => setServer({ username: e.target.value })} placeholder="admin" />
          </div>
          <div className="form-field">
            <label>Password</label>
            <input aria-label="Password" className="input" type="password" value={s.mediaServer.password} onChange={(e) => setServer({ password: e.target.value })} placeholder="••••••••" />
          </div>
        </div>
        {s.mediaServer.type === 'jellyfin' && (
          <div className="form-field">
            <label>Jellyfin API Key (optional — can be used instead of password)</label>
            <input aria-label="Jellyfin API Key (optional — can be used instead of password)" className="input" type="password" value={s.mediaServer.apiKey} onChange={(e) => setServer({ apiKey: e.target.value })} placeholder="Optional X-Emby-Token API key" />
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
          <button className="btn secondary small" onClick={runServerTest} disabled={srvTesting}>
            {srvTesting ? 'Testing…' : 'Test connection'}
          </button>
          <button className="btn ghost small" onClick={() => navigate('/library?tab=server')}>
            Open server library
          </button>
          {srvStatus && (
            <span className={`badge ${srvStatus.ok ? 'accent' : ''}`} style={{ textTransform: 'none', letterSpacing: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {srvStatus.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
              {srvStatus.ok ? `Connected · ${srvStatus.serverName}${srvStatus.version ? ` ${srvStatus.version}` : ''}` : srvStatus.error}
            </span>
          )}
        </div>
      </div>

      <div className="settings-section">
        <h3><Plug size={17} /> Open catalogs & integrations</h3>
        <Row label="Audius catalog" desc="Free, open, CORS-enabled electronic, indie & creator music (direct 320kbps MP3, no ads, no API key)">
          <Toggle checked={s.audiusEnabled} onChange={(v) => set({ audiusEnabled: v })} />
        </Row>
        <Row label="Jamendo catalog" desc="Free Creative Commons & independent releases (direct WebAudio stream, no ads)">
          <Toggle checked={s.jamendoEnabled} onChange={(v) => set({ jamendoEnabled: v })} />
        </Row>
        {s.jamendoEnabled && (
          <div className="form-field">
            <label>Custom Jamendo Client ID (optional — works out of the box when left blank)</label>
            <input aria-label="Custom Jamendo Client ID (optional — works out of the box when left blank)" className="input" defaultValue={s.jamendoClientId} onBlur={(e) => set({ jamendoClientId: e.target.value.trim() })} placeholder="Leave blank to use built-in Jamendo key" />
          </div>
        )}
        <Row label="ListenBrainz scrobbling"><Toggle checked={s.listenbrainzEnabled} onChange={(v) => set({ listenbrainzEnabled: v })} /></Row>
        {s.listenbrainzEnabled && <div className="form-field"><label>User token</label><input aria-label="User token" className="input" type="password" defaultValue={s.listenbrainzToken} onBlur={(e) => set({ listenbrainzToken: e.target.value.trim() })} placeholder="ListenBrainz token" /></div>}
        <Row label="Last.fm scrobbling" desc={s.lastfmSessionKey ? `Connected${s.lastfmUsername ? ` as ${s.lastfmUsername}` : ''}` : 'Real-time Now Playing & play scrobbling to Last.fm'}>
          <Toggle checked={s.lastfmEnabled} onChange={(v) => set({ lastfmEnabled: v })} />
        </Row>
        {s.lastfmEnabled && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, padding: '6px 4px 10px' }}>
            <div className="form-field" style={{ marginBottom: 4 }}>
              <label>Last.fm API Key</label>
              <input className="input" value={s.lastfmApiKey} onChange={(e) => set({ lastfmApiKey: e.target.value.trim() })} placeholder="API key" />
            </div>
            <div className="form-field" style={{ marginBottom: 4 }}>
              <label>Shared Secret</label>
              <input className="input" type="password" value={s.lastfmApiSecret} onChange={(e) => set({ lastfmApiSecret: e.target.value.trim() })} placeholder="Shared secret" />
            </div>
            <div className="form-field" style={{ marginBottom: 4 }}>
              <label>Username</label>
              <input className="input" value={s.lastfmUsername} onChange={(e) => set({ lastfmUsername: e.target.value })} placeholder="Last.fm username" />
            </div>
            <div className="form-field" style={{ marginBottom: 4 }}>
              <label>Password (used once for session)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="input" type="password" value={lfmPassword} onChange={(e) => setLfmPassword(e.target.value)} placeholder={s.lastfmSessionKey ? 'Session active' : '••••••••'} />
                <button type="button" className="btn secondary small" onClick={connectLastFm} disabled={lfmBusy}>
                  {lfmBusy ? '…' : 'Auth'}
                </button>
              </div>
            </div>
          </div>
        )}
        <Row label="Scrobble threshold" desc="Seconds before a play counts"><Range label="Scrobble threshold" value={s.scrobbleThreshold} min={5} max={120} step={5} onChange={(v) => set({ scrobbleThreshold: v })} suffix="s" /></Row>
        <div className="setting-desc">Fallback order: Default Lossless FLAC → 1st JioSaavn → 2nd Piped / Invidious → 3rd YT Music.</div>
      </div>

      <div className="settings-section">
        <h3><Database size={17} /> Storage & backup</h3>
        <Row label="Browser storage used"><span className="badge">{(usage / 1048576).toFixed(1)} MB</span></Row>
        <Row
          label="Offline audio durability"
          desc={durable === false
            ? 'This browser is blocking IndexedDB: imported audio lives in memory only and is lost when the tab closes.'
            : 'Imported audio is written to IndexedDB and survives reloads and restarts.'}
        >
          <span className={`badge${durable === false ? ' danger' : ''}`}>{durable === null ? '…' : durable ? 'Durable' : 'Memory only'}</span>
        </Row>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <Button variant="secondary" onClick={() => { downloadBackup(library.exportBackup()); toast('Backup exported', 'success'); }}><Download size={15} /> Export backup</Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}><Upload size={15} /> Import backup</Button>
          <input ref={fileRef} type="file" accept="application/json" hidden tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
          <button className="btn ghost" onClick={async () => { await clearFiles(); toast('Offline audio cache cleared', 'success'); storageEstimate().then((e) => setUsage(e.usage)); }}><Trash2 size={15} /> Clear offline cache</button>
        </div>
        {/* iOS: Safari evicts script-writable storage (IndexedDB included) after
            7 days without a visit — the one platform where this library can
            vanish while nothing is wrong. Say it where the backup button is. */}
        <p style={{ marginTop: 10, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
          On iPhone and iPad, Safari may clear this site’s data after 7 days without a visit. If Vinyl lives there, export a backup every few weeks.
        </p>
      </div>

      <div className="settings-section">
        <h3><Shield size={17} /> Reset</h3>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Button variant="destructive" onClick={() => { if (confirm('Reset library, playlists, likes, history and stats? Settings are kept.')) { library.resetAll(); player.clearQueue(); toast('Library reset', 'info'); } }}><RotateCcw size={15} /> Reset library</Button>
          <button className="btn ghost" onClick={() => navigate('/about')}><Info size={15} /> About Vinyl</button>
        </div>
      </div>
    </div>
  );
}
