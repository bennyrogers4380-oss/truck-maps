# Truck Maps: test plan (QA and Safety Manager, 2026-12-30)

Owner: QA and Safety Manager (independent of the builders). The SPEC safety rules come first. A failure in section 1 or 2
**blocks a release**. Only Ben can overrule that. Status: draft v0, written before the lead's PLAN.md. Test IDs stay fixed.
File paths and harness names get filled in once PLAN.md picks the API and front-end layout.

## 0. Scope, levels and terms
- **Levels**: `U` = unit (checker/pipeline functions), `A` = API contract (route + check endpoint, recorded or live
  Valhalla), `E` = end-to-end in a real browser (Playwright, phone viewports), `S` = static check of the build output/repo.
- **Verdicts the app may give a route** (these are the only ones allowed, final names come from PLAN.md):
  `BLOCKED` (a known limit is exceeded), `UNVERIFIED` (unknown data on the route, or a check/data load failed),
  `NO_KNOWN_RESTRICTION` (every element was checked and has known data within limits). There is no "safe" or "legal" verdict.
- **Unknown beats clear**: if any element is unknown, the route is UNVERIFIED, never NO_KNOWN_RESTRICTION.
  BLOCKED beats both.
- **Fixtures**: synthetic test data lives only under `tests/fixtures/`. Every fixture record has `"fixture": true` and a
  `source` that starts with `TEST FIXTURE`. Fixtures are never real data presented as real (SPEC rule 6).

## 1. Safety rule tests (one block per SPEC rule; all release-blocking)

### R1 Missing data is UNKNOWN, never safe. Never infer a bridge capacity.
| ID | Lvl | Test | Pass when |
|---|---|---|---|
| R1-01 | U | Bridge with no maxweight/maxaxleload and no PostGIS limit | element status `UNKNOWN`, capacity `null` (not 0, not default, not copied) |
| R1-02 | U | Bridge with no limit next to a bridge that has one (same road, same span type) | still `UNKNOWN`, no value carried over from neighbours, design standard or road class |
| R1-03 | U | Height structure (underpass) with no maxheight | `UNKNOWN` for height |
| R1-04 | U | Limit tag present but unparseable (`maxweight=default`, `none`, `signed`, garbage, wrong units) | `UNKNOWN` plus a parse warning, never treated as unlimited. `none` only counts if a cited source says "no limit" |
| R1-05 | A | Route crossing one unknown bridge, everything else clear | verdict `UNVERIFIED`, the bridge is listed by name/location |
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
| R3-02 | U | Height exactly equal to the limit | agreed rule documented (proposal: equal = `BLOCKED` unless the source states the clearance includes margin; flag to lead) |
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
| R5-05 | U | TMR SPV-only bridge/culvert restrictions | stored with scope = special purpose vehicles and **not applied** to ordinary truck profiles (SPEC Data). They are still shown as info if the lead decides so |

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
| R7-03 | E | Re-route during navigation | the notice isn't needed again unless the verdict worsens (proposal). A worse verdict (to UNVERIFIED/BLOCKED) is announced at once |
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
Kept in `tests/routes/seq_routes.json`, one record per case. Each case is run against each build (`A` level, then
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

## 4. UX review (release-blocking only where it hides a safety message)
Run in a real browser (Playwright, Chromium). Viewports: 360×800 and 412×915 portrait, 800×360 and 915×412 landscape,
plus one tablet. Day and night mode. Screenshots go to `tests/ux/<build>/`.
- Verdict and next-warning readable at arm's length: verdict text ≥ 20 px, warning text ≥ 18 px, contrast ≥ 4.5:1
  (WCAG AA) in both modes, and night mode doesn't dazzle (no large white areas).
- Touch targets ≥ 48×48 px. Start, re-route and mute are reachable one-handed in both orientations.
- BLOCKED/UNVERIFIED states use text + icon + colour (never colour alone).
- The warning before an unknown or limited structure comes at the configured alert distance. The distance can be changed.
- The R7 notice and disclaimer can't be hidden behind the keyboard or the map controls.
- Findings → the lead's board (`TASKS\Truck Maps.md`) as concrete fixes with a screenshot path.

## 5. Release gate (before each GitHub test release)
A pass/fail list goes on `TASKS\Truck QA and Safety.md`: every R*/V* test, the route set summary (pass/total per category),
UX blockers, and the build/commit hash. Any R or V failure = **NO RELEASE**. Only Ben can overrule that.

## 6. Open questions (for the lead; Ben only if it's his call)
1. Equal-to-limit rule (R3-02) and whether any clearance margin is applied.
2. Final verdict names and UI wording for "no known restriction found".
3. Whether TMR SPV restrictions are shown as info to ordinary trucks.
4. Re-showing the R7 notice on re-route (R7-03).
5. The rest of SPEC routing logic (item 4 onward) is still pending from Ben. V-04/V-05/V-07 will be updated when it arrives.
6. Test harness layout (pytest for pipeline/checker, Vitest + Playwright for front end?) follows PLAN.md.
