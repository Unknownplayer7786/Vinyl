# Buzz rail (Agent Reach) — setup

Vinyl's optional **Buzzing now** Home rail shows viral song posts from
TikTok, Reddit, X and YouTube, fetched from
[Agent Reach Cloud](https://agent-reach.ai) (hosted MCP social search)
straight from the browser with **your own API key**:

```
Vinyl (your key) ──POST JSON-RPC tools/call──▶ https://agent-reach.ai/mcp/
```

The key lives only in this browser's settings (like instance URLs) and is
sent only to `agent-reach.ai`. The rail is **off by default** and stays
hidden until a key is set and the endpoint answers, so it degrades to
nothing rather than erroring.

## One-time setup (per install)

1. Create a key and top up a little balance at
   <https://agent-reach.ai/settings/apikeys>. Native platform searches cost
   $0.005 each; one buzz refresh runs four (TikTok, Reddit, YouTube, X) ≈ 2¢,
   then results are cached for an hour (memory + localStorage), so a $2
   top-up covers ~100 refreshes. Failed/empty platforms are free.
2. In Vinyl: **Settings → Buzz rail (Agent Reach)** — turn the toggle on and
   paste the key into the **Agent Reach API key** field.
3. The rail appears on Home under Trending. The refresh button spends a new
   ~2¢; normal visits within the hour are free (cached).

## Notes

- Keys are pay-as-you-go per user — there is no shared/maintainer key in the
  app, by design. Never commit a key to git.
- If the rail never appears after setup, the browser likely blocked the
  direct calls (CORS/CSP): set a **Custom CORS proxy** in Settings →
  Network & sources (the app's usual `{url}` convention); a failed direct
  call then retries through it.
- `trend_scan` (breakout-topic radar, $0.05/platform) exists in the same MCP
  if a future version wants ranked breakouts instead of search results; the
  rail deliberately uses the cheaper `search` tool today.
- Agent Reach's own guidance: never request keys in chat; use a private
  store. The browser-local settings store is that store here.
