# Truck API (M2)

`POST /route` and `GET /health`. Prototype, not certified for real loads.

- Asks the routing service (`routing/truck_route.py --serve`, Valhalla truck costing) for candidate routes.
- Checks **every** candidate with `@truck-maps/check` against the restriction store
  (`truck-maps.store.v1`, read fresh on every check). Valhalla is never the check.
- If every candidate is BLOCKED: reroutes with Valhalla `exclude_locations` at the midpoint of each BLOCKED
  segment, up to `MAX_REROUTE_ROUNDS` (3) extra rounds, rechecking every route each round. If still blocked,
  `explanation` says what blocked it. Blocked routes are returned with no `start` action.
- Any failure (routing, store missing/bad, edge without way id/direction, check error) = UNVERIFIED or `error`.

Request: `{ from: [lat, lon], to: [lat, lon], vehicle: <check engine Vehicle>, hazmat?: bool, alternates?: 0..3 }`.
Height, width, length and gross mass are required to route (no default truck). Response: `ApiRouteSet`
in `src/plan.ts` (routes match the web app's `CandidateRoute`).

Run: `npm start -w @truck-maps/api` with env `API_PORT` (8787), `VALHALLA_URL` (http://127.0.0.1:8002),
`STORE_PATH` (default `apps/web/public/data/restrictions-seq.v1.json`), `ALLOWED_ORIGINS`.
Tests: `npx vitest run apps/api` (labelled routing fixture + TEST FIXTURE stores).
