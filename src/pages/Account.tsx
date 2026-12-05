import React, { useState } from 'react';
import { Cloud, Github, ShieldCheck, RefreshCw, Upload, Download, LogOut, ExternalLink, CheckCircle2, AlertTriangle, Smartphone, KeyRound } from 'lucide-react';
import { useAccount, account, cloudRepoUrl } from '../state/account';
import { formatRelative } from '../lib/format';
import { CLOUD_REPO } from '../lib/cloud';

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Vinyl%20Cloud%20Sync';

function StatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    'signed-in': { label: 'Connected', cls: 'ok' },
    syncing: { label: 'Syncing…', cls: 'busy' },
    connecting: { label: 'Connecting…', cls: 'busy' },
    error: { label: 'Error', cls: 'err' },
    'signed-out': { label: 'Not connected', cls: '' },
  };
  const m = map[status] || map['signed-out'];
  return <span className={`cloud-pill ${m.cls}`}>{m.label}</span>;
}

export default function Account() {
  const acc = useAccount();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const signedIn = !!acc.token && acc.status !== 'signed-out';

  const connect = async () => {
    setBusy(true); setLocalError(null);
    try { await account.connect(token); setToken(''); }
    catch (e: any) { setLocalError(e?.message || 'Could not connect'); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Cloud account</h1>
          <div className="page-sub">Your taste profile, playlists, likes and history — synced and available on any device.</div>
        </div>
        <StatusPill status={acc.status} />
      </div>

      <div className="cloud-hero">
        <Cloud size={30} />
        <div>
          <h3>Free forever. No third-party cloud.</h3>
          <p>Your <b>GitHub account is your Vinyl account</b>. Your library is stored in a <b>private repository you own</b> (<code>{CLOUD_REPO}</code>) and synced through GitHub's free API. No servers to host, no trials, no subscriptions, no free-tier limits to outgrow.</p>
        </div>
      </div>

      {!signedIn ? (
        <div className="settings-section">
          <h3><Github size={17} /> Connect your GitHub account</h3>
          <ol className="cloud-steps">
            <li>Create a free GitHub token with <b>repo</b> access (one click below). It only ever talks to GitHub.</li>
            <li>Paste it here. Vinyl creates a private <code>{CLOUD_REPO}</code> repo and uploads your library.</li>
            <li>On any other device, open Vinyl → Cloud account → paste the same token. Everything loads.</li>
          </ol>
          <a className="btn secondary" href={TOKEN_URL} target="_blank" rel="noreferrer"><KeyRound size={15} /> Create a token on GitHub <ExternalLink size={13} /></a>
          <div className="form-field" style={{ marginTop: 16 }}>
            <label>GitHub token</label>
            <input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_… or ghp_…" autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter' && token.trim()) connect(); }} />
          </div>
          {(localError || acc.error) && <div className="cloud-error"><AlertTriangle size={15} /> {localError || acc.error}</div>}
          <button className="btn" onClick={connect} disabled={busy || !token.trim()}>{busy ? <RefreshCw size={15} className="vinyl-spin" /> : <Github size={15} />} {busy ? 'Connecting…' : 'Connect & sync'}</button>
          <div className="cloud-note"><ShieldCheck size={14} /> The token is stored only in this browser and is sent only to GitHub. Use a token scoped to <b>repo</b> (or a fine-grained token with Contents read/write). Revoke it anytime in GitHub settings.</div>
        </div>
      ) : (
        <>
          <div className="settings-section">
            <div className="cloud-id">
              {acc.avatar ? <img src={acc.avatar} alt="" className="cloud-avatar" /> : <div className="cloud-avatar fallback"><Github size={22} /></div>}
              <div style={{ minWidth: 0 }}>
                <div className="cloud-login">{acc.login}</div>
                <a className="cloud-repo" href={cloudRepoUrl(acc.owner)} target="_blank" rel="noreferrer"><Github size={13} /> {acc.owner}/{CLOUD_REPO} <ExternalLink size={12} /></a>
              </div>
              <StatusPill status={acc.status} />
            </div>
            {acc.error && <div className="cloud-error"><AlertTriangle size={15} /> {acc.error}</div>}
            <div className="cloud-stats">
              <div><span>Last download</span><b>{acc.lastPullAt ? formatRelative(acc.lastPullAt) : '—'}</b></div>
              <div><span>Last upload</span><b>{acc.lastPushAt ? formatRelative(acc.lastPushAt) : '—'}</b></div>
            </div>
            <div className="cloud-actions">
              <button className="btn" onClick={() => account.syncNow(true)} disabled={acc.status === 'syncing'}><RefreshCw size={15} className={acc.status === 'syncing' ? 'vinyl-spin' : ''} /> Sync now</button>
              <button className="btn secondary" onClick={() => { if (confirm('Upload this device\u2019s library to the cloud, replacing the cloud copy?')) account.forcePush(); }}><Upload size={15} /> Upload this device</button>
              <button className="btn secondary" onClick={() => { if (confirm('Replace this device\u2019s library with the cloud copy? Local changes not yet synced will be lost.')) account.forcePull(); }}><Download size={15} /> Restore from cloud</button>
            </div>
          </div>

          <div className="settings-section">
            <h3><RefreshCw size={17} /> Automatic sync</h3>
            <div className="setting-row">
              <div><div className="setting-label">Auto-sync</div><div className="setting-desc">Upload changes a few seconds after they happen, and check for updates periodically.</div></div>
              <div className="setting-control"><label className="switch"><input type="checkbox" checked={acc.autoSync} onChange={(e) => account.setAutoSync(e.target.checked)} /><span className="slider" /></label></div>
            </div>
            <div className="setting-row">
              <div><div className="setting-label">Check interval</div><div className="setting-desc">How often to look for changes from your other devices.</div></div>
              <div className="setting-control">
                <select className="select" value={acc.intervalMinutes} onChange={(e) => account.setInterval(Number(e.target.value))} style={{ width: 130 }}>
                  {[1, 2, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
                </select>
              </div>
            </div>
            <div className="cloud-note"><CheckCircle2 size={14} /> Changes merge automatically across devices — playlists, likes, follows and listening history combine; deletions propagate too.</div>
          </div>

          <div className="settings-section">
            <h3><Smartphone size={17} /> Use on another device</h3>
            <ol className="cloud-steps">
              <li>Open <b>vinyl</b> on the other phone/computer.</li>
              <li>Go to <b>Cloud account</b> and paste the same GitHub token.</li>
              <li>Vinyl downloads your library and keeps it in sync from then on.</li>
            </ol>
            <button className="btn ghost" onClick={() => { if (confirm('Sign out on this device? Your local library stays here; the cloud copy is untouched.')) account.signOut(); }}><LogOut size={15} /> Sign out on this device</button>
          </div>
        </>
      )}
    </div>
  );
}
