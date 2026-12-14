import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';

/**
 * Emit a precache manifest into sw.js at build time.
 *
 * The service worker used to list the shell by hand (`./`, `./index.html`, the
 * icons). Everything Vite actually generates — the hashed JS and CSS — was
 * missing, so the first offline reload served an index.html that referenced
 * assets the cache did not have. The app shell "installed" and then failed to
 * boot with no network.
 *
 * This plugin appends the real asset list, hashed filenames included, and names
 * the cache after the build so a deploy cannot mix two versions.
 */
function precacheManifest(): Plugin {
  let assets: string[] = [];
  let base = './';
  return {
    name: 'vinyl-precache',
    apply: 'build',
    configResolved(cfg) { base = cfg.base; },
    generateBundle(_opts, bundle) {
      assets = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map'))
        .map((f) => `./${f}`);
    },
    async closeBundle() {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const swPath = path.resolve(__dirname, 'dist/sw.js');
      let sw: string;
      try {
        sw = await fs.readFile(swPath, 'utf8');
      } catch {
        return;
      }
      const shell = ['./', './index.html', './vinyl.svg', './manifest.webmanifest', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];
      const all = Array.from(new Set([...shell, ...assets]));
      const version = createHash('sha256').update(all.join('|') + String(Date.now())).digest('hex').slice(0, 10);
      sw = sw
        .replace(/const CACHE = '[^']*';/, `const CACHE = 'vinyl-shell-${version}';`)
        .replace(/const SHELL = \[[\s\S]*?\];/, `const SHELL = ${JSON.stringify(all, null, 2)};`);
      await fs.writeFile(swPath, sw);
      // eslint-disable-next-line no-console
      console.log(`  vinyl-precache: ${all.length} files → vinyl-shell-${version}`);
      void base;
    },
  };
}

export default defineConfig({
  plugins: [react(), precacheManifest()],
  base: './',
  // `allowedHosts: true` accepted any Host header, which is a DNS-rebinding
  // foothold on a dev machine. The preview host this project is served from is
  // the only extra one that is needed.
  server: { host: '0.0.0.0', port: 5173, allowedHosts: ['.e2b.app', 'localhost', '127.0.0.1'] },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: ['.e2b.app', 'localhost', '127.0.0.1'] },
  build: { target: 'es2020', sourcemap: false, chunkSizeWarningLimit: 900 },
});
