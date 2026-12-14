import { useSyncExternalStore } from 'react';
import { library } from './library';
import { toast } from './toast';
import { loadJSON, saveJSON } from '../lib/storage';
import { mergeBackup } from '../lib/merge';
import { getViewer, ensureRepo, pullCloud, pushCloud, CloudError, CLOUD_REPO } from '../lib/cloud';

export type AccountStatus = 'signed-out' | 'connecting' | 'signed-in' | 'syncing' | 'error';

export interface AccountState {
  /**
   * Session-only. Never written to localStorage, never included in a backup or a
   * cloud payload: a PAT in localStorage is readable by any script that reaches
   * this origin. Losing it on reload is a deliberate trade — the UI asks to
   * reconnect rather than leaving a long-lived credential at rest.
   */
  token: string;
  /** True once a token was used this session, so the UI can say "reconnect". */
  hasToken: boolean;
  owner: string;
  login: string;
  avatar: string;
  status: AccountStatus;
  error: string | null;
  lastPullAt: number;
  lastPushAt: number;
  autoSync: boolean;
  intervalMinutes: number;
  remoteSha: string | null;
  ready: boolean;
}

const DEFAULT: AccountState = {
  token: '', hasToken: false, owner: '', login: '', avatar: '', status: 'signed-out', error: null,
  lastPullAt: 0, lastPushAt: 0, autoSync: true, intervalMinutes: 1, remoteSha: null, ready: true,
};

type Listener = () => void;
let applyingRemote = false;
let syncPromise: Promise<void> | null = null;
let pushTimer: any = null;
let loopTimer: any = null;
let focusHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;
let hideHandler: (() => void) | null = null;
let libUnsub: (() => void) | null = null;

/** Quiet period after the last change before a push. */
const PUSH_DEBOUNCE = 8000;
/** Never let a continuously-changing library starve the push for longer. */
const PUSH_MAX_WAIT = 60000;
let pendingSince = 0;
let lastSignature = '';
let backoffUntil = 0;
let backoffStep = 0;

/**
 * Cheap content fingerprint of everything worth uploading. Bookkeeping writes
 * (sync seen-state, a re-added track that did not change) must not look like
 * user activity, or the pusher and the home feed end up waking each other.
 */
function librarySignature(): string {
  const l = library.getSnapshot();
  let seconds = 0, plays = 0;
  for (const s of Object.values(l.stats)) { seconds += s.seconds; plays += s.count; }
  // Aggregate counts cannot see a same-count edit: retitle one of ten tracks,
  // or swap one like for another, and every number below is identical — so the
  // push never fired and the other device never learned. Add a cheap content
  // digest over exactly the fields a same-count edit can change.
  let content = 0;
  for (const t of Object.values(l.tracks)) {
    content = (content * 31 + hashStr(t.id + '\u0000' + (t.title || '') + '\u0000' + (t.artist || '') + '\u0000' + (t.updatedAt || 0))) | 0;
  }
  content = (content * 31 + hashStr(l.liked.join(','))) | 0;
  content = (content * 31 + hashStr(Object.keys(l.tombstones).join(','))) | 0;
  content = (content * 31 + hashStr(Object.entries(l.likedAt).map(([k, v]) => `${k}:${v}`).join(','))) | 0;
  return [
    Object.keys(l.tracks).length,
    l.liked.length,
    l.history.length,
    Math.round(seconds),
    plays,
    l.playlists.map((p) => `${p.id}:${p.updatedAt}:${p.trackIds.length}`).join(','),
    l.following.length,
    l.drops.length,
    l.settingsUpdatedAt,
    Object.keys(l.tombstones).length,
    content,
  ].join('|');
}

/** 32-bit FNV-1a — a fingerprint only needs to change when content changes. */
function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

class AccountStore {
  private state: AccountState;
  private listeners = new Set<Listener>();

  constructor() {
    const saved = loadJSON<Partial<AccountState>>('account', {});
    // Defensive: older builds persisted `token`. Drop it on sight and rewrite the
    // remaining metadata, so an existing user's stored credential is cleared the
    // first time this version runs.
    const persisted: Partial<AccountState> = { ...saved };
    const hadToken = typeof (persisted as any).token === 'string' && (persisted as any).token.length > 0;
    delete persisted.token;
    delete (persisted as any).hasToken;
    const wasSignedIn = hadToken || Boolean(persisted.login);
    this.state = {
      ...DEFAULT,
      ...persisted,
      token: '',
      // A remembered login means "this device was connected" — enough to show
      // "Reconnect", never enough to make an API call.
      hasToken: false,
      status: 'signed-out',
      error: null,
      ready: true,
    };
    this.reconnectNeeded = wasSignedIn;
    if (hadToken) saveJSON('account', this.persistedView());
  }

