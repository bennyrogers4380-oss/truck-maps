# Truck Maps: Ben's brief (pasted 2026-12-30, Ben's words verbatim)

> NOTE: the paste was CUT OFF mid-sentence in "Routing logic" item 4. Ben has been asked for the rest; when it
> arrives it is appended below the cut marker. Until then, plan and do the parts that don't depend on the rest.

Ben's ask (chat, 2026-12-30): "First app is a trucking maps app that is like google maps, but includes closures,
bridge load rating etc in it. Iterate it, make it as good as possible. Make a web app initially, host on github for testing."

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
4. Distinguish driving OVER a bridge (mass) from driving UNDER one (height). Use OSM way IDs, layers and direction, not

----- CUT OFF HERE (rest of Ben's brief pending) -----
