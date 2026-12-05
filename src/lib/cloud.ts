import type { BackupData } from './types';

/**
 * Vinyl Cloud — fully free, no third-party service.
 * Your GitHub account IS your Vinyl account. The library lives in a PRIVATE
 * repo (`vinyl-cloud`) that you own, synced through the GitHub REST API.
 * No servers to host, no trials, no free-tier limits beyond GitHub's generous
 * authenticated API rate limit (5,000 requests/hour).
 */

export const CLOUD_REPO = 'vinyl-cloud';
export const CLOUD_FILE = 'vinyl-library.json';
const API = 'https://api.github.com';

export class CloudError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

export function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function gh(token: string, path: string, opts: { method?: string; body?: unknown } = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      method: opts.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    throw new CloudError('Network error reaching GitHub. Check your connection.', 0);
  }
  if (res.status === 401) throw new CloudError('Invalid or expired GitHub token.', 401);
  if (res.status === 403 || res.status === 429) {
    // GitHub answers a burst of commits with a *secondary* rate limit, which is
    // a 403 that has nothing to do with permissions. Tell the two apart so the
    // client backs off instead of reporting a broken token forever.
    let detail = '';
    try { const j = await res.clone().json(); detail = String(j.message || ''); } catch { /* ignore */ }
    const limited = /rate limit|abuse|too many requests/i.test(detail)
      || res.headers.get('x-ratelimit-remaining') === '0'
      || !!res.headers.get('retry-after');
    if (limited) {
      const retry = Number(res.headers.get('retry-after')) || 0;
      throw new CloudError(retry ? `GitHub is rate-limiting sync. Retrying in ${retry}s.` : 'GitHub is rate-limiting sync. It will resume automatically in a few minutes.', 429);
    }
    throw new CloudError('Token lacks permission. It needs repository read/write access (Contents: read & write).', 403);
  }
  if (res.status === 404) throw new CloudError('Not found', 404);
  if (res.status === 409 || res.status === 422) throw new CloudError('The cloud copy changed on another device. Sync again to merge.', 409);
  if (!res.ok) {
    let msg = `GitHub error (${res.status})`;
    try { const j = await res.json(); if (j.message) msg = j.message; } catch { /* ignore */ }
    throw new CloudError(msg, res.status);
  }
  if (res.status === 204) return null;
  return res.json();
}

export interface Viewer { login: string; name?: string; avatar_url?: string; }

export async function getViewer(token: string): Promise<Viewer> {
  const d = await gh(token, '/user');
  return { login: d.login, name: d.name, avatar_url: d.avatar_url };
}

/** Ensure the private sync repo exists; create it on first connect. */
export async function ensureRepo(token: string, owner: string): Promise<void> {
  try {
    await gh(token, `/repos/${owner}/${CLOUD_REPO}`);
    return;
  } catch (e) {
    if (!(e instanceof CloudError) || e.status !== 404) throw e;
  }
  await gh(token, '/user/repos', {
    method: 'POST',
    body: {
      name: CLOUD_REPO,
      private: true,
      description: 'Private cloud sync storage for the Vinyl music player (library, playlists, taste profile).',
      auto_init: true,
    },
  });
}

export interface PullResult { data: BackupData | null; sha: string | null; }

export async function pullCloud(token: string, owner: string): Promise<PullResult> {
  let d: any;
  try {
    d = await gh(token, `/repos/${owner}/${CLOUD_REPO}/contents/${CLOUD_FILE}`);
  } catch (e) {
    if (e instanceof CloudError && e.status === 404) return { data: null, sha: null };
    throw e;
  }
  let content: string = d.content || '';
  // Large files (>1 MB) come back without inline content; fetch the raw blob.
  if ((!content || d.encoding === 'none') && d.sha) {
    const blob = await gh(token, `/repos/${owner}/${CLOUD_REPO}/git/blobs/${d.sha}`);
    content = blob.content || '';
  }
  if (!content) return { data: null, sha: d.sha || null };
  try {
    const parsed = JSON.parse(base64ToUtf8(content)) as BackupData;
    if (parsed.app !== 'vinyl') return { data: null, sha: d.sha || null };
    return { data: parsed, sha: d.sha || null };
  } catch {
    return { data: null, sha: d.sha || null };
  }
}

export async function pushCloud(token: string, owner: string, data: BackupData, sha: string | null): Promise<string> {
  const content = utf8ToBase64(JSON.stringify(data));
  const body: Record<string, unknown> = {
    message: `Vinyl sync · ${new Date().toISOString()}`,
    content,
  };
  if (sha) body.sha = sha;
  const d = await gh(token, `/repos/${owner}/${CLOUD_REPO}/contents/${CLOUD_FILE}`, { method: 'PUT', body });
  return d.content?.sha || sha || '';
}

/** Validate a token and return the viewer; used by the connect flow. */
export async function validateToken(token: string): Promise<Viewer> {
  const t = token.trim();
  if (!t) throw new CloudError('Enter a GitHub token.', 0);
  return getViewer(t);
}