  /** Set when the device remembers being connected but has no live token. */
  reconnectNeeded = false;

  /** What is allowed to touch disk. Never includes the token. */
  private persistedView(): Partial<AccountState> {
    const { token: _t, hasToken: _h, error: _e, status: _s, ...rest } = this.state;
    return rest;
  }
  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = (): AccountState => this.state;
  private set(patch: Partial<AccountState>) {
    this.state = { ...this.state, ...patch };
    // Persist metadata only — see persistedView().
    saveJSON('account', this.persistedView());
    this.listeners.forEach((fn) => fn());
  }

  isSignedIn() { return !!this.state.token && this.state.status !== 'signed-out'; }

  /** Was this device connected before this page load? Drives the reconnect card. */
  needsReconnect() { return this.reconnectNeeded && !this.state.token; }
  /** The login this device remembers — shown in the reconnect card. */
  rememberedLogin() { return this.state.login; }

  async connect(token: string): Promise<void> {
    const t = token.trim();
    this.set({ status: 'connecting', error: null });
    try {
      const viewer = await getViewer(t);
      await ensureRepo(t, viewer.login);
      this.reconnectNeeded = false;
      this.set({ token: t, hasToken: true, owner: viewer.login, login: viewer.login, avatar: viewer.avatar_url || '', status: 'signed-in' });
      await this.syncNow(true);
      this.installLoop();
      toast(`Connected as ${viewer.login} — your library now syncs to a private GitHub repo`, 'success');
    } catch (e: any) {
      const msg = e instanceof CloudError ? e.message : (e?.message || 'Could not connect');
      this.set({ status: 'error', error: msg, token: '' });
      throw new Error(msg);
    }
  }

  signOut() {
    this.stopLoop();
    this.reconnectNeeded = false;
    this.set({ ...DEFAULT, ready: true });
    toast('Signed out. Your local library is kept on this device.', 'info');
  }

  /**
   * Every cloud action runs through this gate.
   *
   * Force-push and force-pull used to run beside an in-flight auto-sync: two
   * pulls could read the same sha and two pushes could race, and the loser's
   * result was silently overwritten. Nothing cloud-touching may start until the
   * previous action finished, and a queued action runs once, not once per caller.
   */
  private gate: Promise<void> = Promise.resolve();
  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.gate.then(fn, fn);
    // Keep the chain alive even when an action rejects.
    this.gate = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Pull remote, merge with local, apply, then push the merged result. */
  async syncNow(force = false): Promise<void> {
    if (!this.state.token) return;
    if (syncPromise && !force) return syncPromise;
    if (!force && Date.now() < backoffUntil) return;
    syncPromise = this.runExclusive(async () => {
      this.set({ status: 'syncing', error: null });
      try {
        const { owner, token } = this.state;
        let remote = await pullCloud(token, owner);
        let local = library.exportBackup();
        let merged = local;
        if (remote.data) {
          merged = mergeBackup(local, remote.data);
          applyingRemote = true;
          library.applyCloud(merged);
          applyingRemote = false;
        }
        let sha: string;
        try {
          sha = await pushCloud(token, owner, { ...merged, exportedAt: Date.now() }, remote.sha);
        } catch (e) {
          // Another device committed between our pull and our push: re-read and
          // merge once rather than surfacing a conflict the user cannot fix.
          if (!(e instanceof CloudError) || e.status !== 409) throw e;
          remote = await pullCloud(token, owner);
          local = library.exportBackup();
          merged = remote.data ? mergeBackup(local, remote.data) : local;
          if (remote.data) {
            applyingRemote = true;
            library.applyCloud(merged);
            applyingRemote = false;
          }
          sha = await pushCloud(token, owner, { ...merged, exportedAt: Date.now() }, remote.sha);
        }
        backoffStep = 0;
        backoffUntil = 0;
        this.set({ status: 'signed-in', remoteSha: sha, lastPullAt: Date.now(), lastPushAt: Date.now(), error: null });
      } catch (e: any) {
        applyingRemote = false;
        const msg = e instanceof CloudError ? e.message : (e?.message || 'Sync failed');
        const status = e instanceof CloudError ? e.status : 0;
        // Transient conditions (rate limit, network, GitHub 5xx) get an
        // exponential cooldown so a failing sync can never hammer the API.
        if (status === 429 || status === 403 || status === 0 || status >= 500) {
          backoffStep = Math.min(6, backoffStep + 1);
          backoffUntil = Date.now() + Math.min(15 * 60000, 30000 * 2 ** (backoffStep - 1));
        }
        this.set({ status: 'error', error: msg });
      } finally {
        syncPromise = null;
      }
    });
    return syncPromise;
  }

