import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import Section from './Section';
import { useLibrary } from '../state/library';
import { navigate } from '../state/router';
import { fetchBuzz, type BuzzItem } from '../lib/buzz';

/**
 * "Buzzing now" — viral song posts from TikTok / Reddit / X / YouTube via
 * Agent Reach Cloud, called from the browser with the user's own API key
 * (Settings). Opt-in (it spends Agent Reach balance per refresh, cached for
 * an hour) and deliberately invisible until a key is set and the endpoint
 * answers: no key, no rail, no error.
 */
export default function BuzzRail() {
  const lib = useLibrary();
  const apiKey = lib.settings.agentReachKey;
  const enabled = lib.settings.buzzEnabled && apiKey.trim().length > 0;
  const country = lib.settings.country;
  const proxy = lib.settings.customProxy;
  const [items, setItems] = useState<BuzzItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (force: boolean) => {
    setLoading(true);
    const list = await fetchBuzz(apiKey, country, force, proxy);
    setItems(list);
    setLoading(false);
  }, [apiKey, country, proxy]);

  useEffect(() => {
    if (enabled) void load(false);
  }, [enabled, load]);

  if (!enabled) return null;
  if (!loading && !items.length) return null;

  return (
    <Section
      title="Buzzing now"
      action={(
        <button
          type="button"
          className="icon-btn"
          onClick={() => void load(true)}
          aria-label="Refresh buzz rail"
          title="Refresh buzz rail"
        >
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
        </button>
      )}
    >
      <div className="row-sub">Viral posts from TikTok, Reddit, X and YouTube — find the song in Vinyl with one tap.</div>
      {loading && !items.length ? (
        <div className="buzz-row" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div className="buzz-card buzz-skel skeleton" key={i} />)}
        </div>
      ) : (
        <div className="buzz-row">
          {items.map((it) => (
            <article className="buzz-card" key={it.id}>
              <div className="buzz-top">
                <span className="buzz-platform">{it.platformLabel}</span>
                {it.author && <span className="buzz-author">{it.author}</span>}
              </div>
              <p className="buzz-text">{it.text}</p>
              <div className="buzz-actions">
                <button
                  type="button"
                  className="chip"
                  onClick={() => navigate(`/search?q=${encodeURIComponent(it.query)}`)}
                  aria-label={`Find in Vinyl: ${it.query}`}
                >
                  <Search size={13} /> Find in Vinyl
                </button>
                {it.url && (
                  <a
                    className="icon-btn"
                    href={it.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={`Open the ${it.platformLabel} post`}
                    title="Open source post"
                  >
                    <ExternalLink size={16} />
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </Section>
  );
}
