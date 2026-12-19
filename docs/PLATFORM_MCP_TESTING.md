# Platform testing via MCP (Windows / iOS / Android / Linux)

User directive (task 34): drive **native-platform** testing with these MCP
servers, in addition to the browser matrix:

| Stack | Repo | Host requirement | Status here |
|---|---|---|---|
| Windows apps | `CursorTouch/Windows-MCP` | **Windows 10/11** host, Python 3.14+ | Cloned at `/home/user/platform-mcp/Windows-MCP` — cannot execute on this Linux sandbox; run on a Windows machine |
| iOS (+ Android) | `mobile-next/mobile-mcp` (`@mobilenext/mobile-mcp`, npx) | **macOS** for iOS simulators/devices; Android via adb; or Mobile Next Cloud | Cloned at `/home/user/platform-mcp/mobile-mcp` — iOS side needs a Mac; cloud option needs an account |
| Android | `CursorTouch/Android-MCP` | Python 3.13 + `adb` + a device/emulator | Cloned at `/home/user/platform-mcp/Android-MCP`; `adb` + `uv` installed; emulator attempt = best-effort (no `/dev/kvm` in this sandbox → software emulation only) |
| Linux / web | (in-house) | none | **Already covered**: Playwright matrix = 3 engines × 11 device profiles × 31 cells, plus the full e2e battery, on Linux |

## What runs where

- **This sandbox (Linux)**: everything browser-based (Chromium, Firefox,
  WebKit) — that is the web app's primary surface. Android-MCP is wired for
  the moment a device/emulator is attachable (`adb devices`).
- **Windows host**: install Windows-MCP (`pip install windows-mcp` / uv),
  point an MCP client at it, then drive the installed PWA (Edge/Chrome
  app-mode) — window sizing, snap layouts, notifications, media keys.
- **macOS host**: `npx -y @mobilenext/mobile-mcp@latest`, then iOS simulator
  runs of `https://unknownplayer7786.github.io/Vinyl/` in Safari — the same
  flows the `ios_safari_e2e` suite covers headlessly, on a real simulator.
- **Android**: Android-MCP over adb against a physical device or emulator;
  install the PWA, then smoke the shell (launch, media controls, back
  gesture, background playback).

## MCP client config (for hosts that can run them)

```json
{
  "mcpServers": {
    "android-mcp": { "command": "uvx", "args": ["--python", "3.13", "android-mcp"] },
    "mobile-mcp":  { "command": "npx", "args": ["-y", "@mobilenext/mobile-mcp@latest"] },
    "windows-mcp": { "command": "uvx", "args": ["windows-mcp"] }
  }
}
```

## Coverage note

The Playwright matrix already emulates the *browsers* of these platforms
(iPhone/iPad Safari-WebKit, Pixel/realme Chrome, desktop Chromium/Firefox on
Linux). The MCP stacks add what emulation cannot: the **native shells** —
window management on Windows, real iOS simulator/Safari chrome, Android
system integration (notifications, media keys, back gesture, PWA install
state).