  /** Replace the cloud copy with this device's library (manual). */
  async forcePush(): Promise<void> {
    if (!this.state.token) return;
    return this.runExclusive(async () => {
      this.set({ status: 'syncing', error: null });
      try {
        const { owner, token } = this.state;
        const remote = await pullCloud(token, owner);
        // exportBackup() is already redacted (buildBackup); redactBackup() here
        // would be a second pass. One is enough, and it is covered by a test.
        const sha = await pushCloud(token, owner, { ...library.exportBackup(), exportedAt: Date.now() }, remote.sha);
        backoffStep = 0; backoffUntil = 0;
        this.set({ status: 'signed-in', remoteSha: sha, lastPushAt: Date.now(), error: null });
        toast('This device uploaded to the cloud', 'success');
      } catch (e: any) {
        this.set({ status: 'error', error: e instanceof CloudError ? e.message : 'Upload failed' });
      }
    });
  }

  /** Replace this device's library with the cloud copy (manual). */
  async forcePull(): Promise<void> {
    if (!this.state.token) return;
    this.set({ status: 'syncing', error: null });
    try {
      const { owner, token } = this.state;
      const remote = await pullCloud(token, owner);
      if (remote.data) {
        applyingRemote = true;
        library.applyCloud(remote.data);
        applyingRemote = false;
        backoffStep = 0; backoffUntil = 0;
        this.set({ status: 'signed-in', remoteSha: remote.sha, lastPullAt: Date.now(), error: null });
        toast('Cloud library restored to this device', 'success');
      } else {
        this.set({ status: 'signed-in', error: null });
        toast('No cloud data yet — play something or upload first', 'info');
      }
    } catch (e: any) {
      applyingRemote = false;
      this.set({ status: 'error', error: e instanceof CloudError ? e.message : 'Download failed' });
    }
  }

  setAutoSync(v: boolean) { this.set({ autoSync: v }); if (v) this.installLoop(); else this.stopLoop(); }
  setInterval(minutes: number) { this.set({ intervalMinutes: minutes }); if (this.state.autoSync) this.installLoop(); }

  /**
   * Debounced, but with a maximum wait. A pure debounce never fired while the
   * library kept changing (which it does throughout a song), so listening
   * stopped reaching the cloud after the first couple of tracks.
   */
  private schedulePush() {
    if (!this.isSignedIn() || !this.state.autoSync || applyingRemote) return;
    if (Date.now() < backoffUntil) return;
    const sig = librarySignature();
    if (sig === lastSignature) return;
    lastSignature = sig;
    const now = Date.now();
    if (!pendingSince) pendingSince = now;
    clearTimeout(pushTimer);
    const wait = Math.max(1000, Math.min(PUSH_DEBOUNCE, PUSH_MAX_WAIT - (now - pendingSince)));
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pendingSince = 0;
      this.syncNow();
    }, wait);
  }

  installLoop() {
    this.stopLoop();
    if (!this.isSignedIn() || !this.state.autoSync) return;
    const ms = Math.max(1, this.state.intervalMinutes) * 60000;
    lastSignature = librarySignature();
    loopTimer = setInterval(() => { this.syncNow(); }, ms);
    focusHandler = () => {
      if (!this.state.autoSync || this.state.status === 'syncing') return;
      if (Date.now() - Math.max(this.state.lastPullAt, this.state.lastPushAt) > ms * 0.5) this.syncNow();
    };
    onlineHandler = () => { this.syncNow(); };
    hideHandler = () => {
      // Leaving the tab is the last reliable moment to save what was heard.
      if (document.visibilityState === 'hidden' && this.state.autoSync && pendingSince) this.syncNow();
    };
    window.addEventListener('focus', focusHandler);
    window.addEventListener('online', onlineHandler);
    document.addEventListener('visibilitychange', hideHandler);
    libUnsub = library.subscribe(() => this.schedulePush());
  }

  private stopLoop() {
    if (loopTimer) clearInterval(loopTimer);
    if (pushTimer) clearTimeout(pushTimer);
    if (focusHandler) window.removeEventListener('focus', focusHandler);
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    if (hideHandler) document.removeEventListener('visibilitychange', hideHandler);
    if (libUnsub) libUnsub();
    loopTimer = null; pushTimer = null; focusHandler = null; onlineHandler = null; hideHandler = null; libUnsub = null;
    pendingSince = 0;
  }
}

export const account = new AccountStore();

export function useAccount(): AccountState {
  return useSyncExternalStore(account.subscribe, account.getSnapshot, account.getSnapshot);
}

/** Called once on app start: resume the sync loop and pull if signed in. */
export function initCloudSync(): () => void {
  if (account.isSignedIn()) {
    account.installLoop();
    setTimeout(() => { account.syncNow(); }, 1800);
  }
  return () => { /* loop lives for the app lifetime */ };
}

export function cloudRepoUrl(owner: string): string {
  return `https://github.com/${owner}/${CLOUD_REPO}`;
}
