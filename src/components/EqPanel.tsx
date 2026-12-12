// Audio Lab / EQ controls
import { SlidersHorizontal, Moon, Gauge, Sparkles, Wifi, Activity, Headphones } from 'lucide-react';
import { useSettings, library } from '../state/library';
import { player, usePlayer } from '../player/controller';
import { EQ_FREQS, EQ_PRESETS } from '../lib/defaults';
import { AUTOEQ_PROFILES, getAutoEqProfile } from '../lib/autoeq';
import { formatTime } from '../lib/format';
import { networkMonitor, useNetworkQuality } from '../lib/network';

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="switch"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span className="slider" /></label>;
}

export default function EqPanel() {
  const settings = useSettings();
  const snap = usePlayer();
  const net = useNetworkQuality();
  const eq = settings.eq;
  const setBand = (i: number, v: number) => {
    const bands = eq.bands.slice(); bands[i] = v;
    library.updateSettings({ eq: { ...eq, bands } });
  };
  const audioOnly = snap.engine === 'audio';
  const bitPerfect = player.isBitPerfect();
  return (
    <div className="eq">
      <div className="toggle-row">
        <div>
          <div className="setting-label"><Sparkles size={15} style={{ verticalAlign: -2 }} /> Lossless FLAC (Hi-Res)</div>
          <div className="setting-desc">Default primary tier — bit-perfect FLAC before JioSaavn → Piped → YT Music</div>
        </div>
        <Toggle
          checked={settings.preferLossless && !settings.lowDataMode}
          onChange={(v) => {
            if (v) networkMonitor.clearPenalty();
            library.updateSettings(v ? { preferLossless: true, lowDataMode: false } : { preferLossless: false });
          }}
        />
      </div>
      <div className="toggle-row">
        <div>
          <div className="setting-label"><Activity size={15} style={{ verticalAlign: -2 }} /> Adaptive network quality</div>
          <div className="setting-desc">Auto-switch to JioSaavn on weak signal &amp; regain Lossless FLAC when speed recovers</div>
        </div>
        <Toggle checked={settings.adaptiveQuality} onChange={(v) => library.updateSettings({ adaptiveQuality: v })} />
      </div>
      <div className="toggle-row">
        <div>
          <div className="setting-label"><Wifi size={15} style={{ verticalAlign: -2 }} /> Low data mode (Data Saver)</div>
          <div className="setting-desc">Switch off Lossless FLAC and prefer compact streams (~96–128kbps)</div>
        </div>
        <Toggle checked={settings.lowDataMode} onChange={(v) => library.updateSettings({ lowDataMode: v })} />
      </div>
      <div className="badge" style={{ alignSelf: 'flex-start', textTransform: 'none', letterSpacing: 0 }}>
        Net: {net.tier.toUpperCase()} ({net.reason}){audioOnly && (snap.bufferedAhead ?? 0) > 0 ? ` · Buffer +${Math.round(snap.bufferedAhead || 0)}s` : ''}
      </div>
      {settings.lowDataMode && <div className="badge accent" style={{ alignSelf: 'flex-start', textTransform: 'none', letterSpacing: 0 }}>Low data mode active — Lossless FLAC is paused to save bandwidth.</div>}
      {!audioOnly && <div className="badge" style={{ alignSelf: 'flex-start' }}>EQ / normalization apply to direct & local audio. YT Music / YouTube iframe uses its own audio path.</div>}
      {audioOnly && bitPerfect && <div className="badge lossless" style={{ alignSelf: 'flex-start', textTransform: 'none', letterSpacing: 0 }}>Bit-perfect Lossless FLAC active — hardware decoded directly. Disable Lossless FLAC or add a CORS proxy to route through WebAudio EQ.</div>}
      <div className="form-field" style={{ marginBottom: 4 }}>
        <label><Headphones size={13} style={{ verticalAlign: -2 }} /> AutoEQ Headphone Profile</label>
        <select
          className="select"
          value={settings.autoEqProfile || 'none'}
          onChange={(e) => library.updateSettings({ autoEqProfile: e.target.value })}
        >
          {AUTOEQ_PROFILES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === 'none' ? p.name : `${p.name} (${p.category})`}
            </option>
          ))}
        </select>
        {settings.autoEqProfile && settings.autoEqProfile !== 'none' && (
          <div className="setting-desc">{getAutoEqProfile(settings.autoEqProfile).note} · Clipping-safe headroom active</div>
        )}
      </div>
      <div className="toggle-row">
        <div><div className="setting-label"><SlidersHorizontal size={15} style={{ verticalAlign: -2 }} /> 5-band equalizer</div><div className="setting-desc">Web Audio biquad filters</div></div>
        <Toggle checked={eq.enabled} onChange={(v) => library.updateSettings({ eq: { ...eq, enabled: v } })} />
      </div>
      <div className="eq-bands">
        {EQ_FREQS.map((f, i) => (
          <div className="eq-band" key={f}>
            <span className="gain">{eq.bands[i] > 0 ? '+' : ''}{eq.bands[i]}dB</span>
            <input type="range" min={-12} max={12} step={0.5} value={eq.bands[i]} onChange={(e) => setBand(i, Number(e.target.value))} disabled={!eq.enabled} />
            <span className="freq">{f >= 1000 ? `${f / 1000}k` : f}</span>
          </div>
        ))}
      </div>
      <div className="eq-presets">
        {Object.entries(EQ_PRESETS).map(([name, bands]) => (
          <button key={name} className="chip" onClick={() => library.updateSettings({ eq: { ...eq, enabled: true, bands } })}>{name}</button>
        ))}
      </div>
      <div className="toggle-row">
        <div><div className="setting-label">Loudness normalization</div><div className="setting-desc">Dynamic compression for consistent volume</div></div>
        <Toggle checked={settings.normalize} onChange={(v) => library.updateSettings({ normalize: v })} />
      </div>
      <div className="form-field">
        <label><Gauge size={13} style={{ verticalAlign: -2 }} /> Tempo · {settings.tempo.toFixed(2)}×</label>
        <input type="range" min={0.5} max={1.5} step={0.01} value={settings.tempo} onChange={(e) => library.updateSettings({ tempo: Number(e.target.value) })} />
      </div>
      <div className="form-field">
        <label>Pitch · {settings.pitch.toFixed(2)}×</label>
        <input aria-label="Pitch" aria-valuetext={`${settings.pitch.toFixed(2)}×`} type="range" min={0.5} max={1.5} step={0.01} value={settings.pitch} onChange={(e) => library.updateSettings({ pitch: Number(e.target.value) })} />
      </div>
      <div className="toggle-row">
        <div><div className="setting-label">Preserve pitch on tempo change</div></div>
        <Toggle checked={settings.preservesPitch} onChange={(v) => library.updateSettings({ preservesPitch: v })} />
      </div>
      <div className="settings-section" style={{ margin: 0 }}>
        <h3><Moon size={16} /> Sleep timer</h3>
        {snap.sleepRemaining > 0 && <div className="badge accent" style={{ marginBottom: 10 }}>Stops in {formatTime(snap.sleepRemaining)}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {[5, 15, 30, 45, 60].map((m) => <button key={m} className="chip" onClick={() => player.setSleepTimer(m)}>{m}m</button>)}
          <button className="chip" onClick={() => player.setSleepTimer(0, true)}>End of track</button>
          {(snap.sleepRemaining > 0 || snap.sleepEndOfTrack) && <button className="chip" onClick={() => player.cancelSleepTimer()}>Cancel</button>}
        </div>
      </div>
    </div>
  );
}
