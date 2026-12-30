import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../..');

/**
 * SPEC safety rule 6: labelled test fixtures must never reach a production build.
 * Fails the build if any module from the repo's fixtures/ folder (or tests/) is pulled into the bundle.
 * scripts/check-build.mjs scans the output again afterwards.
 */
function noFixturesInBuild(): Plugin {
  return {
    name: 'truck-maps-no-fixtures',
    apply: 'build',
    load(id) {
      const p = id.replace(/\\/g, '/');
      if (/\/(fixtures|tests)\//.test(p) && !p.includes('/node_modules/')) {
        this.error(`Test fixture pulled into the production build: ${p} (SPEC safety rule 6)`);
      }
      return null;
    },
  };
}

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the app at /truck-maps/. Override with BASE_PATH for other hosts.
  base: command === 'build' ? (process.env.BASE_PATH ?? '/truck-maps/') : '/',
  resolve: {
    alias: {
      '@check': resolve(repoRoot, 'packages/check/src'),
      '@fixtures': resolve(repoRoot, 'fixtures'),
    },
  },
  server: { fs: { allow: [repoRoot] } },
  build: { sourcemap: false, chunkSizeWarningLimit: 1500 },
  plugins: [
    react(),
    noFixturesInBuild(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Truck Maps (prototype)',
        short_name: 'Truck Maps',
        description: 'Truck route checks for South East Queensland. Prototype, not certified for real loads.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0f14',
        theme_color: '#0b0f14',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // Map tiles (.pmtiles) are large range-request files: never precached here.
        navigateFallback: 'index.html',
      },
    }),
  ],
}));
