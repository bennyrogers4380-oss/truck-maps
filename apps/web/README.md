# apps/web: Truck Maps front end (M1 shell)

Vite + React + TypeScript + MapLibre GL, installable PWA. Phone (cab mount, portrait and landscape, night theme by
default; own small service worker in `public/sw.js`, never caches route checks or map tiles) and computer (side panel planning layout, keyboard shortcuts R / V / M / N, Esc).

```
# from the repo root (npm workspaces: packages/*, apps/*)
npm install
npm run dev:web      # http://localhost:5173/   (add ?demo=1 for labelled demo routes, dev only)
npm run build:web    # typecheck + build + check-build (fails on fixtures or banned wording in dist/)
```

Config (build-time env vars, see `src/config.ts`):
- `VITE_TILES_URL`: URL of our own SEQ PMTiles file. Empty = "Map tiles not built yet" note on a plain background.
  Never a public OSM tile server.
- `VITE_ROUTING_API_URL`: routing + check API. Empty = "not connected yet".
- `BASE_PATH`: defaults to `/truck-maps/` (GitHub Pages).

Verdict/finding types and status wording come from `@truck-maps/check`; app-level route types are in `src/types.ts`. Demo data: `fixtures/web/` (dev only; the build fails if
it is bundled).
