import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud, Github, ShieldCheck, RefreshCw, Upload, Download, LogOut, ExternalLink, CheckCircle2,
  AlertTriangle, Smartphone, KeyRound, Sparkles, Link2, Radio, FileUp, Trash2, Music4, ListMusic, Heart,
  ChevronDown, HelpCircle, ExternalLink as ExtLink2,
} from 'lucide-react';
import { useAccount, account, cloudRepoUrl } from '../state/account';
import { useLibrary } from '../state/library';
import { formatRelative } from '../lib/format';
import { CLOUD_REPO } from '../lib/cloud';
import { useTasteSync, tasteSync, detectLinkProvider, PROVIDER_LABEL, type SyncProvider } from '../lib/tasteSync';
import { toast } from '../state/toast';
import { Button } from '../components/ui/button';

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

/** Retractable "how do I do this" panel — tiny, quiet, keyboard accessible. */
function Guide({
  id,
  title,
  summary,
  steps,
  footnote,
}: {
  id: string;
  title: string;
  summary?: string;
  steps: React.ReactNode[];
  footnote?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const key = `vinyl:guide:${id}`;
  useEffect(() => {
    try { if (localStorage.getItem(key) === '1') setOpen(true); } catch { /* ignore */ }
  }, [key]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(key, next ? '1' : '0'); } catch { /* ignore */ }
  };
  return (
    <div className={`guide ${open ? 'open' : ''}`} data-guide={id}>
      <button className="guide-head" onClick={toggle} aria-expanded={open} aria-controls={`guide-body-${id}`}>
        <HelpCircle size={15} />
        <span className="guide-title">{title}</span>
        {summary && !open && <span className="guide-summary">{summary}</span>}
        <ChevronDown size={15} className="guide-chev" />
      </button>
      {open && (
        <div className="guide-body" id={`guide-body-${id}`}>
          <ol className="guide-steps">
            {steps.map((st, i) => <li key={i}>{st}</li>)}
          </ol>
          {footnote && <div className="guide-foot">{footnote}</div>}
        </div>
      )}
    </div>
  );
}

function InlineError({ msg, onDismiss }: { msg: string | null; onDismiss?: () => void }) {
  if (!msg) return null;
  return (
    <div className="cloud-error inline" role="alert">
      <AlertTriangle size={15} /> <span>{msg}</span>
      {onDismiss && <button className="link-btn" onClick={onDismiss}>Dismiss</button>}
    </div>
  );
}

