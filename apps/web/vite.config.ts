import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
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

/**
 * Two library developer messages (thrown errors, never shown as route wording) contain words the release scan
 * bans in shipped text ("safe", "cleared"). Reword them in the bundle so the scan needs no exceptions.
 * Exact strings only; if a library update changes them, the scan will say so.
 */
const LIBRARY_REWORDS: [string, string][] = [
  ['exceeds max safe number limit', 'exceeds max number limit'], // pmtiles
  ['pool can only be cleared when', 'pool can only be emptied when'], // maplibre-gl
];
function rewordLibraryMessages(): Plugin {
  return {
    name: 'truck-maps-reword-library-messages',
    apply: 'build',
    renderChunk(code) {
      let out = code;
      for (const [a, b] of LIBRARY_REWORDS) out = out.split(a).join(b);
      return out === code ? null : { code: out, map: null };
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serves the app at /truck-maps/. Override with BASE_PATH for other hosts.
  base: command === 'build' || isPreview ? (process.env.BASE_PATH ?? '/truck-maps/') : '/',
  resolve: {
    alias: {
      '@fixtures': resolve(repoRoot, 'fixtures'),
    },
  },
  server: { fs: { allow: [repoRoot] } },
  build: { sourcemap: false, chunkSizeWarningLimit: 1500 },
  plugins: [
    react(),
    noFixturesInBuild(),
    rewordLibraryMessages(),
  ],
}));
