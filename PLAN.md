# Truck Maps: plan (Development Manager, 2026-12-30)

Brief: `SPEC.md` (Ben's words; its safety rules override this plan). The brief is cut off at Routing logic item 4;
nothing below invents the missing items. Parts marked **[waits for brief]** start when the rest arrives.

## Architecture (and where it challenges the brief's stack)

```
Phone or computer browser (PWA, React+TS+MapLibre)       GitHub Pages (static, free)
   - map from self-built PMTiles (SEQ only)        <--  app + tiles.pmtiles + public restrictions file
   - vehicle profile, route list, warnings
   - check engine (TS) runs here too  ----------------> if the API or data fails: route shown UNVERIFIED
        |
        v  HTTPS
 Truck API (TypeScript, Node)                          runs on Ben's laptop/PC (no Docker), reached by tunnel
   - asks Valhalla for candidate truck routes
   - checks EVERY candidate against the restriction store, independent of Valhalla
   - returns per-route status: blocked / no known restriction found / unknown items / unverified
        |
   Valhalla (pyvalhalla Windows wheel, SEQ OSM tiles)  +  restriction store (SpatiaLite/GeoPackage file)
```

Challenges to the brief's stack:
1. **Valhalla without Docker.** The laptop has no Docker or WSL. `pyvalhalla` 3.9.3 ships a Windows wheel
   (checked), so Valhalla runs natively. Docker is not needed now; we revisit only if the wheel can't build tiles.
2. **PostGIS -> SpatiaLite/GeoPackage file for the prototype.** One SEQ dataset fits in a file; no database server
   to install or host, and the same file feeds the API and a public browser build. Same schema (geometry +
   source, licence, retrieval date, confidence on every row), so moving to PostGIS later is a load script.
3. **One check engine in TypeScript, shared by API and browser.** The check is pure (route edges + restrictions ->
   findings), so it is unit-tested once and can also re-check in the browser. Safety rule 4 is enforced at both ends.
4. **Map tiles: self-built PMTiles** (Planetiler or tilemaker from the Geofabrik Australia extract clipped to SEQ),
   hosted with the app on Pages. No public OSM tile servers.

## Hosting (Ben, 2026-12-30: use the game's Cloudflare account and deploy there)
- **A. Cloudflare (chosen).** Front end deployed to the game's Cloudflare account (wrangler is logged in on the
  laptop). API + Valhalla on the laptop or PC behind a named Cloudflare Tunnel on the same account (fixed URL). Works
  only while that machine is on. GitHub Pages stays as a backup copy of the front end.
  Map tiles: Cloudflare static files are capped at 25 MiB each, so the SEQ PMTiles go on GitHub Pages (100 MB cap)
  or are split by zoom; R2 only if it needs no payment details (ask Ben first).
- B. Free cloud VM (Oracle Cloud Always Free ARM): always on, but sign-up needs a card and is fiddly. Later option.
- C. Demo mode with no server: a few precomputed routes served from Pages. Built anyway as the fallback demo and
  as the QA fixture set (labelled, never in production builds).
- NHVR data is local only (not redistributable until Ben confirms), so it can be used by the home API but never
  goes into the Pages build or git.

## Milestones
- **M0 Setup (now):** repo `truck-maps` on GitHub (public), folders, gitignore (`data/local/`, NHVR, tiles cache),
  CI (lint, tests, a check that no fixture or unlicensed file is in the build).
- **M1 Foundations (now, in parallel):**
  - Routing: pyvalhalla builds SEQ tiles; truck costing returns alternates with edge-level OSM way IDs
    (trace_attributes). Worker 150.
  - Front end shell (phone AND computer, Ben 2026-12-30: responsive, cab-mount phone portrait/landscape plus desktop
    planning layout with side panel, keyboard and mouse): PWA, MapLibre with PMTiles, vehicle profile form (all brief fields, item 1), route list,
    safety wording, "signs and permits override the app" screen before navigation, night theme. Worker 151.
  - Check engine + schema: restriction schema with provenance, TS check engine with UNKNOWN never safe, exceeded
    limit blocks with no override, failed check = unverified. Worker 152 (after 150 sketches the edge format).
  - Data (Data and Research Manager): DATA_SOURCES.md, OSM SEQ extract, QSpatial/NHVR/closures research, pipeline.
  - Tests (QA and Safety Manager): one automated test per safety rule, labelled SEQ route set, UX criteria.
- **M2 First working route** on the test site (tunnel backend): profile -> routes -> checked -> warnings.
- **M3 [waits for brief]:** over vs under bridges (item 4: way IDs, layers, direction) and the rest of Routing logic.
- **M4+ rounds:** closures/roadworks, B-doubles and networks, alert distances + voice, offline, night/cab UX. Each
  round ships to the test site with a short changelog and a QA pass/fail list.

## Who does what
- Development Manager: plan, architecture, integration, verification in a real browser, GitHub + Pages.
- Data and Research Manager: sources, licences, DATA_SOURCES.md, Python pipeline -> restriction store, driver research.
- QA and Safety Manager: safety tests, route checks, UX review, release gate (can block a release on a safety rule).

## Wording rules for all UI text (from SPEC)
Never "safe"/"legal". Use "No known restriction found", "Unknown limit", "Blocked: exceeds known limit",
"Unverified: checks could not run". No override button on a block.
