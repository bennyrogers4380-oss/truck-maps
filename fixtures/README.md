Labelled test fixtures only. Never shipped in production builds (SPEC safety rule 6).

- `web/demo-routes.ts`: synthetic route results for the front-end shell. Loaded only by the development server
  (`npm run dev` in apps/web, then open `/?demo=1`). The production build fails if any file from this folder is
  bundled (`apps/web/vite.config.ts` plugin plus `apps/web/scripts/check-build.mjs`).