function CloudPanel() {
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
    <>
      <div className="cloud-hero">
        <Cloud size={30} />
        <div>
          <h3>Free forever. No third-party cloud.</h3>
          <p>Your <b>GitHub account is your Vinyl account</b>. Your library is stored in a <b>private repository you own</b> (<code>{CLOUD_REPO}</code>) and synced through GitHub's free API. No servers to host, no trials, no subscriptions.</p>
        </div>
      </div>

      {!signedIn && account.needsReconnect() && (
        <div className="settings-section reconnect-card">
          <h3><ShieldCheck size={17} /> Reconnect to keep syncing</h3>
          <p className="setting-desc">
            This device was connected{account.rememberedLogin() ? <> as <b>{account.rememberedLogin()}</b></> : null}, but the
            token is not kept between visits — that is deliberate, so a stored credential can never be stolen from this browser.
            Paste it again below and syncing resumes exactly where it left off.
          </p>
        </div>
      )}

      {!signedIn ? (
        <div className="settings-section">
          <h3><Github size={17} /> Connect your GitHub account</h3>
          <Guide
            id="github-token"
            title="How to create the GitHub token (60 seconds)"
            summary="No app to install, revoke anytime"
            steps={[
              <>Press <b>Create a token on GitHub</b> below — it opens the token page with the <b>repo</b> scope already ticked.</>,
              <>Scroll down, pick an expiry (90 days is fine), press <b>Generate token</b>.</>,
              <>Copy the <code>github_pat_…</code> value <b>once</b> — GitHub never shows it again.</>,
              <>Paste it in the field below and press <b>Connect &amp; sync</b>. Repeat on your other device with the same token.</>,
            ]}
            footnote="The token only touches your own private Vinyl repository. Sign out or revoke it in GitHub settings at any time."
          />
          <a className="btn secondary" href={TOKEN_URL} target="_blank" rel="noreferrer"><KeyRound size={15} /> Create a token on GitHub <ExternalLink size={13} /></a>
          <div className="form-field" style={{ marginTop: 16 }}>
            <label>GitHub token</label>
            <input className="input" type="password" aria-label="GitHub token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_… or ghp_…" autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter' && token.trim()) connect(); }} />
          </div>
          <InlineError msg={localError || acc.error} onDismiss={() => setLocalError(null)} />
          <Button onClick={connect} disabled={busy || !token.trim()}>{busy ? <RefreshCw size={15} className="vinyl-spin" /> : <Github size={15} />} {busy ? 'Connecting…' : 'Connect & sync'}</Button>
          <div className="cloud-note"><ShieldCheck size={14} /><span>The token is kept <b>in memory for this session only</b> — it is never written to this browser's storage, never included in a backup, and sent only to GitHub. Reconnecting after a reload takes one paste. Use a fine-grained token limited to a single repository with <b>Contents: read &amp; write</b>. Revoke it anytime in GitHub settings.</span></div>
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
            <div className="cloud-note"><CheckCircle2 size={14} /><span>Changes merge automatically across devices — playlists, likes, follows and listening history combine; deletions propagate too.</span></div>
          </div>

          <div className="settings-section">
            <h3><Smartphone size={17} /> Use on another device</h3>
            <Guide
            id="github-token"
            title="How to create the GitHub token (60 seconds)"
            summary="No app to install, revoke anytime"
            steps={[
              <>Press <b>Create a token on GitHub</b> below — it opens the token page with the <b>repo</b> scope already ticked.</>,
              <>Scroll down, pick an expiry (90 days is fine), press <b>Generate token</b>.</>,
              <>Copy the <code>github_pat_…</code> value <b>once</b> — GitHub never shows it again.</>,
              <>Paste it in the field below and press <b>Connect &amp; sync</b>. Repeat on your other device with the same token.</>,
            ]}
            footnote="The token only touches your own private Vinyl repository. Sign out or revoke it in GitHub settings at any time."
          />
          <ol className="cloud-steps">
              <li>Open <b>Vinyl</b> on the other phone/computer.</li>
              <li>Go to <b>Account</b> and paste the same GitHub token.</li>
              <li>Vinyl downloads your library and keeps it in sync from then on.</li>
            </ol>
            <button className="btn ghost" onClick={() => { if (confirm('Sign out on this device? Your local library stays here; the cloud copy is untouched.')) account.signOut(); }}><LogOut size={15} /> Sign out on this device</button>
          </div>
        </>
      )}
    </>
  );
}

function SourceRow({ src, onRemove }: { src: { id: string; label: string; username?: string; url?: string; fileName?: string; artists: number; tracks: number; totalPlays: number; syncedAt: number; error?: string }; onRemove: () => void }) {
  const detail = src.username ? `@${src.username}` : src.fileName || src.url || '';
  return (
    <div className="ts-source">
      <div className="ts-source-main">
        <span className="ts-source-label">{src.label}</span>
        <span className="ts-source-detail" title={detail}>{detail}</span>
      </div>
      <div className="ts-source-stats">
        <span><Music4 size={12} /> {src.tracks}</span>
        <span><ListMusic size={12} /> {src.artists}</span>
        <span className={src.error ? 'ts-err' : ''} title={src.error || ''}>{src.error ? 'error' : formatRelative(src.syncedAt)}</span>
      </div>
      <button className="icon-btn" onClick={onRemove} aria-label={`Remove ${src.label}`} title="Remove this source"><Trash2 size={14} /></button>
    </div>
  );
}

/** The connect ring is keyed to the exact provider being connected, so a busy
 *  sync elsewhere can never leave this button spinning forever. */
function useStaleBusy(isBusy: boolean, reset: () => void, ms = 25_000) {
  useEffect(() => {
    if (!isBusy) return;
    const t = setTimeout(reset, ms);
    return () => clearTimeout(t);
  }, [isBusy, reset, ms]);
}

