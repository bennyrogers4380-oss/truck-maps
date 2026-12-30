# Truck Maps: PLAN (milestone 0, for Ben's approval)

Development Manager, 2026-12-30. Brief: `SPEC.md` (now complete). Its safety rules override this plan.
**Status: waiting for Ben's approval.** Nothing more is pushed, deployed or spent until he approves.

## Honest status first
Before the full brief arrived (it was cut off at item 4), the team built parts of M1 and M2 to get started. They
are drafts to review, not decisions:
- Public GitHub repo `bennyrogers4380-oss/truck-maps` created and pushed (CLAUDE.md said GitHub test hosting was
  approved; the full brief says to ask before pushing). Nothing has been deployed anywhere. No money spent.
- Merged: a TypeScript check engine (`packages/check`, 112 tests passing in CI) and the licence and research notes.
- Open PRs, paused: Valhalla routing (#4: SEQ tiles build in ~4 min, truck routes with OSM way IDs) and the web
  app shell (#2: phone portrait/landscape + computer layouts, vehicle profile, route list, signs-override screen;
  screenshots in `_for-ben\2026-12-30\web-shell\`). Its rigid/semi preset limits are unverified and start unconfirmed.
- Licence review done (`DATA_SOURCES.md`); driver research (`research/`); QA safety tests and 40 real SEQ test
  structures (`tests/`).

## Architecture
```
Phone or computer browser: React + TS + MapLibre GL PWA (planning screen + driving screen)
   | map tiles: self-built SEQ PMTiles served with the app (no public OSM tile servers)
   v HTTP (JSON)
Truck API (TypeScript, Node)  /route  /vehicle-check  /reports  /health
   |-- Valhalla (truck costing) -> candidate routes, edge list with OSM way IDs + direction
   |-- check engine (packages/check, TS): every candidate, every segment -> PASS / BLOCKED / UNKNOWN + reason + source
   |-- reroute loop: exclude BLOCKED ways, ask Valhalla again, recheck (max N rounds), else explain what blocked it
   '-- restriction store (DB below)
Python pipeline: OSM + QSpatial + TMR (+ NHVR locally) -> restriction store + SEQ coverage report
```

### Stack: what I keep, what I change (my challenge, as the brief invites)
| Brief | Plan | Why |
|---|---|---|
| Valhalla in Docker | Valhalla from the `pyvalhalla` Windows wheel (3.9.3), no Docker | The laptop has no Docker or WSL; installing them needs admin rights and a reboot. The wheel already builds SEQ tiles in ~4 min (PR #4). Docker is still the right choice on a Linux server later. |
| PostGIS | **Your call (open question 1).** Recommended: a GeoPackage (one SQLite file, drafted in `pipeline/SCHEMA.md`) for the prototype, same schema, PostGIS later. | No database server to install on Windows; one file is easy to rebuild and back up. Cost: weaker spatial tooling for big jobs. PostGIS needs a Windows install (EDB installer, admin rights). |
| Python pipeline, TS API, React/MapLibre PWA | Kept | |
| (none) | One check engine in TS, used by the API and the browser | The browser can re-check its saved route offline and mark it UNVERIFIED if data fails. |

### One command starts the full stack
`npm run stack` (Windows, no Docker): starts the Valhalla service, the API and the web app; refuses to start if
the tiles or store are missing and says which build step to run. Documented in the README.

## Schemas (agree before parallel work)
### Restriction store (DB)
- `ways`: osm_way_id, osm_version, highway, bridge, tunnel, layer (null = not tagged), oneway, geometry, retrieved_at.
- `restrictions`: id, osm_way_id (or a geometry for non-OSM sources), kind (`maxheight`, `maxweight` = gross,
  `maxaxleload` = single axle, `max_axle_group` + group type, `maxwidth`, `maxlength`, `closure`, `hgv_access`,
  `network`), value + unit as stored, value_si (m / t, converted by the pipeline with the unit recorded), raw_value,
  direction (both/forward/backward), variant (physical/signed/conditional), applies_to (all / special purpose
  vehicles / a network class), source, licence, retrieved_at, confidence, source_feature_id, redistributable (bool),
  fixture (bool, must be false in production builds).
- `passes_under`: road_way_id, structure_way_id, method (layer and shared-node rules, never nearest-point snapping),
  confidence. This is how "driving under" is known (Routing logic 4).
- `networks`: network id, vehicle class, way id or geometry, source, dates (NHVR local only).
- `reports`: wrong-limit reports from drivers; a review queue only, never read by routing.
- Unknown is stored as no row or value null, and always reads as UNKNOWN.

### Route API (`POST /route`)
Request: vehicle profile (Routing logic 1, all fields), origin, destination, up to 3 alternatives, clearance margin.
Response, per route: status (`BLOCKED` / `UNKNOWN_ITEMS` / `NO_KNOWN_RESTRICTION` / `UNVERIFIED`), time, distance,
unknown count, avoided roads with reasons ("12 t bridge limit"), and **per segment** (Routing logic 8):
`PASS | BLOCKED | UNKNOWN`, reason, limit, vehicle value, source, licence, date, confidence. When no route exists: what
blocked it. Current drafts: `routing/EDGES.md` (Valhalla edges, PR #4) and `packages/check/src/types.ts` (merged).

### Check rules (decided; QA tests each one)
- Exactly at a limit = not exceeded, but flagged "At the posted limit"; optional clearance margin (default 0).
- Conflicting limits for one thing: the stricter wins and is flagged (brief's required test).
- Gross, single axle and axle group limits kept separate (Routing logic 7). The current engine compares single-axle
  limits with the heaviest axle group as a stand-in: to be fixed in M2.
- Units: t vs kg, m vs ft, converted in the pipeline; unparseable = UNKNOWN.
- Over vs under (Routing logic 4): a bridge's mass limits apply to traffic on it; a structure's height applies to
  roads in `passes_under`; a way's own maxheight applies to traffic on it (e.g. truss bridges).
- TMR special-purpose-vehicle limits never apply to ordinary trucks.
- Restricted access vehicles (B-doubles, later): every segment off the approved network is flagged, first and last km included.
- Every reroute reruns every check.

## Hosting (Ben, 2026-12-30: approved; "Host it on the games paid cloudflare")
- Everything on the game's paid Cloudflare account ("Toonskiers Game"): front end as static assets on a Worker,
  Valhalla + the Truck API in Cloudflare Containers (smallest instance, scale to zero). Works with the laptop off.
- The laptop keeps a local copy (`npm run stack`) for development.
- NHVR data stays on your machine only (its terms ban publishing). The hosted build uses only redistributable data.

## Milestones (the brief's, with stops)
0. This plan. **Stop for approval.**
1. Data pipeline + SEQ coverage report: how many bridges have height, gross or axle limits, how many have none.
   **Stop.** If coverage is too poor to be useful, I'll say so plainly.
2. Routing API + checker, with tests: per-segment output, reroute loop, units, conflicts, axle groups.
3. Planning interface (phone and computer): profiles, confirm height and mass before each trip, search or drop a pin,
   compare up to 3 routes by time, distance and unknown count.
4. Driving view with simulated GPS playback: next turn, speed limit if known, ETA, next restriction, vehicle height,
   voice, wake lock, night mode, offline route and warnings, UNKNOWN vs BLOCKED by icon and text.
5. QA report + README (limits, data dates, licences, web app limits incl. background GPS, native recommendation).
Commit at each milestone; push and deploy only with your OK.

## Who does what
- Development Manager: plan, routing, API, check engine, front end (via sub-agents/workers), integration, verification.
- Data and Research Manager: pipeline, store, provenance, licences, coverage report.
- QA and Safety Manager: adversarial safety tests (independent of routing), the 10+ real SEQ routes for you to
  check with map links, UX review, release gate.

## Risks
- **Coverage**: OSM in SEQ has few bridge mass limits (likely most bridges UNKNOWN). The M1 report will show it.
  A route full of UNKNOWNs is honest but may not be useful.
- **NHVR**: networks are the best source for B-doubles but can't be hosted; the hosted demo can't show them.
- **Web app limits**: browsers stop GPS in the background and voice can be cut off; a native app may be needed for
  real driving. M5 gives a recommendation.
- **Laptop**: 16 GB RAM shared with other work; tile builds and the pipeline are kept to SEQ.
- **Under-structure matching**: pairing roads with the bridges above them by layer and shared nodes will have gaps;
  where unsure, the result is UNKNOWN, never PASS.
- **QSpatial layers frozen since April 2024**: dates shown; NHVR preferred where they overlap (locally).

## Open questions for Ben
1. Database: one GeoPackage file for the prototype (recommended) or PostGIS now?
2. Pushing: may we keep pushing code to the public GitHub repo (code and ODbL data only, never NHVR)?
3. Hosting: deploy the test site to the game's Cloudflare account plus a tunnel to the laptop, when M3 is ready?
4. B-doubles (later): a segment off the approved network is BLOCKED for now (first and last km too), so a
   depot off the network gets no route without a permit. OK, or should it be shown as a warning instead?
5. QLDTraffic closures key: will you email for the free key (optional)?
