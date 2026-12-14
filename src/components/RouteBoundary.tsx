import React from 'react';

/**
 * A failed route must not take the app down.
 *
 * Pages are code-split, so a route can fail three ways: the chunk request fails
 * (offline, a deploy replaced the hashed asset), the module throws while
 * evaluating, or the page throws during render. React's Suspense fallback only
 * covers the loading half — without a boundary, any of these unmounted the whole
 * tree, killing the player and the queue that were fine.
 *
 * The boundary catches per-route and offers the two actions that actually work:
 * retry, or go home. The player, queue and navigation stay alive because they
 * live outside it.
 */
interface Props {
  /** Changing this resets the boundary (the route path). */
  routeKey: string;
  children: React.ReactNode;
}

interface State { error: Error | null; chunkFailed: boolean }

export default class RouteBoundary extends React.Component<Props, State> {
  state: State = { error: null, chunkFailed: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    // A dynamic import failure surfaces as a chunk load error; naming it lets the
    // copy be specific ("could not load") instead of a generic crash.
    const chunkFailed = /dynamically imported module|Loading chunk|Importing a module script failed/i.test(String(error?.message || ''));
    return { error, chunkFailed };
  }

  componentDidCatch(error: Error) {
    // No token, no PII — just enough to trace a real failure from a user report.
    console.error('[vinyl] route failed:', error?.message);
  }

  componentDidUpdate(prev: Props) {
    if (prev.routeKey !== this.props.routeKey && this.state.error) {
      this.setState({ error: null, chunkFailed: false });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const chunk = this.state.chunkFailed;
    return (
      <div className="route-error" role="alert">
        <h2>{chunk ? 'This page could not load' : 'This page hit a problem'}</h2>
        <p>
          {chunk
            ? 'The file for this screen did not arrive — usually a lost connection or a new version went live while you were here.'
            : 'The rest of Vinyl is fine, including what is playing. Try again, or go back home.'}
        </p>
        <div className="route-error-actions">
          <button className="btn" onClick={() => window.location.reload()}>Reload</button>
          <button
            className="btn secondary"
            onClick={() => { this.setState({ error: null, chunkFailed: false }); window.location.hash = '/'; }}
          >
            Go home
          </button>
        </div>
      </div>
    );
  }
}
