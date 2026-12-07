import React, { useRef, useState } from 'react';
import { Palette, SlidersHorizontal, Globe, Mic2, Network, Plug, Database, Trash2, Download, Upload, RotateCcw, Shield, Info, Sparkles, Radio, Cloud, Server, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAccount } from '../state/account';
import { syncNow, requestSyncNotifications } from '../lib/sync';
import { refreshSuggestions } from '../lib/recommend';
import { formatRelative } from '../lib/format';
import { useLibrary } from '../state/library';
import { useSettings, library } from '../state/library';
import { player } from '../player/controller';
import { COUNTRIES, SB_CATEGORIES } from '../lib/defaults';
import { downloadBackup, parseBackup, clearFiles, storageEstimate } from '../lib/storage';
import { clearApiCache } from '../lib/api';
import { clearLyricsCache } from '../lib/lyrics';
import { clearSbCache } from '../lib/sponsorblock';
import { testMediaServer, type ServerStatus } from '../lib/mediaserver';
import { networkMonitor, useNetworkQuality } from '../lib/network';
import { getEffectivePerfTier } from '../lib/perf';
import { AUTOEQ_PROFILES } from '../lib/autoeq';
import { authenticateLastFm } from '../lib/scrobble';
import { toast } from '../state/toast';
import { navigate } from '../state/router';
import type { MediaServerKind, PerfMode, ThemeMode } from '../lib/types';

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="switch"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span className="slider" /></label>;
}
function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return <div className="setting-row"><div><div className="setting-label">{label}</div>{desc && <div className="setting-desc">{desc}</div>}</div><div className="setting-control">{children}</div></div>;
}
function Range({ value, min, max, step, onChange, suffix }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; suffix?: string }) {
  return <div className="range-with-value"><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: 140 }} /><span>{value}{suffix}</span></div>;
}

