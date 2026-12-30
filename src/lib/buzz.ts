/**
 * Buzz rail data — viral song posts from Agent Reach Cloud (hosted MCP social
 * search, https://agent-reach.ai/mcp/).
 *
 * Calls run straight from the browser with the user's own API key (Settings →
 * Agent Reach API key; stored only in this browser's settings, like instance
 * URLs, and sent only to agent-reach.ai). Native searches cost $0.005 per
 * platform; one refresh runs four (~2¢) and results are cached for an hour
 * (memory + localStorage) so reloads don't re-spend. With no key — or if the
 * endpoint is unreachable from the browser (CORS) — the rail quietly stays
 * hidden; when a custom proxy is configured in Settings, a failed direct
 * call retries through it using the app's usual {url} prefix convention.
 */

export interface BuzzItem {
  id: string;
  platform: string;
  platformLabel: string;
  text: string;
  url?: string;
  author?: string;
  /** Search query derived from the post text for "Find in Vinyl". */
  query: string;
}

const AR_MCP_URL = 'https://agent-reach.ai/mcp/';

const PLATFORM_LABELS: Record<string, string> = {
  tiktok: 'TikTok',
  reddit: 'Reddit',
  x: 'X',
  youtube: 'YouTube',
  douyin: 'Douyin',
  xiaohongshu: 'RedNote',
  bilibili: 'Bilibili',
  instagram: 'Instagram',
};

const CACHE_MS = 60 * 60 * 1000;
let memCache: { at: number; region: string; items: BuzzItem[] } | null = null;

/** First line of the post, URLs stripped, hashtags un-hashed — good enough
 * to drop into Vinyl search and land on the song being buzzed about. */
export function cleanBuzzQuery(text: string): string {
  const first = (text || '').split('\n')[0] || '';
  return first
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/#/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function proxyWrap(proxy: string, url: string): string {
  const p = proxy.trim();
  if (!p) return url;
  return p.includes('{url}') ? p.replace('{url}', encodeURIComponent(url)) : p + encodeURIComponent(url);
}

async function arCallOnce(url: string, key: string, args: Record<string, unknown>): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: args } }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`agent-reach HTTP ${res.status}`);
    try { return JSON.parse(text); } catch { /* SSE framing below */ }
    const lines = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i]); } catch { /* keep looking */ }
    }
    throw new Error('unparseable agent-reach response');
  } finally {
    clearTimeout(timer);
  }
}

async function arSearch(key: string, args: Record<string, unknown>, proxy: string): Promise<unknown> {
  try {
    return await arCallOnce(AR_MCP_URL, key, args);
  } catch (e) {
    if (!proxy.trim()) throw e;
    return arCallOnce(proxyWrap(proxy, AR_MCP_URL), key, args);
  }
}

/** Dig the post list out of whatever envelope the MCP tool returned:
 * result / structuredContent / content[].text (itself JSON) / results[]. */
function collectResults(payload: unknown, depth = 0): Array<Record<string, unknown>> {
  if (depth > 6 || payload == null) return [];
  if (typeof payload === 'string') {
    try { return collectResults(JSON.parse(payload), depth + 1); } catch { return []; }
  }
  if (Array.isArray(payload)) {
    // Post lists carry url/snippet; MCP content blocks ({type:'text',text}) do not — those recurse below.
    if (payload.some((x) => x && typeof x === 'object' && ('url' in x || 'snippet' in x))) {
      return payload as Array<Record<string, unknown>>;
    }
    for (const x of payload) {
      const found = collectResults(x, depth + 1);
      if (found.length) return found;
    }
    return [];
  }
  if (typeof payload === 'object') {
    const o = payload as Record<string, unknown>;
    if (Array.isArray(o.results)) return collectResults(o.results, depth + 1);
    for (const key of ['structuredContent', 'result', 'data', 'content', 'text']) {
      const found = collectResults(o[key], depth + 1);
      if (found.length) return found;
    }
  }
  return [];
}

function normalizeBuzzItem(raw: Record<string, unknown>, platformHint: string): BuzzItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.snippet || raw.text || raw.title || raw.content || '').trim();
  if (!text) return null;
  const platform = String(raw.platform || platformHint).toLowerCase();
  const url = typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url) ? raw.url : undefined;
  const a = raw.author as { name?: unknown; handle?: unknown } | string | undefined;
  const author = typeof a === 'string' ? a : (a?.name || a?.handle || undefined);
  return {
    id: `${platform}:${url || text.slice(0, 60)}`,
    platform,
    platformLabel: PLATFORM_LABELS[platform] || platform,
    text,
    url,
    author: author ? String(author) : undefined,
    query: cleanBuzzQuery(text),
  };
}

/** Map per-platform MCP payloads (already unwrapped by arCall) to BuzzItems:
 * junk rows dropped, duplicates removed. */
export function parseMcpBuzzResults(
  results: Array<{ platform: string; payload: unknown }>,
): BuzzItem[] {
  const out: BuzzItem[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    for (const raw of collectResults(r.payload)) {
      const item = normalizeBuzzItem(raw, r.platform);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function readCache(region: string): BuzzItem[] | null {
  if (memCache && memCache.region === region && Date.now() - memCache.at < CACHE_MS) return memCache.items;
  try {
    const raw = localStorage.getItem(`vinyl:buzz:${region}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; items?: unknown };
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at >= CACHE_MS || !Array.isArray(parsed.items)) return null;
    const items = (parsed.items as BuzzItem[]).filter((i) => i && typeof i.text === 'string');
    if (!items.length) return null;
    memCache = { at: parsed.at, region, items };
    return items;
  } catch {
    return null;
  }
}

export async function fetchBuzz(
  key: string,
  region = 'IN',
  force = false,
  proxy = '',
): Promise<BuzzItem[]> {
  const apiKey = (key || '').trim();
  if (!apiKey) return [];
  if (!force) {
    const hit = readCache(region);
    if (hit?.length) return hit;
  }
  const regionWord = region === 'IN' ? ' india' : region && region !== 'US' ? ` ${region.toLowerCase()}` : '';
  const queries: Array<{ platform: string; args: Record<string, unknown> }> = [
    { platform: 'tiktok', args: { query: `viral song trending${regionWord}`, platforms: ['tiktok'], media_type: 'video' } },
    { platform: 'reddit', args: { query: `trending song viral${regionWord}`, platforms: ['reddit'] } },
    { platform: 'youtube', args: { query: `viral song trending now${regionWord}`, platforms: ['youtube'], media_type: 'video' } },
    { platform: 'x', args: { query: `song going viral trending${regionWord}`, platforms: ['x'] } },
  ];
  try {
    const settled = await Promise.allSettled(queries.map((q) => arSearch(apiKey, q.args, proxy)));
    const items = parseMcpBuzzResults(settled.map((r, i) => ({
      platform: queries[i].platform,
      payload: r.status === 'fulfilled' ? r.value : null,
    })));
    if (items.length) {
      const at = Date.now();
      memCache = { at, region, items };
      try { localStorage.setItem(`vinyl:buzz:${region}`, JSON.stringify({ at, items })); } catch { /* private mode */ }
      return items;
    }
  } catch {
    /* fall through to cache/empty */
  }
  return readCache(region) ?? [];
}
