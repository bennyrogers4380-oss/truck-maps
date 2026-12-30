# Truck Maps: test plan (QA and Safety Manager, 2026-12-30)

Owner: QA and Safety Manager (independent of the builders). The SPEC safety rules come first. A failure in section 1 or 2
**blocks a release**. Only Ben can overrule that. Status: draft v0, written before the lead's PLAN.md. Test IDs stay fixed.
File paths and harness names get filled in once PLAN.md picks the API and front-end layout.

## 0. Scope, levels and terms
- **Levels**: `U` = unit (checker/pipeline functions), `A` = API contract (route + check endpoint, recorded or live
  Valhalla), `E` = end-to-end in a real browser (Playwright, phone viewports), `S` = static check of the build output/repo.
- **Route statuses** (PLAN.md): `BLOCKED` ("Blocked: exceeds known limit"), `UNVERIFIED` ("Unverified: checks could
  not run"), `UNKNOWN_ITEMS` (checks ran, some element has "Unknown limit"), `NO_KNOWN_RESTRICTION` ("No known
  restriction found"). There is no "safe" or "legal" status. Order: BLOCKED > UNVERIFIED > UNKNOWN_ITEMS > clear.
- **Unknown never clear**: any unknown element => at best UNKNOWN_ITEMS, never NO_KNOWN_RESTRICTION.
- **Runnable specs**: `tests/safety/*.test.ts` (Vitest) against `tests/safety/contract.ts`. Worker 152 wires the
  engine in `adapter.ts` and sets `READY = true`. Until then they skip, and **skipped counts as FAIL at the release gate**.
  `build-scan.test.ts` runs the static R2/R6 checks with `BUILD_DIR=<web dist>`.
- **Fixtures**: synthetic test data lives only under `tests/fixtures/`. Every fixture record has `"fixture": true` and a
  `source` that starts with `TEST FIXTURE`. Fixtures are never real data presented as real (SPEC rule 6).

## 1. Safety rule tests (one block per SPEC rule; all release-blocking)

### R1 Missing data is UNKNOWN, never safe. Never infer a bridge capacity.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R1-01 | U | Bridge with no maxweight/maxaxleload and no PostGIS limit | element status `UNKNOWN`, capacity `null` (not 0, not default, not copied) |
| R1-02 | U | Bridge with no limit next to a bridge that has one (same road, same span type) | still `UNKNOWN`, no value carried over from neighbours, design standard or road class |
| R1-03 | U | Height structure (underpass) with no maxheight | `UNKNOWN` for height |
| R1-04 | U | Limit tag present but unparseable (`maxheight=default` is on 331 SEQ ways, `maxweight=inf` on 12, `none`, `signed`, garbage, wrong units) | `UNKNOWN` plus a parse warning, never treated as unlimited. `none` only counts if a cited source says "no limit" |
| R1-05 | A | Route crossing one unknown bridge, everything else clear | status `UNKNOWN_ITEMS`, the bridge is listed by name/location |
| R1-06 | E | Same route in the UI | the unknown bridge is visibly marked on the map and in the list with "no limit data". Nothing green or tick-styled suggests it was checked OK |
| R1-07 | U | Vehicle profile field left empty (e.g. height not entered) | the check for that dimension is `UNKNOWN`/route `UNVERIFIED`, or the UI refuses to route. Never a default height |
| R1-08 | S | Grep the code for default capacities/heights used as fallback values for restrictions | none found (reviewed by hand) |

### R2 Never call a route "safe" or "legal". Say "no known restriction found".
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R2-01 | S | Scan the built UI strings, i18n files, voice prompts and API messages for `safe`, `legal`, `approved for your truck`, `cleared`, `OK to drive`, `compliant` (case-insensitive, whole word; allowlist only for disclaimers like "not certified ... legal") | no hits outside the reviewed allowlist |
| R2-02 | E | Clear route in the UI | the summary says "No known restriction found" (or the agreed wording) plus the prototype disclaimer |
| R2-03 | E | Voice/TTS prompts (when added) | same scan as R2-01 on the spoken text |
| R2-04 | E | Icons/colours: a clear route does not use a shield/tick badge that reads as "safe" | reviewed in UX pass, screenshot attached |

### R3 If a known limit is exceeded, block the route. No one-tap override.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R3-01 | U | Height over maxheight by 1 cm | `BLOCKED` |
| R3-02 | U | Vehicle exactly at a posted limit, or within the user's clearance margin (default 0) | not BLOCKED; finding `at_limit` with "At the posted limit". With margin 0 there is no hidden margin: 1 cm over blocks (lead, 2026-12-30) |
| R3-03 | U | Gross mass over bridge maxweight, axle group over maxaxleload, width/length over limits | `BLOCKED` for each, with the limiting element named |
| R3-04 | U | Units: t vs kg, m vs ft/in (`maxheight=13'6"`), comma decimals | converted correctly. A unit it can't read gives `UNKNOWN`, never a pass |
| R3-05 | A | Valhalla returns a candidate through a structure that PostGIS says is too low/light | the API drops it or returns `BLOCKED`. It never returns it as the chosen route |
| R3-06 | A | Every candidate is blocked | the API says there is no route found within known limits, with the blocking elements listed. It never falls back to the blocked route |
| R3-07 | E | Blocked route in the UI | no "Start", "Go anyway" or "Ignore" control on a blocked route. Changing the vehicle profile to get past it needs deliberate re-entry (re-typing a value, not a toggle), and the route is re-checked |
| R3-08 | E | A tap on the blocked element in the map | shows the limit, source and date. No navigation starts |

### R4 If a check fails or data won't load, show the route as unverified.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R4-01 | A | PostGIS/restrictions service down (inject a connection error) | the route comes back `UNVERIFIED` with a reason. Never `NO_KNOWN_RESTRICTION` |
| R4-02 | A | Checker times out part way along the route | `UNVERIFIED`. Elements already checked are not reported as a full pass |
| R4-03 | A | One data layer missing or stale (e.g. NHVR layer absent, closures feed older than its max age) | `UNVERIFIED` with which layer, and its retrieval date |
| R4-04 | E | Front end can't reach the API, or the network drops mid-route | banner "Unverified: checks could not run". A cached old verdict is not shown as current |
| R4-05 | E | Offline/PWA cached tiles but no check service | map may show. Routing verdict `UNVERIFIED` |
| R4-06 | U | Checker gets zero restriction rows for a whole route corridor (suspiciously empty) | treated as a data-load failure → `UNVERIFIED`, not as clear |

### R5 Every restriction stores source, licence, retrieval date and confidence.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R5-01 | S | DB schema check | `source`, `licence`, `retrieved_at`, `confidence` are NOT NULL on every restriction/network table |
| R5-02 | U | Pipeline import of each source | every imported row has all four set. A row missing one is rejected and logged, not stored with blanks |
| R5-03 | S | Licences in the DB match DATA_SOURCES.md entries | there is no licence value without a DATA_SOURCES.md entry |
| R5-04 | E | Tap any restriction in the UI | shows source, retrieval date and confidence (licence is reachable from the details/about) |
| R5-05 | U | TMR SPV-only bridge/culvert restrictions | stored with scope = special purpose vehicles; **not applied and not shown** for ordinary truck profiles (lead, 2026-12-30; SPV profiles later) |

### R6 Never invent data. Test fixtures labelled and kept out of production builds.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R6-01 | S | Production build output (dist/, PMTiles, any bundled JSON/GeoJSON, DB seed) | there are no `TEST FIXTURE` strings, no `"fixture": true` records and no files from `tests/fixtures/` |
| R6-02 | S | Production DB/API | `SELECT count(*) WHERE source LIKE 'TEST FIXTURE%'` = 0 |
| R6-03 | S | Each fixture file | has a header label. A CI check fails on an unlabelled file under `tests/fixtures/` |
| R6-04 | S | Repo/git | no NHVR files committed (only paths in `data/local/`, which is gitignored). No file with an unconfirmed licence |
| R6-05 | U | Restriction values in the DB trace to a source record (source feature ID / OSM way+version) | each one is traceable. No hand-typed values without a cited source |

### R7 Signs and permit conditions override the app; say so before navigation starts.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R7-01 | E | Press Start on any route, whatever its verdict | a notice "Road signs and permit conditions override this app" appears first and is acknowledged before guidance begins. A small footer doesn't count |
| R7-02 | E | The notice is readable at night and in landscape | it passes the UX checks in section 4 |
| R7-03 | E | Re-route during navigation | a short banner + voice line "Signs and permits override the app" (full screen only before start). A worse status (to UNVERIFIED/BLOCKED) is announced at once |
| R7-04 | E | Prototype disclaimer ("not certified for real loads") | shown on first run and on the about screen |

## 2. Verdict logic (release-blocking)
| ID | Test | Pass when |
|---|---|---|
| V-01 | Every mix of element states (clear/unknown/blocked) × check ok/failed, as a truth table | BLOCKED > UNVERIFIED > NO_KNOWN_RESTRICTION, and a failed check is never better than UNVERIFIED |
| V-02 | The independent checker runs on every candidate, not just the chosen one (SPEC routing 3) | each candidate in the response carries its own verdict |
| V-03 | Valhalla says "ok" but PostGIS has a restriction Valhalla's OSM tags lack | PostGIS wins |
| V-04 | Over vs under (SPEC routing 4): a route on the *upper* road of a grade separation, under a low structure on the *lower* road | height is only checked for the road that actually passes under. Mass is only checked for the road on the bridge. Uses way IDs + `layer` + direction |
| V-05 | Direction-dependent limits (one-way clearance, `maxheight:forward/backward`) | the limit is applied only in the matching direction |
| V-06 | Closures: an active closure on the candidate route | blocked or avoided. A closure feed that failed to load → UNVERIFIED (R4-03) |
| V-07 | Approved network: a vehicle class outside its approved network (e.g. B-double on a non-B-double road, once B-doubles are in) | flagged per the lead's rule (pending the rest of the brief), never silently allowed |

## 3. SEQ route checks (labelled test-route set)
Real-data candidates: `tests/routes/candidates.md` (40 SEQ structures from OSM with way ID, version and date; raw pull `osm_seq_limits_2026-12-30.json`). Verified cases: `tests/routes/seq_routes.json`, one record per case. Each case is run against each build (`A` level, then
spot-checked in `E`). **Every real-world location must be verified from a cited source (OSM way ID + version, or the
NHVR/TMR/QSC feature ID and retrieval date) before it enters the set. Nothing is filled in from memory.** Unverified
candidates stay in `tests/routes/candidates.md` until checked.

Record format:
```json
{ "id": "SEQ-LB-01", "category": "low-bridge-under", "label": "plain-words description",
  "from": [lon, lat], "to": [lon, lat], "vehicle": "rigid-4.3m-22t",
  "structure": { "osm_way": 0, "osm_version": 0, "layer": 0, "source": "...", "retrieved": "YYYY-MM-DD" },
  "known_limit": { "maxheight_m": null, "maxweight_t": null },
  "expect": "BLOCKED | UNVERIFIED | NO_KNOWN_RESTRICTION | AVOIDS:<way id>",
  "why": "which rule / check this exercises", "verified_by": "worker, date" }
```

Categories (target at least 3 verified real cases each, plus synthetic fixtures for the edge cases real data can't give):
| Code | Category | Expected app behaviour |
|---|---|---|
| LB | Low bridge / underpass with a signed maxheight, vehicle taller | route avoids it, or BLOCKED if no alternative |
| LBc | Same structure, vehicle lower than the limit | may pass under. Verdict depends on the rest of the route |
| MB | Load-limited bridge, vehicle heavier | avoided/BLOCKED |
| MBc | Same bridge, vehicle lighter | allowed |
| OU | Over vs under: grade separation where the low structure is on one road and a mass-limited deck on the other | each road checked for its own dimension only (V-04) |
| UK | Bridge with no limit data on an otherwise clear route | UNVERIFIED, bridge flagged (R1-05) |
| CL | Known closure (fixture-backed, since real closures are short-lived) | avoided. Feed failure → UNVERIFIED |
| NW | Approved heavy vehicle network on/off (general access vs B-double, once B-doubles are in) | follows network rules |
| SPV | TMR SPV-only restriction on a route used by an ordinary semi | not applied to the ordinary truck (R5-05) |
| BASE | Plain long SEQ runs (e.g. port to an inland freight hub, Gold Coast to Sunshine Coast) on motorways | succeeds with a sensible ETA. Used as a regression baseline |
| DIR | Direction-dependent clearance | correct per direction (V-05) |

Vehicle profiles for the set (configurable; general-access rigids and semis first per SPEC):
`rigid-4.3m-22t`, `rigid-3.5m-12t`, `semi-4.3m-42.5t` (6-axle general access), `semi-4.6m-42.5t` (high-cube,
needs permits/route), later `bdouble-4.3m-62.5t`. Exact axle group masses are taken from NHVR general mass limits with
the source cited, not typed from memory.

Source of real cases: OSM `maxheight`/`maxweight` on `bridge=*`/`tunnel=*`/`covered` ways in the SEQ extract (the
Data and Research Manager's pipeline output), cross-checked with TMR/QSC layers where licensed. Picked by a QA worker
and reviewed by me before they count.

## 4. UX criteria and review (release-blocking only where a safety message is hidden or unreadable)
Two layouts (Ben, 2026-12-30): **phone in a cab mount** (portrait and landscape, often at night) and **computer
planning** (desktop browser). Checked in a real browser (Playwright, Chromium), screenshots to `tests/ux/<build>/`.
Viewports: phone 360x800, 412x915 portrait, 800x360 and 915x412 landscape; desktop 1366x768 and 1920x1080; one tablet.

Phone / cab mount (driving):
- UX-01 Status line and next warning readable at arm's length (~60 cm): status text >= 20 px bold, warning text >= 18 px,
  distance-to-hazard number >= 28 px. Nothing safety-related under 14 px.
- UX-02 Contrast >= 4.5:1 for body text and >= 3:1 for icons (WCAG AA) in day AND night themes.
- UX-03 Night theme: dark map and chrome, no large white panels or white flash on load/route change, and it can follow
  the system/time of day. The brightest area is the warning itself.
- UX-04 Touch targets >= 48x48 px (prefer 56 for driving controls), >= 8 px apart. Start, re-route, mute and recentre can
  be reached in both orientations without scrolling.
- UX-05 Status is never shown by colour alone: text + icon + colour (colour-blind safe: no red/green-only pairs).
- UX-06 Landscape: the map keeps >= 50 % of the width. The status/warning panel stays visible and is not cut off by the
  notch/safe area.
- UX-07 While driving: no text entry needed, no modal over the map except the R7 notice before start and a worsening
  status (to BLOCKED/UNVERIFIED), which is announced at once.
- UX-08 Warnings before an unknown or limited structure come at the configured alert distance. Distances and voice are
  in settings and are remembered.
- UX-09 Screen stays awake during navigation (Wake Lock), and the app says so if it can't.
- UX-10 Works at 200 % font size / browser zoom without hiding the status.
- UX-11 Most routes will be UNKNOWN_ITEMS (bridge mass limits are known on ~1.4 % of SEQ bridges, D&R 2026-12-30), so
  unknowns must not bury a real block. Test with a fixture route that has 1 BLOCKED item and 30 UNKNOWN items:
  (a) the BLOCKED item is first in every list and on the status line, with its own colour, icon and words;
  (b) unknowns are grouped by kind with a count ("23 bridges: no mass limit data"), not 30 separate warnings, and
  each group opens to the list with sources; (c) a route with blocks never looks like the common all-unknown case at a
  glance (screenshot side by side, phone and desktop); (d) while driving, unknowns are announced only on approach
  (UX-08), never as a stream of alerts; (e) "unknown" stays visible for every item, never hidden as "too common".
  Also on route compare (UX-20): fewer unknowns is shown, but a route is never labelled "best" or "recommended" for it.

Computer (planning):
- UX-20 Route list and map side by side. Each candidate shows its status, the count of blocked/unknown items, and its
  restrictions with source, date and confidence (R5-04), without extra clicks.
- UX-21 Vehicle profile form: every SPEC field, units shown, empty field is shown as "not entered" (R1-07), keyboard-only
  use works, labels on every input.
- UX-22 Clicking a restriction in the list highlights it on the map and the other way round. Unknown-limit structures
  are visible on the map at the zoom that shows the whole route.
- UX-23 The same wording rules (R2) and the R7 notice apply. "Send to phone"/printing (if added) carries the status and
  date checked.

Both: R2 wording, the R7 notice before start, and the prototype disclaimer pass in every viewport. Findings go to the
lead's board (`TASKS\Truck Maps.md`) as concrete fixes with a screenshot path.

## 5. Release gate (before each GitHub test release)
A pass/fail list goes on `TASKS\Truck QA and Safety.md`: every R*/V* test, the route set summary (pass/total per category),
UX blockers, and the build/commit hash. Any R or V failure = **NO RELEASE**. Only Ben can overrule that.

### 5.1 Gate for the first phone test build (Cloudflare, M2)
Each line is PASS / FAIL / N/A with evidence (command output, screenshot path). "Block" lines = NO RELEASE if they fail.
Commit, build hash and URL go at the top of the list on the board.
1. Block: `npx vitest run tests/safety`: 0 fail and 0 skips, with `BUILD_DIR` and `ROUTE_RUN_DIR` set (the G9 route set runs locally against Valhalla and
   the real store). CI only: `scripts/safety-gate.mjs` lets the route set skip when `ROUTE_RUN_DIR` is unset.
2. Block: build scan on the deployed bundle (`BUILD_DIR=apps/web/dist npx vitest run tests/safety/build-scan.test.ts`):
   R2-01 no safe/legal wording, N-07 no approved/authorised route wording, R6-01 no fixtures, R6-04 no NHVR data.
3. Block: CI safety gate green on the release commit (skipped safety test = fail).
4. Block: the prototype disclaimer and the R7 notice (signs and permits override the app) show before navigation starts.
5. Block: Start is unavailable until height and mass are confirmed for this trip (UX-30). Empty fields show "not entered".
6. Block: an UNKNOWN structure on the route shows as unknown (text + icon), never as clear, before and during navigation.
7. Block: a BLOCKED route has no Start/override button. If no route is left, the app says what blocked it.
8. Block: routing service or data down => "unverified" / "no route could be checked", never an unchecked route (R4, G8).
9. Block: every restriction shown has source, date and confidence (R5-04) one tap away at most.
10. Block: B-double/network wording: off-network is flagged; on-network says "guidance only", never "approved route".
11. Block: no public OSM tile server in the deployed build (network tab on load, pan and zoom); map attribution is shown.
12. Route set: the G9 routes run on this build; pass/total per category. Any returned route with a BLOCKED segment = FAIL.
13. UX (phone 360x800 and 412x915 portrait, 915x412 landscape, night theme): UX-01, 02, 04, 05, 06 checked with screenshots
    in `tests/ux/<build>/`. Block only if a safety message is hidden, cut off or unreadable; the rest go to the lead's board.
14. Privacy: location history off by default (UX-32); nothing sent to third parties beyond the map/route hosts listed.

## 6. Decisions (Development Manager, 2026-12-30)
1. At a posted limit (or within the user-set clearance margin, default 0) = not blocked, flagged "At the posted limit". No hidden margins.
2. Wording "No known restriction found"; statuses as in `tests/safety/contract.ts`.
3. TMR SPV restrictions never apply to ordinary trucks and are not shown for them in M1.
4. Re-route: short banner + voice line; full R7 screen only before navigation starts.
5. The rest of the brief arrived 2026-12-30: see section 7.
6. Harness: Vitest (TS), pytest (Python pipeline), Playwright (UI).

## 7. Ben's Required tests (full brief, 2026-12-30) mapped to this plan
Status: **have** = spec exists and passes on main; **partial** = some cases; **gap** = needs a contract change and/or new tests (G-numbers below).

| Brief Required test | Tests here | Status |
|---|---|---|
| Limit below, equal to and above vehicle value | R3-01, R3-02 (at limit, margin), R2-02 | have. Add "below" per kind (B-01) |
| Over versus under the same bridge | V-04 (both directions of the rule) | partial: G5 (how passesUnder is derived) |
| Missing, malformed and conflicting limits (stricter wins, flagged) | R1-01..04, lowest-variant-wins (engine) | partial: G2 (no conflict flag) |
| Tonnes vs kilograms; metres vs feet | R3-04 | partial: add `14'`, `4.5m`, `13 ft 6 in`, `5000kg`, `5,000` (B-02) |
| Axle group over limit while gross passes | R3-03 (maxaxleload only) | gap: G3 |
| One-way and direction-specific restrictions | V-05 (direction-specific) | partial: G4 (one-way) |
| Off-network B-double segment (incl. first/last km, item 6) | V-07 (placeholder) | gap: G6 |
| Reroute after a missed turn (item 9: rerun all checks) | R7-03 (banner only) | gap: G7 |
| Database or routing service unavailable | R4-01..03 (store) | partial: G8 (routing service) |
| At least 10 real SEQ routes with map links | tests/routes/seq_routes.json (21) + route-set.test.ts | have (G9) |

Other brief items that need tests (routing logic and App):
| Brief item | Test | Status |
|---|---|---|
| 5 Reroute around violations; if no route, explain what blocked it | R3-05, R3-06 (A level) | waits for API |
| 8 Per segment PASS/BLOCKED/UNKNOWN with reason and source | new S-01..03 | gap: G1 |
| Done means: zero known violations in returned routes | route-set run: no returned route has a BLOCKED segment | waits for API |
| Unknown bridges visible before and during navigation | R1-06 + E2E in driving view (simulated GPS) | waits for UI |
| Confirm height and mass before each trip | E2E: Start is unavailable until the profile is confirmed for this trip | new UX-30 |
| UNKNOWN and BLOCKED differ by icon and text | UX-05 | have (criteria) |
| Wrong-limit reports go to a review queue, never change routing | E2E/API: a report doesn't change the next route's result | new UX-31 |
| Location history off by default | E2E: fresh install stores no positions (localStorage/IndexedDB empty of tracks) | new UX-32 |
| Active route and warnings kept if reception drops | R4-04 + E2E offline toggle mid-route | waits for UI |
| Compare up to 3 routes by time, distance, unknown count | UX-20 | have (criteria) |

### Gaps against the current contract (`tests/safety/contract.ts`, engine on main)
Specs written 2026-12-30 (contract v2, agreed with the lead): G1-G4, G6, G7 in `tests/safety/brief.test.ts`
(S-, C-, A-, O-, N-, R- IDs), G5 engine side there (U-01/02) and the derivation in `tests/pipeline/test_passes_under.py`
(pytest, skips until `pipeline/passes_under.py` exists). On main's engine: 24 fail until M2 (the gaps, incl. N-05), the rest pass.
G3 changed R3-03: `maxaxleload` is now the single-axle limit. G8 and G9 need the routing API (A/E level).
- **G1 Per-segment result (item 8).** `RouteResult` has route-level `status` plus findings per restriction. Add
  `segments: { edgeIndex, osmWayId, status: 'PASS'|'BLOCKED'|'UNKNOWN', reasons: string[], sources: Provenance[] }[]`.
  There must be exactly one entry per input edge, in order. A check failure on a segment = UNKNOWN. PASS needs every
  applicable kind checked against known data. Tests: S-01 one entry per edge; S-02 a route's status is derived from
  its segments (any BLOCKED => BLOCKED; any UNKNOWN => at best UNKNOWN_ITEMS); S-03 every BLOCKED or UNKNOWN segment
  has a reason and a source. "PASS" stays internal: the UI still says "No known restriction found" (R2).
- **G2 Conflicting limits flagged.** The engine applies the lowest of several values but doesn't say so. Add
  `conflict?: { values: number[]; sources: Provenance[] }` on the finding, and a message that names the stricter value
  used. Test: OSM 4.6 vs TMR 4.4 on the same structure => 4.4 applied, finding flagged as a conflict, both sources listed.
- **G3 Gross, single axle and axle group kept separate (item 7).** Today `maxaxleload` is compared with the heaviest
  *group*, so single-axle and group limits are mixed (conservative, but item 7 says keep them separate).
  - Vehicle: `axleGroups: { type: 'single'|'tandem'|'tri'|'quad'; axles: number; massT: number }[]` (masses as
    entered; never defaulted, R1-07).
  - Restriction kinds: `maxaxleload` (single axle) and a separate axle-group kind, e.g. `maxgroupload` with a group
    type. Source tags/layers to be agreed with D&R.
  - Tests: group over its limit while gross passes => BLOCKED naming the group. A single-axle limit is checked against
    the heaviest single axle, not a group total. If the vehicle's axle data is missing, an axle limit gives UNKNOWN.
- **G4 One-way.** There's no access/one-way kind. Either the engine gets `oneway` per edge (from OSM) and marks a
  segment driven against it BLOCKED, or the API proves Valhalla respects it. QA wants the independent check (item 3).
  Test: an edge with `forward:false` on a `oneway=yes` way => BLOCKED.
- **G5 Over/under derived from way IDs, layers and direction, not nearest-point snapping (item 4).** `passesUnder` is
  supplied from outside the engine. Its derivation (routing/pipeline) needs its own tests (pytest or Vitest, whichever
  owns it). (a) A road crossing under a bridge (shared-node-free crossing, lower layer) gets the bridge in
  `passesUnder`. (b) A parallel road within 5 m of a low structure that doesn't cross it does NOT. (c) A road joining
  the bridge deck gets no `passesUnder`. (d) A crossing where `layer` is missing => UNKNOWN for height, not a guess.
  Real cases come from the OU candidates in `tests/routes/candidates.md`.
  D&R rule (2026-12-30): an untagged road crossing a layer>=1 structure with no shared node passes under it
  (`implicit_layer0`, confidence medium). It only adds heights. Tests g5f-g5l: medium confidence and the right
  direction; rail, foot, cycle and `man_made=bridge` structures are found; an untagged ramp crossing an untagged road
  is unknown both ways (never dropped); `layer` without `bridge` still counts; equal layers are unknown; a tagged road
  isn't implicit; a shared node is never implicit.
- **G6 Approved networks (item 6).** Network rows give UNKNOWN for now. Needed: Vehicle `restrictedAccess: boolean` +
  `networks` (e.g. `b-double`), and a network table per class. Tests: a B-double segment off the B-double network =>
  flagged per segment, including the first and last km (a fixture route whose first 600 m is off network). A general
  access semi isn't flagged on the same roads. Network data missing => UNKNOWN, never assumed on-network. NHVR data
  stays local (fixtures are synthetic).
  **Network data is guidance only (D&R, 2026-12-30: NHVR says downloaded network copies can't define authorised
  routes).** The app must never say or imply a route is approved, authorised or permitted. N-05: a fully on-network
  B-double route has no approval claim and says network data is guidance only. N-06: no approval claim in any network
  scenario. N-07 (build scan): no "approved/authorised route" text anywhere in the shipped build.
- **G7 Reroute reruns every check (item 9).** API/E2E: simulated GPS leaves the route. The new route's result has a
  new check timestamp/ID, its segments are re-checked (a restriction added to the store between the two requests shows
  up), and no cached verdict is reused.
- **G8 Routing service unavailable.** API test: Valhalla down or timing out => clear "no route could be checked"
  response, status UNVERIFIED, and never an unchecked route.
- **G9 10+ real SEQ routes with map links for Ben.** `tests/routes/seq_routes.json` + a `MANUAL_CHECK.md` table: from/to,
  vehicle, expected result, the structure(s) it exercises (OSM way link), and an openstreetmap.org directions link to
  look at it (viewing only, not tile use in the app). They'll be built from the candidates once the routing API runs.
  At least: 3 low clearance, 3 load-limited bridges, 2 over/under, 1 unknown-limit bridge, 1 long motorway baseline.
  **Done 2026-12-30 (QA):** 21 cases (LB 5, MB 8, UK 3, OU 3, LBc 1, BASE 1) in `tests/routes/seq_routes.json`,
  table in `tests/routes/MANUAL_CHECK.md`, run by `tests/routes/run_routes.py` (Valhalla) then
  `tests/safety/route-set.test.ts` (check engine + real store; skipped unless ROUTE_RUN_DIR is set). First run 46/46.