export default function Settings() {
  const s = useSettings();
  const lib = useLibrary();
  const acc = useAccount();
  const net = useNetworkQuality();
  const fileRef = useRef<HTMLInputElement>(null);
  const [usage, setUsage] = useState(0);
  const [srvTesting, setSrvTesting] = useState(false);
  const [srvStatus, setSrvStatus] = useState<ServerStatus | null>(null);
  const [lfmPassword, setLfmPassword] = useState('');
  const [lfmBusy, setLfmBusy] = useState(false);
  React.useEffect(() => { storageEstimate().then((e) => setUsage(e.usage)); }, []);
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

  const importBackup = async (file: File) => {
    try {
      const text = await file.text();
      const data = parseBackup(text);
      library.importBackup(data);
      toast('Backup restored', 'success');
    } catch (e: any) { toast(e?.message || 'Invalid backup', 'error'); }
  };

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-header"><div><h1 className="page-title">Settings</h1><div className="page-sub">Everything is stored locally in your browser.</div></div></div>

      <div className="settings-section">
        <h3><Cloud size={17} /> Cloud account</h3>
        <Row label="Sync across devices" desc={acc.token ? `Connected as ${acc.login} — your library syncs to a private GitHub repo (free forever).` : 'Connect your GitHub account to sync your taste profile, playlists and history anywhere — free, no third-party cloud.'}>
          <button className="btn secondary small" onClick={() => navigate('/account')}>{acc.token ? 'Manage' : 'Connect'}</button>
        </Row>
      </div>

      <div className="settings-section">
        <h3><Palette size={17} /> Appearance</h3>
        <Row label="Theme"><select className="select" value={s.theme} onChange={(e) => set({ theme: e.target.value as ThemeMode })}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></Row>
        <Row label="Accent color"><input type="color" className="color-input" value={s.accent.startsWith('#') ? s.accent : '#ff7a59'} onChange={(e) => set({ accent: e.target.value, dynamicTheme: false })} /></Row>
        <Row label="Dynamic theme" desc="Extract accent from the current artwork"><Toggle checked={s.dynamicTheme} onChange={(v) => set({ dynamicTheme: v })} /></Row>
        <Row label="Pure black" desc="AMOLED-friendly dark mode"><Toggle checked={s.pureBlack} onChange={(v) => set({ pureBlack: v })} /></Row>
        <Row label="Animations"><Toggle checked={s.animations} onChange={(v) => set({ animations: v })} /></Row>
        <Row label="Blur / glass effects"><Toggle checked={s.blur} onChange={(v) => set({ blur: v })} /></Row>
        <Row label="Compact mode"><Toggle checked={s.compact} onChange={(v) => set({ compact: v })} /></Row>
        <Row label="Vinyl record player in fullscreen" desc="Default fullscreen mode — interactive spinning turntable & tonearm"><Toggle checked={s.vinylMode} onChange={(v) => set({ vinylMode: v })} /></Row>
        <Row label="Show source / codec badge"><Toggle checked={s.showCodecInfo} onChange={(v) => set({ showCodecInfo: v })} /></Row>
        <Row label="Swipe to change song"><Toggle checked={s.swipeToSong} onChange={(v) => set({ swipeToSong: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><SlidersHorizontal size={17} /> Playback</h3>
        <Row label="Lossless FLAC (Hi-Res)" desc="Default primary source — streams bit-perfect FLAC before falling back to 1st: JioSaavn → 2nd: Piped/Invidious → 3rd: YT Music">
          <Toggle
            checked={s.preferLossless && !s.lowDataMode}
            onChange={(v) => {
              if (v) networkMonitor.clearPenalty();
              set(v ? { preferLossless: true, lowDataMode: false } : { preferLossless: false });
            }}
          />
        </Row>
        <Row label="Adaptive network quality (Auto FLAC ⇄ JioSaavn)" desc={`Automatically drops straight to JioSaavn on weak connectivity or buffer dips, and regains Lossless FLAC when speed recovers. Current: ${net.reason}`}>
          <Toggle checked={s.adaptiveQuality} onChange={(v) => set({ adaptiveQuality: v })} />
        </Row>
        <Row label="Lossless FLAC tier" desc="CD Lossless (16-bit/44.1kHz) halves file size & buffering vs 24-bit/192kHz with identical audible transparency">
          <select className="select" value={s.losslessQuality} onChange={(e) => set({ losslessQuality: e.target.value as 'lossless' | 'hires' })}>
            <option value="lossless">CD Lossless (16-bit / 44.1 kHz · Zero-buffer)</option>
            <option value="hires">Hi-Res Max (24-bit / up to 192 kHz)</option>
          </select>
        </Row>
        <Row label="AutoEQ headphone profile" desc="Harman-target acoustic compensation with automatic clipping-safe headroom">
          <select className="select" value={s.autoEqProfile || 'none'} onChange={(e) => set({ autoEqProfile: e.target.value })}>
            {AUTOEQ_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Row>
        <Row label="Low data mode (Data Saver)" desc="Switch off Lossless FLAC and prefer compact streams (~96–128kbps) to conserve mobile data">
          <Toggle checked={s.lowDataMode} onChange={(v) => set({ lowDataMode: v })} />
        </Row>
        <Row label="Crossfade" desc="Seconds of overlap between tracks"><Range value={s.crossfade} min={0} max={12} step={1} onChange={(v) => set({ crossfade: v })} suffix="s" /></Row>
        <Row label="Gapless playback"><Toggle checked={s.gapless} onChange={(v) => set({ gapless: v })} /></Row>
        <Row label="Automix" desc="Keep the music going with related tracks"><Toggle checked={s.automix} onChange={(v) => set({ automix: v })} /></Row>
        <Row label="Loudness normalization"><Toggle checked={s.normalize} onChange={(v) => set({ normalize: v })} /></Row>
        <Row label="Prefetch next track"><Toggle checked={s.prefetch} onChange={(v) => set({ prefetch: v })} /></Row>
        <Row label="Auto mini-player when minimized" desc="Automatically float the in-screen mini-player / Picture-in-Picture when the tab goes to the background (the Mini player button in the player bar always stays)">
          <Toggle checked={s.autoMiniPlayer} onChange={(v) => set({ autoMiniPlayer: v })} />
        </Row>
        <Row label="Device performance" desc={`Adaptive hardware tiering keeps scrolling at 60 fps. Detected: ${getEffectivePerfTier()}`}>
          <select className="select" value={s.perfMode} onChange={(e) => set({ perfMode: e.target.value as PerfMode })}>
            <option value="auto">Auto (recommended)</option>
            <option value="high">High — full effects</option>
            <option value="balanced">Balanced</option>
            <option value="lite">Lite — weakest devices</option>
          </select>
        </Row>
        <Row label="Default volume"><Range value={Math.round(s.volume * 100)} min={0} max={100} step={1} onChange={(v) => { set({ volume: v / 100 }); player.setVolume(v / 100); }} suffix="%" /></Row>
        <Row label="Tempo"><Range value={s.tempo} min={0.5} max={1.5} step={0.01} onChange={(v) => set({ tempo: v })} suffix="×" /></Row>
        <Row label="Pitch"><Range value={s.pitch} min={0.5} max={1.5} step={0.01} onChange={(v) => set({ pitch: v })} suffix="×" /></Row>
        <Row label="Preserve pitch on tempo change"><Toggle checked={s.preservesPitch} onChange={(v) => set({ preservesPitch: v })} /></Row>
        <div className="setting-desc" style={{ marginTop: 10 }}>The 5-band equalizer and sleep timer live in the player's “Audio lab” tab.</div>
      </div>

      <div className="settings-section">
        <h3><Globe size={17} /> Content</h3>
        <Row label="Country / region"><select className="select" value={s.country} onChange={(e) => set({ country: e.target.value })}>{COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Row>
        <Row label="Hide explicit content"><Toggle checked={s.hideExplicit} onChange={(v) => set({ hideExplicit: v })} /></Row>
        <Row label="Safe search"><Toggle checked={s.safeSearch} onChange={(v) => set({ safeSearch: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><Sparkles size={17} /> Personalization</h3>
        <Row label="Taste mapping" desc="Learn artists, genres, energy and listening habits locally — no account, nothing leaves this device"><Toggle checked={s.personalization} onChange={(v) => { set({ personalization: v }); if (v) refreshSuggestions(); }} /></Row>
        <Row label="Taste memory" desc="Half-life: how fast old listening fades from your profile"><Range value={s.tasteHalfLifeDays} min={3} max={90} step={1} onChange={(v) => set({ tasteHalfLifeDays: v })} suffix=" days" /></Row>
        <Row label="Discovery intensity" desc="How much mixes favor artists you haven't heard"><Range value={Math.round(s.discoveryIntensity * 100)} min={0} max={100} step={5} onChange={(v) => set({ discoveryIntensity: v / 100 })} suffix="%" /></Row>
        <Row label="Mix refresh speed" desc="How quickly Home, Made for you and artist spotlights rebuild after you play, like or sync something new">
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
        <Row label="Background auto-sync" desc="Periodically check followed artists and mirrored playlists for new tracks"><Toggle checked={s.autoSync} onChange={(v) => set({ autoSync: v })} /></Row>
        <Row label="Sync interval"><select className="select" value={s.syncIntervalMinutes} onChange={(e) => set({ syncIntervalMinutes: Number(e.target.value) })}>
            {[5, 10, 15, 30, 60, 120, 360].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select></Row>
        <Row label="Sync on app start" desc="Minimum interval is 5 minutes; mixes refresh far faster than this"><Toggle checked={s.syncOnStart} onChange={(v) => set({ syncOnStart: v })} /></Row>
        <Row label="Followed artists" desc="New uploads from artists you follow (and top taste artists, auto-followed)"><Toggle checked={s.syncArtists} onChange={(v) => set({ syncArtists: v })} /></Row>
        <Row label="Mirrored playlists" desc="New tracks added to remote playlists saved with auto-sync"><Toggle checked={s.syncPlaylists} onChange={(v) => set({ syncPlaylists: v })} /></Row>
        <Row label="Desktop notifications" desc="Notify when new drops arrive (requires browser permission)"><Toggle checked={s.syncNotifications} onChange={async (v) => { if (v) { const ok = await requestSyncNotifications(); set({ syncNotifications: ok }); if (!ok) toast('Notifications blocked by the browser', 'error'); } else set({ syncNotifications: false }); }} /></Row>
        <div className="setting-desc" style={{ marginTop: 8 }}>
          {lib.sync.running ? 'Syncing now…' : lib.sync.lastAt ? `Last sync ${formatRelative(lib.sync.lastAt)} · ${lib.following.length} artists followed · ${lib.playlists.filter((p) => p.remoteId && p.autoSync).length} playlists mirrored` : 'No sync yet.'}
          {lib.sync.error ? ` · ${lib.sync.error}` : ''}
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button className="btn secondary small" onClick={() => syncNow()} disabled={lib.sync.running}><Radio size={14} /> {lib.sync.running ? 'Syncing…' : 'Sync now'}</button>
          <button className="btn ghost small" onClick={() => navigate('/foryou')}>View drops</button>
        </div>
        <div className="setting-desc" style={{ marginTop: 10 }}>Release radar runs directly in your browser against public catalog instances. For cross-device library and taste sync, connect your Cloud account.</div>
      </div>

      <div className="settings-section">
        <h3><Mic2 size={17} /> Lyrics</h3>
        <Row label="Enable lyrics"><Toggle checked={s.lyricsEnabled} onChange={(v) => set({ lyricsEnabled: v })} /></Row>
        <Row label="LRCLIB provider" desc="Synced and plain lyrics"><Toggle checked={s.lrclibEnabled} onChange={(v) => set({ lrclibEnabled: v })} /></Row>
        <Row label="Translate lyrics"><Toggle checked={s.translationEnabled} onChange={(v) => set({ translationEnabled: v })} /></Row>
        <Row label="Translation language"><select className="select" value={s.translationLang} onChange={(e) => set({ translationLang: e.target.value })}>{['en', 'es', 'fr', 'de', 'it', 'pt', 'ja', 'ko', 'zh', 'hi', 'ar', 'ru'].map((l) => <option key={l} value={l}>{l}</option>)}</select></Row>
        <Row label="Romanization (Japanese)" desc="Show romaji under kana lines"><Toggle checked={s.romajiEnabled} onChange={(v) => set({ romajiEnabled: v })} /></Row>
      </div>

      <div className="settings-section">
        <h3><Network size={17} /> Network & sources</h3>
        <div className="form-field"><label>Lossless FLAC instances (Monochrome / Hi-Res addon, one per line)</label><textarea className="textarea" defaultValue={(s.losslessInstances || []).join('\n')} onBlur={(e) => set({ losslessInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>JioSaavn instances (ad-free 320kbps audio, one per line)</label><textarea className="textarea" defaultValue={(s.saavnInstances || []).join('\n')} onBlur={(e) => set({ saavnInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Piped instances (one per line)</label><textarea className="textarea" defaultValue={s.pipedInstances.join('\n')} onBlur={(e) => set({ pipedInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Invidious instances (one per line)</label><textarea className="textarea" defaultValue={s.invidiousInstances.join('\n')} onBlur={(e) => set({ invidiousInstances: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></div>
        <div className="form-field"><label>Custom CORS proxy (optional, use {'{url}'} placeholder)</label><input className="input" defaultValue={s.customProxy} onBlur={(e) => set({ customProxy: e.target.value.trim() })} placeholder="https://proxy.example/?url={url}" /></div>
        <Row label="SponsorBlock" desc="Skip non-music segments in YouTube videos"><Toggle checked={s.sponsorblockEnabled} onChange={(v) => set({ sponsorblockEnabled: v })} /></Row>
        {s.sponsorblockEnabled && (
          <>
            <div className="form-field"><label>API URL</label><input className="input" defaultValue={s.sponsorblockApiUrl} onBlur={(e) => set({ sponsorblockApiUrl: e.target.value.trim() })} /></div>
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
        <Row label="Enable personal media server" desc="Stream your own music folder straight from a PC, NAS, or home server">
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
          <input
            className="input"
            value={s.mediaServer.url}
            onChange={(e) => setServer({ url: e.target.value })}
            placeholder={s.mediaServer.type === 'jellyfin' ? 'https://jellyfin.example.com or http://192.168.1.50:8096' : 'https://music.example.com or http://192.168.1.50:4533'}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <div className="form-field">
            <label>Username</label>
            <input className="input" value={s.mediaServer.username} onChange={(e) => setServer({ username: e.target.value })} placeholder="admin" />
          </div>
          <div className="form-field">
            <label>Password</label>
            <input className="input" type="password" value={s.mediaServer.password} onChange={(e) => setServer({ password: e.target.value })} placeholder="••••••••" />
          </div>
        </div>
        {s.mediaServer.type === 'jellyfin' && (
          <div className="form-field">
            <label>Jellyfin API Key (optional — can be used instead of password)</label>
            <input className="input" type="password" value={s.mediaServer.apiKey} onChange={(e) => setServer({ apiKey: e.target.value })} placeholder="Optional X-Emby-Token API key" />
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
            <input className="input" defaultValue={s.jamendoClientId} onBlur={(e) => set({ jamendoClientId: e.target.value.trim() })} placeholder="Leave blank to use built-in Jamendo key" />
          </div>
        )}
        <Row label="ListenBrainz scrobbling"><Toggle checked={s.listenbrainzEnabled} onChange={(v) => set({ listenbrainzEnabled: v })} /></Row>
        {s.listenbrainzEnabled && <div className="form-field"><label>User token</label><input className="input" type="password" defaultValue={s.listenbrainzToken} onBlur={(e) => set({ listenbrainzToken: e.target.value.trim() })} placeholder="ListenBrainz token" /></div>}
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
        <Row label="Scrobble threshold" desc="Seconds before a play counts"><Range value={s.scrobbleThreshold} min={5} max={120} step={5} onChange={(v) => set({ scrobbleThreshold: v })} suffix="s" /></Row>
        <div className="setting-desc">Fallback order: Default Lossless FLAC → 1st JioSaavn → 2nd Piped / Invidious → 3rd YT Music.</div>
      </div>

      <div className="settings-section">
        <h3><Database size={17} /> Storage & backup</h3>
        <Row label="Browser storage used"><span className="badge">{(usage / 1048576).toFixed(1)} MB</span></Row>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button className="btn secondary" onClick={() => { downloadBackup(library.exportBackup()); toast('Backup exported', 'success'); }}><Download size={15} /> Export backup</button>
          <button className="btn secondary" onClick={() => fileRef.current?.click()}><Upload size={15} /> Import backup</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
          <button className="btn ghost" onClick={async () => { await clearFiles(); toast('Offline audio cache cleared', 'success'); storageEstimate().then((e) => setUsage(e.usage)); }}><Trash2 size={15} /> Clear offline cache</button>
        </div>
      </div>

      <div className="settings-section">
        <h3><Shield size={17} /> Reset</h3>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn danger" onClick={() => { if (confirm('Reset library, playlists, likes, history and stats? Settings are kept.')) { library.resetAll(); player.clearQueue(); toast('Library reset', 'info'); } }}><RotateCcw size={15} /> Reset library</button>
          <button className="btn ghost" onClick={() => navigate('/about')}><Info size={15} /> About Vinyl</button>
        </div>
      </div>
    </div>
  );
}
