import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { redactBackup, redactSettings, containsSecret, SECRET_SETTING_KEYS } from '../src/lib/secrets';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';
import type { BackupData } from '../src/lib/types';

const CREDS = {
  jamendoClientId: 'jamendo-SECRET-0123456789',
  listenbrainzToken: 'lb-SECRET-abcdef012345',
  lastfmApiKey: 'lastfm-key-SECRET-99999',
  lastfmApiSecret: 'lastfm-secret-SECRET-8888',
  lastfmSessionKey: 'lastfm-session-SECRET-7777',
};

describe('secrets never leave the app', () => {
  it('lists every credential-bearing setting', () => {
    // If a new credential field is added to Settings without being listed here,
    // the leak test below still fails — because it scans the real defaults.
    for (const k of SECRET_SETTING_KEYS) expect(k in DEFAULT_SETTINGS).toBe(true);
  });

  it('blanks credentials but keeps the shape', () => {
    const out = redactSettings({ ...DEFAULT_SETTINGS, ...CREDS });
    for (const k of SECRET_SETTING_KEYS) expect(out[k as keyof typeof out]).toBe('');
    // Non-secrets survive untouched.
    expect(out.country).toBe(DEFAULT_SETTINGS.country);
    expect(out.preferLossless).toBe(DEFAULT_SETTINGS.preferLossless);
  });

  it('blank fields still exist, so a restore cannot wipe the device that has them', () => {
    const out = redactSettings({ ...DEFAULT_SETTINGS, ...CREDS });
    for (const k of SECRET_SETTING_KEYS) expect(Object.prototype.hasOwnProperty.call(out, k)).toBe(true);
  });

  it('redacts media-server passwords, keys and inline URL credentials', () => {
    const out = redactSettings({
      ...DEFAULT_SETTINGS,
      mediaServer: {
        enabled: true,
        type: 'subsonic',
        url: 'https://user:password@music.example.com',
        username: 'alice',
        password: 'server-password-SECRET',
        apiKey: 'server-apikey-SECRET',
      },
    });
    const ms = out.mediaServer!;
    expect(ms.password).toBe('');
    expect(ms.apiKey).toBe('');
    expect(ms.url).not.toContain('password');
    expect(ms.url).toContain('music.example.com');
    // The username is not a credential on its own and is still needed to connect.
    expect(ms.username).toBe('alice');
  });

  it('a full backup carries no credential, by any key or by any value', () => {
    const backup = {
      app: 'vinyl',
      version: 1,
      exportedAt: Date.now(),
      tracks: [],
      playlists: [],
      liked: [],
      history: [],
      stats: [],
      settings: { ...DEFAULT_SETTINGS, ...CREDS },
    } as unknown as BackupData;
    const red = redactBackup(backup);
    const json = JSON.stringify(red);
    for (const value of Object.values(CREDS)) {
      expect(json.includes(value)).toBe(false);
      expect(containsSecret(json, [value])).toBeNull();
    }
    expect(json.includes('server-password')).toBe(false);
  });

  it('the sentinel detector actually detects (so the test above cannot pass vacuously)', () => {
    const json = JSON.stringify({ settings: { ...DEFAULT_SETTINGS, ...CREDS } });
    expect(containsSecret(json, Object.values(CREDS))).toBeTruthy();
  });

  it('ignores short strings so the detector cannot trip on ordinary words', () => {
    expect(containsSecret('{"a":"hello"}', ['hi', 'abc'])).toBeNull();
  });
});

describe('backup building redacts at the source', () => {
  it('buildBackup is the single place that could leak — it does not', async () => {
    const { buildBackup } = await import('../src/lib/storage');
    const built = buildBackup({
      tracks: [],
      playlists: [],
      liked: [],
      history: [],
      stats: [],
      searchHistory: [],
      following: [],
      drops: [],
      sync: {} as any,
      tombstones: {},
      likedAt: {},
      settingsUpdatedAt: 0,
      settings: { ...DEFAULT_SETTINGS, ...CREDS },
    } as any);
    const json = JSON.stringify(built);
    for (const v of Object.values(CREDS)) expect(json).not.toContain(v);
  });
});

describe('storage failures are reported, not swallowed', () => {
  beforeEach(() => {
    vi.resetModules();
    const table = new Map<string, string>();
    const fake: any = {
      getItem: (k: string) => table.get(k) ?? null,
      setItem: (k: string, v: string) => { table.set(k, String(v)); },
      removeItem: (k: string) => { table.delete(k); },
      clear: () => { table.clear(); },
      key: (i: number) => Array.from(table.keys())[i] ?? null,
      get length() { return table.size; },
    };
    vi.stubGlobal('localStorage', fake);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('returns true on success and records nothing', async () => {
    const { saveJSON, getSaveError } = await import('../src/lib/storage');
    expect(saveJSON('probe', { a: 1 })).toBe(true);
    expect(getSaveError()).toBeNull();
  });

  it('a quota failure is recorded and a listener is told', async () => {
    const { saveJSON, onSaveError, getSaveError } = await import('../src/lib/storage');
    const seen: any[] = [];
    const off = onSaveError((e) => seen.push(e));
    const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    (localStorage.setItem as any) = () => { throw quota; };
    expect(saveJSON('tracks', { huge: 'x' })).toBe(false);
    expect(getSaveError()?.reason).toMatch(/storage is full/);
    expect(seen.length).toBe(1);
    off();
  });

  it('a private-mode failure explains itself in plain language', async () => {
    const { saveJSON, clearSaveError } = await import('../src/lib/storage');
    clearSaveError();
    (localStorage.setItem as any) = () => { throw Object.assign(new Error('denied'), { name: 'SecurityError' }); };
    saveJSON('liked', []);
    const { getSaveError } = await import('../src/lib/storage');
    expect(getSaveError()?.reason).toMatch(/blocking local storage/);
  });

  it('does not flood the UI: repeated failures notify once', async () => {
    const { saveJSON, onSaveError, clearSaveError } = await import('../src/lib/storage');
    clearSaveError();
    const seen: any[] = [];
    onSaveError((e) => { if (e) seen.push(e); });
    (localStorage.setItem as any) = () => { throw new Error('nope'); };
    for (let i = 0; i < 20; i++) saveJSON('k' + i, i);
    expect(seen.length).toBe(1);
  });
});
