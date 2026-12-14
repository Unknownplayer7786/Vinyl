import type { BackupData, Settings } from './types';

/**
 * Secrets must never leave the tab.
 *
 * Two independent leaks were possible: the GitHub PAT was serialised into
 * localStorage as part of the account state, and — because the whole settings
 * object is what gets written into a backup — every API key and media-server
 * password rode along into the exported JSON *and* into the private cloud repo.
 * A backup file gets shared, mailed and committed; a credential in it is gone.
 *
 * This module is the single place that decides what is a secret, so the backup
 * builder, the importer and the tests cannot drift apart.
 */

/** Settings that are credentials, or that grant access to something. */
export const SECRET_SETTING_KEYS = [
  'jamendoClientId',
  'listenbrainzToken',
  'lastfmApiKey',
  'lastfmApiSecret',
  'lastfmSessionKey',
] as const;

/** Nested credential containers. */
export const SECRET_NESTED = ['mediaServer'] as const;
const MEDIA_SERVER_SECRETS = ['password', 'apiKey'] as const;

/**
 * A copy of the settings with every credential blanked. The *shape* is kept
 * (keys stay, values become ''), so a restore does not wipe the user's real keys
 * on the device that still has them — merging a blank over a real value would be
 * worse than omitting it.
 */
export function redactSettings(settings: Partial<Settings> | null | undefined): Partial<Settings> {
  if (!settings || typeof settings !== 'object') return {};
  const out: any = { ...settings };
  for (const k of SECRET_SETTING_KEYS) {
    if (k in out) out[k] = '';
  }
  for (const key of SECRET_NESTED) {
    const nested = out[key];
    if (nested && typeof nested === 'object') {
      const copy: any = { ...nested };
      for (const s of MEDIA_SERVER_SECRETS) if (s in copy) copy[s] = '';
      // A server URL can itself embed `user:pass@host`.
      if (typeof copy.url === 'string' && copy.url.includes('@')) {
        copy.url = copy.url.replace(/\/\/[^/@]*@/, '//');
      }
      out[key] = copy;
    }
  }
  return out;
}

/** Redact a whole backup payload (used by export and by cloud push). */
export function redactBackup(data: BackupData): BackupData {
  return { ...data, settings: redactSettings(data.settings) as Settings };
}

/**
 * Everything a credential could be hiding in, for the leak test and for the
 * diagnostics view. Deliberately returns booleans, never the values.
 */
export function containsSecret(haystack: unknown, needles: string[]): string | null {
  const live = needles.map((n) => n.trim()).filter((n) => n.length >= 8);
  if (!live.length) return null;
  const text = typeof haystack === 'string' ? haystack : safeStringify(haystack);
  for (const n of live) {
    if (text.includes(n)) return n;
  }
  return null;
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
}
