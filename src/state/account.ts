import { useSyncExternalStore } from 'react';
import { library } from './library';
import { toast } from './toast';
import { loadJSON, saveJSON } from '../lib/storage';
import { mergeBackup } from '../lib/merge';
import { getViewer, ensureRepo, pullCloud, pushCloud, CloudError, CLOUD_REPO } from '../lib/cloud';

export type AccountStatus = 'signed-out' | 'connecting' | 'signed-in' | 'syncing' | 'error';

export interface AccountState {
  token: string;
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
  token: '', owner: '', login: '', avatar: '', status: 'signed-out', error: null,
  lastPullAt: 0, lastPushAt: 0, autoSync: true, intervalMinutes: 5, remoteSha: null, ready: true,
};

type Listener = () => void;
let applyingRemote = false;
let syncPromise: Promise<void> | null = null;
let pushTimer: any = null;
let loopTimer: any = null;
let focusHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;
let libUnsub: (() => void) | null = null;

class AccountStore {
  private state: AccountState;
  private listeners = new Set<Listener>();

  constructor() {
    const saved = loadJSON<Partial<AccountState>>('account', {});
    this.state = { ...DEFAULT, ...saved, status: saved.token ? 'signed-in' : 'signed-out', error: null, ready: true };
  }
  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = (): AccountState => this.state;
  private set(patch: Partial<AccountState>) {
    this.state = { ...this.state, ...patch };
    saveJSON('account', { ...this.state, error: null });
    this.listeners.forEach((fn) => fn());
  }

  isSignedIn() { return !!this.state.token && this.state.status !== 'signed-out'; }

  async connect(token: string): Promise<void> {
    const t = token.trim();
    this.set({ status: 'connecting', error: null });
    try {
      const viewer = await getViewer(t);
      await ensureRepo(t, viewer.login);
      this.set({ token: t, owner: viewer.login, login: viewer.login, avatar: viewer.avatar_url || '', status: 'signed-in' });
      await this.syncNow();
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
    this.set({ ...DEFAULT, ready: true });
    toast('Signed out. Your local library is kept on this device.', 'info');
  }

  /** Pull remote, merge with local, apply, then push the merged result. */
  async syncNow(): Promise<void> {
    if (!this.state.token) return;
    if (syncPromise) return syncPromise;
    syncPromise = (async () => {
      this.set({ status: 'syncing', error: null });
      try {
        const { owner, token } = this.state;
        const remote = await pullCloud(token, owner);
        const local = library.exportBackup();
        let merged = local;
        if (remote.data) {
          merged = mergeBackup(local, remote.data);
          applyingRemote = true;
          library.applyCloud(merged);
          applyingRemote = false;
        }
        const sha = await pushCloud(token, owner, { ...merged, exportedAt: Date.now() }, remote.sha);
        this.set({ status: 'signed-in', remoteSha: sha, lastPullAt: Date.now(), lastPushAt: Date.now(), error: null });
      } catch (e: any) {
        applyingRemote = false;
        const msg = e instanceof CloudError ? e.message : (e?.message || 'Sync failed');
        this.set({ status: 'error', error: msg });
      } finally {
        syncPromise = null;
      }
    })();
    return syncPromise;
  }

  /** Replace the cloud copy with this device's library (manual). */
  async forcePush(): Promise<void> {
    if (!this.state.token) return;
    this.set({ status: 'syncing', error: null });
    try {
      const { owner, token } = this.state;
      const remote = await pullCloud(token, owner);
      const sha = await pushCloud(token, owner, { ...library.exportBackup(), exportedAt: Date.now() }, remote.sha);
      this.set({ status: 'signed-in', remoteSha: sha, lastPushAt: Date.now(), error: null });
      toast('This device uploaded to the cloud', 'success');
    } catch (e: any) {
      this.set({ status: 'error', error: e instanceof CloudError ? e.message : 'Upload failed' });
    }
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

  private schedulePush() {
    if (!this.isSignedIn() || !this.state.autoSync || applyingRemote) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { this.syncNow(); }, 6000);
  }

  installLoop() {
    this.stopLoop();
    if (!this.isSignedIn() || !this.state.autoSync) return;
    const ms = Math.max(1, this.state.intervalMinutes) * 60000;
    loopTimer = setInterval(() => { this.syncNow(); }, ms);
    focusHandler = () => {
      if (!this.state.autoSync || this.state.status === 'syncing') return;
      if (Date.now() - Math.max(this.state.lastPullAt, this.state.lastPushAt) > ms * 0.5) this.syncNow();
    };
    onlineHandler = () => { this.syncNow(); };
    window.addEventListener('focus', focusHandler);
    window.addEventListener('online', onlineHandler);
    libUnsub = library.subscribe(() => this.schedulePush());
  }

  private stopLoop() {
    if (loopTimer) clearInterval(loopTimer);
    if (pushTimer) clearTimeout(pushTimer);
    if (focusHandler) window.removeEventListener('focus', focusHandler);
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    if (libUnsub) libUnsub();
    loopTimer = null; pushTimer = null; focusHandler = null; onlineHandler = null; libUnsub = null;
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