function TastePanel() {
  const lib = useLibrary();
  const ts = useTasteSync();
  const [provider, setProvider] = useState<SyncProvider>('lastfm');
  const [username, setUsername] = useState('');
  const [link, setLink] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const detected = useMemo(() => detectLinkProvider(link.trim()), [link]);
  const busy = Boolean(ts.busy);
  const liveBusy = Boolean(ts.busy?.startsWith('live:'));
  const linkBusy = Boolean(ts.busy?.startsWith('link:'));
  const fileBusyNow = Boolean(ts.busy?.startsWith('file:'));
  const sources = [...ts.live, ...ts.links, ...ts.files];

  // If the provider never answers (iOS Safari keeps the fetch pending when the
  // tab is backgrounded), abort it, drop the busy flag and say why — instead of
  // leaving the connect ring spinning forever.
  useStaleBusy(liveBusy, () => { tasteSync.cancelConnect(); setError('That took too long — the listening service did not answer. Try again.'); }, 20_000);
  useStaleBusy(linkBusy, () => { tasteSync.cancelConnect(); setError('That link took too long to read. Try again, or drop an export file.'); }, 45_000);

  // Leaving the page (or backgrounding it) must never leave a ring spinning.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') tasteSync.cancelConnect(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); tasteSync.cancelConnect(); };
  }, []);

  const addLive = async () => {
    setError(null);
    try { await tasteSync.addLive(provider, username); setUsername(''); toast(`${PROVIDER_LABEL[provider]} taste synced`, 'success'); }
    catch (e: any) { setError(e?.message || 'Sync failed'); }
  };
  const addLink = async () => {
    setError(null);
    try { await tasteSync.addLink(link); setLink(''); toast('Taste seeded from that link', 'success'); }
    catch (e: any) { setError(e?.message || 'Could not read that link'); }
  };
  const addFiles = async (files: FileList | File[]) => {
    setError(null);
    let ok = 0;
    for (const f of Array.from(files).slice(0, 12)) {
      try { await tasteSync.addFile(f); ok += 1; }
      catch (e: any) { setError(e?.message || `Could not read ${f.name}`); }
    }
    if (ok) toast(`Imported ${ok} file${ok === 1 ? '' : 's'} into your taste profile`, 'success');
  };

  return (
    <>
      <div className="cloud-hero">
        <Sparkles size={28} />
        <div>
          <h3>Bring your listening history from anywhere.</h3>
          <p>Three ways in — paste a <b>share link</b>, connect a <b>username</b> for live sync, or <b>drop an export file</b>. Everything lands in your private library as play counts, likes and follows, so your mixes, Home and Library learn your taste in seconds.</p>
        </div>
      </div>

      {/* 1 — Live continuous sync */}
      <div className="settings-section ts-card">
        <h3><Radio size={17} /> Live continuous sync <span className="ts-badge">auto {ts.intervalMinutes}m</span></h3>
        <div className="setting-desc" style={{ marginBottom: 12 }}>Connect your Last.fm or ListenBrainz username once — Vinyl keeps pulling your scrobbles in the background. No password, no OAuth, nothing to install.</div>
        <Guide
          id="lastfm"
          title={`How to connect your ${provider === 'lastfm' ? 'Last.fm' : 'ListenBrainz'} account`}
          summary="3 short steps · no password needed"
          steps={provider === 'lastfm' ? [
            <>Open <a href="https://www.last.fm/home" target="_blank" rel="noreferrer">last.fm <ExtLink2 size={11} /></a> and sign in (or make a free account).</>,
            <>Click your avatar → <b>Settings</b> → your profile page shows your <b>username</b> in the address bar: <code>last.fm/user/yourname</code>.</>,
            <>Copy that name (or just paste the whole profile link here — Vinyl understands both) and press <b>Connect</b>. Scrobbling must be on: check <b>Settings → Applications</b> shows a connected scrobbler, or use Vinyl itself as the player.</>,
          ] : [
            <>Create a free account at <a href="https://listenbrainz.org" target="_blank" rel="noreferrer">listenbrainz.org <ExtLink2 size={11} /></a>.</>,
            <>Your username is at <b>listenbrainz.org/user/yourname</b> — copy the last part.</>,
            <>Press <b>Connect</b>. If nothing shows up, play a few songs in Vinyl or connect a scrobbler in <b>Settings → Music services</b> on ListenBrainz first.</>,
          ]}
          footnote="Vinyl only reads public listening data through the provider's public API. There is no login, no token and no permission to your account."
        />
        <div className="ts-row">
          <select className="select" value={provider} onChange={(e) => setProvider(e.target.value as SyncProvider)} style={{ width: 160 }} aria-label="Taste sync provider">
            <option value="lastfm">Last.fm</option>
            <option value="listenbrainz">ListenBrainz</option>
          </select>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={provider === 'lastfm' ? 'Last.fm username or profile link' : 'ListenBrainz username or profile link'}
            aria-label="Username"
            onKeyDown={(e) => { if (e.key === 'Enter' && username.trim()) addLive(); }}
            style={{ flex: '1 1 200px' }}
          />
          <button className="btn" onClick={addLive} disabled={busy || !username.trim()} aria-busy={liveBusy}>
            {liveBusy ? <RefreshCw size={15} className="vinyl-spin" /> : <Radio size={15} />} {liveBusy ? 'Connecting…' : 'Connect'}
          </button>
        </div>
        <InlineError msg={error || ts.errorFor('live')} onDismiss={() => { setError(null); ts.clearError('live'); }} />
        <div className="ts-toggle-row">
          <label className="switch"><input type="checkbox" checked={ts.autoSync} onChange={(e) => tasteSync.setAutoSync(e.target.checked)} /><span className="slider" /></label>
          <span className="setting-desc">Keep syncing in the background every</span>
          <select className="select" value={ts.intervalMinutes} onChange={(e) => tasteSync.setIntervalMinutes(Number(e.target.value))} style={{ width: 100 }} aria-label="Live sync interval">
            {[5, 15, 30, 60, 180].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </div>
        {ts.live.length > 0 && (
          <div className="ts-list">
            {ts.live.map((s) => <SourceRow key={s.id} src={s} onRemove={() => tasteSync.removeSource(s.id)} />)}
          </div>
        )}
      </div>

      {/* 2 — 1-paste share link */}
      <div className="settings-section ts-card">
        <h3><Link2 size={17} /> 1-paste share link</h3>
        <div className="setting-desc" style={{ marginBottom: 12 }}>Share → Copy link from a public YouTube Music, Apple Music or Deezer playlist or artist page. For Spotify, use Exportify → CSV (import accepts a paste) - Spotify blocks web apps from reading track lists.</div>
        <Guide
          id="share-link"
          title="Where do I find a share link?"
          summary="Spotify · YouTube Music · Apple Music · Deezer"
          steps={[
            <><b>Spotify</b> — open a playlist or artist → <b>⋯</b> → <b>Share</b> → <b>Copy link</b> (not “Copy link to song”).</>,
            <><b>YouTube Music</b> — open a playlist → <b>⋮</b> → <b>Share</b> → <b>Copy link</b>. The link must contain <code>?list=</code>.</>,
            <><b>Apple Music</b> — <b>⋯</b> → <b>Share</b> → <b>Copy link</b>. Links look like <code>music.apple.com/…/playlist/…/pl.xxxx</code>.</>,
            <><b>Deezer</b> — <b>⋯</b> → <b>Share</b> → <b>Copy link</b>.</>,
          ]}
          footnote="The playlist must be public. Spotify stopped exposing playlist track lists to web apps in 2026 — for Spotify use Exportify → CSV (Import → CSV accepts a paste), or add your own proxy in Settings → Custom proxy."
        />
        <div className="ts-row">
          <input
            className="input"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://open.spotify.com/playlist/…"
            aria-label="Playlist share link"
            onKeyDown={(e) => { if (e.key === 'Enter' && link.trim()) addLink(); }}
            style={{ flex: '1 1 260px' }}
          />
          <button className="btn" onClick={addLink} disabled={busy || !link.trim()}>
            {linkBusy ? <RefreshCw size={15} className="vinyl-spin" /> : <Link2 size={15} />} {linkBusy ? 'Reading…' : 'Seed taste'}
          </button>
        </div>
        <InlineError msg={ts.errorFor('link')} onDismiss={() => ts.clearError('link')} />
        <div className="ts-provider-chips">
          {(['spotify', 'youtube', 'applemusic', 'deezer'] as const).map((p) => (
            <span key={p} className={`ts-chip ${detected === p ? 'active' : ''}`}>{PROVIDER_LABEL[p]}</span>
          ))}
        </div>
        {ts.links.length > 0 && (
          <div className="ts-list">
            {ts.links.map((s) => <SourceRow key={s.id} src={s} onRemove={() => tasteSync.removeSource(s.id)} />)}
          </div>
        )}
      </div>

      {/* 3 — Local file drop */}
      <div className="settings-section ts-card">
        <h3><FileUp size={17} /> Drop an export file</h3>
        <div
          className={`ts-drop ${dragOver ? 'over' : ''} ${fileBusyNow ? 'busy' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files); }}
          onClick={() => fileRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
        >
          <FileUp size={22} />
          <div>
            <strong>Drop files here, or tap to choose</strong>
            <span>Spotify <code>StreamingHistory_music*.json</code> / <code>YourLibrary.json</code> · Exportify CSV · Apple Music XML/CSV · YouTube Music Takeout CSV/JSON</span>
          </div>
          <input
            ref={fileRef}
            type="file"
            aria-label="Import your listening history export"
            accept=".json,.csv,.xml,.txt,application/json,text/csv,text/xml"
            multiple
            hidden
            onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }}
          />
        </div>
        <InlineError msg={ts.errorFor('file')} onDismiss={() => ts.clearError('file')} />
        <Guide
          id="exports"
          title="How to export your listening history"
          summary="Spotify · Apple Music · YouTube Music"
          steps={[
            <><b>Spotify</b> — <a href="https://www.spotify.com/account/privacy/" target="_blank" rel="noreferrer">spotify.com/account/privacy <ExtLink2 size={11} /></a> → <b>Download your data</b> → request <b>Extended streaming history</b>. Arrives by email in a few days; drop the <code>StreamingHistory_music_*.json</code> files (or <code>YourLibrary.json</code>).</>,
            <><b>Exportify</b> (fastest) — <a href="https://exportify.net" target="_blank" rel="noreferrer">exportify.net <ExtLink2 size={11} /></a> → Export any playlist as CSV.</>,
            <><b>Apple Music</b> — macOS Music app → <b>File → Library → Export Library…</b> (XML), or privacy.apple.com → <b>Get a copy of your data</b>.</>,
            <><b>YouTube Music</b> — <a href="https://takeout.google.com" target="_blank" rel="noreferrer">takeout.google.com <ExtLink2 size={11} /></a> → select only <b>YouTube and YouTube Music</b> → JSON or CSV.</>,
          ]}
          footnote="Files are parsed locally in this browser. Nothing is uploaded anywhere."
        />
        {ts.files.length > 0 && (
          <div className="ts-list">
            {ts.files.map((s) => <SourceRow key={s.id} src={s} onRemove={() => tasteSync.removeSource(s.id)} />)}
          </div>
        )}
      </div>

      <InlineError msg={ts.errorFor('file')} onDismiss={() => ts.clearError('file')} />
      {ts.progress && (
        <div className="cloud-note"><RefreshCw size={14} className="vinyl-spin" /><span>{ts.progress.label} ({ts.progress.done}/{ts.progress.total})</span></div>
      )}

      <div className="settings-section">
        <h3><CheckCircle2 size={17} /> What Vinyl learned</h3>
        <div className="cloud-stats">
          <div><span>Sources</span><b>{sources.length}</b></div>
          <div><span>Last sync</span><b>{ts.lastAt ? formatRelative(ts.lastAt) : '—'}</b></div>
          <div><span>Tracks played</span><b>{Object.values(lib.stats).reduce((n, s) => n + (s.count || 0), 0)}</b></div>
          <div><span>Artists followed</span><b>{lib.following.length}</b></div>
          <div><span>Liked songs</span><b><Heart size={12} /> {lib.liked.length}</b></div>
        </div>
        {sources.length > 0 && (
          <button className="btn ghost" onClick={() => { if (confirm('Remove all synced external taste sources? Your own listening history stays untouched.')) tasteSync.clearAll(); }}>
            <Trash2 size={15} /> Remove all synced sources
          </button>
        )}
      </div>
    </>
  );
}

export default function Account() {
  const acc = useAccount();
  const ts = useTasteSync();
  const [tab, setTab] = useState<'cloud' | 'taste'>('cloud');
  const sources = ts.live.length + ts.links.length + ts.files.length;

  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Account</h1>
          <div className="page-sub">Cloud library sync and taste from Spotify, YouTube Music, Apple Music, Deezer, Last.fm &amp; ListenBrainz — all in one place.</div>
        </div>
        <StatusPill status={acc.status} />
      </div>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'cloud'} className={`tab ${tab === 'cloud' ? 'active' : ''}`} onClick={() => setTab('cloud')}>
          <Cloud size={15} style={{ verticalAlign: -2, marginRight: 6 }} /> Cloud sync
        </button>
        <button role="tab" aria-selected={tab === 'taste'} className={`tab ${tab === 'taste' ? 'active' : ''}`} onClick={() => setTab('taste')}>
          <Sparkles size={15} style={{ verticalAlign: -2, marginRight: 6 }} /> Taste sync
          {sources > 0 && <span className="ts-count">{sources}</span>}
        </button>
      </div>

      {tab === 'cloud' ? <CloudPanel /> : <TastePanel />}
    </div>
  );
}
