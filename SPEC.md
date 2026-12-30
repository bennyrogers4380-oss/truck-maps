# Truck Maps: Ben's brief (Ben's words verbatim)

First paste (2026-12-30) was cut off at Routing logic item 4; Ben sent the full brief on the board at 21:15 the same
day. Below is the full brief, replacing the cut version.

Ben's ask (chat, 2026-12-30): "First app is a trucking maps app that is like google maps, but includes closures,
bridge load rating etc in it. Iterate it, make it as good as possible. Make a web app initially, host on github for testing."
Later (chat): "Make it designed for phone and computer."

---

# Build: free truck navigation prototype (South East Queensland)

You are the lead agent. Plan first, delegate to subagents where work is independent, and integrate and verify the result yourself.

## Goal
A free truck navigation web app that routes by vehicle dimensions and mass, avoids known restrictions, uses approved heavy vehicle networks, and clearly flags bridges with no limit data. This is a prototype; it is not certified for real loads.

## Safety rules (non-negotiable)
1. Missing data is UNKNOWN, never safe. Never infer a bridge capacity.
2. Never call a route "safe" or "legal". Say "no known restriction found".
3. If a known limit is exceeded, block the route. No one-tap override.
4. If a check fails or data won't load, show the route as unverified.
5. Every restriction stores source, licence, retrieval date and confidence.
6. Never invent data. Test fixtures must be labelled and kept out of production builds.
7. Signs and permit conditions override the app; say so before navigation starts.

## Assumptions (configurable, pending driver interviews)
- First users: general access rigids and semis. B-doubles come second.
- Phone in a cab mount, landscape and portrait, often at night.
- Alert distances and voice settings are adjustable.

## Stack (challenge it in the plan if you have a better option)
- Self-hosted Valhalla in Docker, using an OpenStreetMap extract
- PostGIS for restrictions, networks and provenance
- Python data pipeline; TypeScript API
- React, TypeScript and MapLibre GL installable web app
- No paid APIs or keys. Do not use public OSM tile servers in production.

## Data
- OSM: roads, bridges, maxheight, maxweight, maxaxleload, HGV access
- NHVR National Network Map: per-network GeoPackage download, https://maps.nhvr.gov.au. I have found no stated reuse terms. Use locally only; do not commit or redistribute it until I confirm permission. If download needs a manual step, tell me exactly which files to get.
- Queensland Spatial Catalogue: heavy vehicle routes and restrictions. Some layers have been static since April 2024, so check dates and prefer NHVR where they overlap.
- TMR bridge and culvert restrictions cover special purpose vehicles. Do not apply them to ordinary trucks.
- Record every licence in DATA_SOURCES.md, including whether combining each source with OSM (ODbL) is compatible. Flag uncertainty; do not guess.

## Routing logic
1. Vehicle profile: type, height, width, length, gross mass, axle count, axle group masses, trailer, mass scheme.
2. Get candidate routes from Valhalla truck costing.
3. Independently check every candidate against PostGIS. Do not rely on Valhalla alone: a missing tag may be treated as unrestricted.
4. Distinguish driving OVER a bridge (mass) from driving UNDER one (height). Use OSM way IDs, layers and direction, not nearest-point snapping.
5. Reroute around violations. If no route exists, explain what blocked it.
6. For restricted access vehicles, flag every segment off the approved network, including the first and last kilometre.
7. Keep gross, single axle and axle group limits separate. Verify units.
8. Return per segment: PASS, BLOCKED or UNKNOWN, with reason and source.
9. Rerun all checks on every reroute.

## App
- Save multiple vehicle profiles; confirm height and mass before each trip
- Search or drop a pin; compare up to three routes by time, distance and unknown count
- Explain avoided roads, e.g. "12 t bridge limit"
- Driving view: next turn, speed limit if known, ETA, next restriction, vehicle height
- Large controls, night mode, voice guidance, screen wake lock
- UNKNOWN and BLOCKED must differ by icon and text, not colour alone
- Report a wrong limit when stopped; reports go to a review queue and never change routing automatically
- Location history off by default
- Keep the active route and its warnings available if reception drops
- Document web app limits, especially background GPS, and recommend whether to go native

## Subagents
- Data: ingestion, provenance, licences, coverage report
- Routing: Valhalla, restriction checker, API
- Frontend: planning and driving screens
- QA: adversarial safety tests, independent of the routing agent

Agree on the API schema and database schema before parallel work. Give each agent its own directories or worktree.

## Milestones
0. PLAN.md: architecture, schemas, risks and open questions. Stop for my approval.
1. Data pipeline and SEQ coverage report: how many bridges have height, gross or axle limits, and how many have none.
2. Routing API and restriction checker, with tests.
3. Planning interface.
4. Driving view, with simulated GPS playback.
5. QA report and README.

Stop after milestone 1 as well. If coverage is too poor to be useful, say so plainly.

## Required tests
- Limit below, equal to and above vehicle value
- Over versus under the same bridge
- Missing, malformed and conflicting limits (use the stricter one and flag it)
- Tonnes versus kilograms; metres versus feet
- Axle group over limit while gross mass passes
- One-way and direction-specific restrictions
- Off-network B-double segment
- Reroute after a missed turn
- Database or routing service unavailable
- At least 10 real SEQ routes for me to check manually, with map links

## Done means
- One documented command starts the full stack
- All tests pass; show me the actual output
- Zero known violations in returned routes
- Unknown bridges are visible before and during navigation
- README lists limitations, data dates and licences

## Working rules
- Commit at each milestone. Do not push, deploy or spend money without asking.
- Report failures and guesses honestly; do not hide them with mocks.
- Keep updates short: done, evidence, problems, next.

Start with milestone 0.
