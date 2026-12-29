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

## Execution log (2026-12-19)

### Linux — executed here, fully green
- **Playwright matrix** (`tests/matrix_full.mjs`): 3 engines × 11 devices ×
  31 cells — **1023/1023** on the shipped build; CI Daily Health +
  Deploy runs on `0e86cc7` both **success**.
- **Chrome DevTools MCP** (`chrome-devtools-mcp` + `tests/_stress_a.mjs`):
  **11/11** — route sweep console/network clean, storage 22.2 KB / 14 keys,
  24-route heap soak 5.1 → 7.5 MB, vitals LCP 906–1201 ms, CLS 0.00–0.02.
- **Lighthouse**: Accessibility **100**, SEO **100**, Agentic Browsing
  **100**, Best Practices 96 (the one deduction is upstream CORS noise the
  app already classifies as environmental).

### Android — MCP stack validated; device layer blocked by this host
- SDK installed (`cmdline-tools`, `platform-tools`, `emulator`,
  `system-images;android-34;google_apis;x86_64`), AVD **`vinyl_test`**
  created, Java 21 toolchain working.
- **Android-MCP server runs end-to-end**: `uvx --python 3.13 android-mcp`
  initializes and enumerates all **14 tools** (Snapshot, Click, Swipe, Type,
  WaitForElement, Notifications, …) through our generic MCP stdio client.
- Emulator **cannot complete a boot on this host**: no `/dev/kvm` (TCG
  software emulation only) and the container has **2 GB RAM**. Three boot
  attempts showed the same ceiling — kernel/init/apexd/zygote reach
  `running` and adbd comes up, but `system_server` never finishes before
  the host is exhausted (guest 1024–1536 MB + TCG overhead > physical
  RAM; `sys.boot_completed` never set, screencap/pm/am time out).
- **What unblocks it (either):**
  1. a KVM-capable host with ≥ 4 GB RAM (`emulator -accel on` boots in
     ~2 min, then `android-mcp` drives the PWA directly), or
  2. the user's real phone on the same network:
     `adb tcpip 5555` → `android-mcp --wifi <host-ip>` — the no-emulator
     path this plan was written for.

### Windows / iOS — documented-only on this host (as planned)
Windows-MCP requires a Windows host and mobile-mcp a macOS host; their
client configs and coverage live in the plan above and run on those hosts.
