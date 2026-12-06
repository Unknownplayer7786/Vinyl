# Contributing to Vinyl

Thanks for helping improve Vinyl!

## Setup

```bash
npm install
npm run dev
npm test
npm run build
```

## Guidelines

- Keep the app fully client-side; GitHub Pages is static hosting.
- Preserve responsive behavior (test at 390px and 1440px widths).
- Prefer graceful degradation: if a public API is down, the app should still work with fallback sources and local audio.
- Never commit tokens, credentials, or `.env` files.
- Run `npm run build` and `npm test` before opening a PR.
- Be honest about feature parity in `docs/FEATURE_MAP.md`.

## Reporting issues

Include browser + OS, steps to reproduce, and whether you were using direct audio, YouTube iframe fallback, or local files.
