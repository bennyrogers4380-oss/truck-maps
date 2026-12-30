# Truck Maps: data sources and licences

Researched 2026-12-30 by the Data and Research team (worker 160) from the official pages listed under each source.
"Checked" means the page or API was fetched on 2026-12-30. Anything not confirmed is marked **UNCERTAIN**, with
what was checked. This is a working record, not legal advice. Where a licence question matters for going public,
Ben decides.

Binding rules from SPEC.md that affect data: missing data is UNKNOWN, never safe; never infer a bridge capacity;
every restriction stores source, licence, retrieval date and confidence; NHVR data is local only.

---

## 1. OpenStreetMap (OSM): Queensland extract

**What it holds for trucks:** road network and geometry, `bridge=*` + `layer=*` (needed to tell OVER a bridge from
UNDER one), `maxheight`, `maxweight`, `maxaxleload`, `maxlength`, `maxwidth`, `hgv=*` access (and `:conditional`
variants), `oneway`, turn restrictions. Coverage of limit tags in SEQ is patchy: a way with no `maxweight` /
`maxheight` is UNKNOWN, not unrestricted.

- **Download (no login):**
  - Queensland only (Geofabrik already provides a QLD extract, no need to clip from Australia):
    `https://download.geofabrik.de/australia-oceania/australia/queensland-latest.osm.pbf`
    (redirects to `.../australia/queensland/queensland-YYMMDD.osm.pbf`). 192 MB (201,278,029 bytes); last modified
    29 Dec 2026 23:55 UTC when checked. Updated daily.
  - Australia: `https://download.geofabrik.de/australia-oceania/australia-latest.osm.pbf`, 940 MB, daily.
  - SEQ clip: `osmium extract -b 151.9,-28.4,153.6,-26.0 queensland-latest.osm.pbf -o seq.osm.pbf` (bbox is
    approximate; refine with a polygon if needed). Daily diffs (`.osc.gz`) are offered for updates.
  - Geofabrik also offers an experimental Shortbread-schema vector tile package for the same region (possible
    self-hosted MapLibre basemap; avoids public OSM tile servers).
- **Licence:** Open Data Commons Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/
  (stated on the Geofabrik page: "created by OpenStreetMap Contributors", "processed by Geofabrik GmbH").
- **Attribution required:** "© OpenStreetMap contributors" linked to https://www.openstreetmap.org/copyright,
  visible on the map (OSMF attribution guidelines: https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).
- **ODbL obligations when we serve tiles/routes publicly:**
  - Map tiles and route results are "Produced Works": attribution required, and no share-alike on the image/route
    itself.
  - If we publicly use a **Derivative Database** (OSM changed or merged with other data), we must offer that
    database (or the method to rebuild it) under ODbL. Under the OSMF Collective Database guideline
    (https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline),
    a separate non-OSM layer that does not reference OSM elements is a Collective Database and share-alike does
    not reach it. **Joining a restriction to an OSM way ID counts as a "reference"** and can make it derivative.
    Consequence for the design: anything we link to OSM way IDs in a publicly used database should be data we are
    allowed to release under ODbL. CC BY data is fine for this (see compatibility notes); NHVR data is not (see 2).
- **Commit to git:** no `.pbf` in git (size; already gitignored). Scripts that fetch it, yes. Small labelled test
  extracts are allowed by the licence (with attribution file).

## 2. NHVR National Network Map (NNM), https://maps.nhvr.gov.au

**What it holds:** the authoritative gazetted heavy vehicle networks for QLD (and ACT, NSW, SA, VIC). For QLD,
TMR moved these to the NNM on 5 April 2024: B-double up to 23 m, B-double 25/26 m, road train type 1, road train
type 2, Higher Mass Limits (HML), 1 tonne tri-axle mass transfer allowance; plus other networks (PBS levels,
special purpose vehicles, etc.). Per the TMR/NHVR material found, the QLD PBS Level 2B network is **not** on the NNM
(TMR assesses 2B per combination; see source 3, which still publishes a P2B layer). The exact list of QLD network
names and IDs is **UNCERTAIN**: it is only visible inside the map app (checked: NNM app code, NHVR fact sheet
search, data.infrastructure.gov.au listing).

- **Format:** one GeoPackage per network. The app's "Download network" link is
  `https://maps.nhvr.gov.au/way2go-open-data/hvn/nhvr_hvn_<networkId>.gpkg` (found in the NNM app code; network IDs
  come from the app). The app shows, next to the link: "Disclaimer: downloaded copies of this network are not
  legally authorised and can not be used to define authorised routes. The only legal source for this network is
  the NHVR National Network Map." Size: unknown (not downloaded).
- **How to download (official NHVR support article "How to download NHVR network data"):** View by → Networks;
  pick the state that administers the network (Queensland); select a network; click its question-mark icon; click
  **Download Network**; the `.gpkg` lands in the browser's Downloads folder.
- **Manual step: YES.** On first visit the NNM shows a modal with a checkbox: "By checking this box, you agree that
  you are provided access to the National Network Map on condition that you will comply with the Terms of Use ...
  This is a binding arrangement between you and the National Heavy Vehicle Regulator (NHVR)". No account or login
  is needed for the map itself (NHVR Go login is for permits only). Because it is a binding terms acceptance,
  **we did not download anything**; Ben must do it (steps at the end).
- **Update cadence:** data.infrastructure.gov.au listing says "Daily"; listing licence field: "No Licence Provided"
  (https://catalogue.data.infrastructure.gov.au/dataset/national-heavy-vehicle-network-map).
- **Licence / reuse terms (found, quoted from the NNM "Terms of Use", last updated 15 December 2023, shown at
  `https://maps.nhvr.gov.au/?view=Terms+and+conditions`):**
  - "You are provided with a personal, revocable, limited, non-exclusive, royalty-free, non-transferable license
    to access and use, for heavy vehicle route purposes, the NHVR's National Network Map".
  - "You agree not to: ... modify, adapt, create any derivative work(s) of any kind, or translate any portion of the
    NHVR's National Network Map or any data that underpins or relates to it; ... broadcast, transmit, or publish any
    portion of the NHVR's National Network Map or any data that underpins or relates to it, save as for as
    authorised by these terms of use; sell, licence, or the like ...".
  - "Some content in the NHVR's National Network Map is derived from data licenced to the NHVR from the Open Street
    Map (OSM) Foundation under the Open Data Commons Open Database License (ODbL) v1.0". (NHVR's 3 Apr 2024 news
    item also says the jurisdictional maps were recreated in OpenStreetMap.)
  - Governing law: Queensland.
  - NHVR website copyright page (https://www.nhvr.gov.au/copyright): no reproduction, modification or reuse "for
    any commercial purposes whatsoever without the written permission of the NHVR".
  - No Creative Commons or other open licence was found anywhere (checked: NNM terms, nhvr.gov.au copyright and
    disclaimer pages, data.infrastructure.gov.au listing, web search).
- **ODbL-compatible? NO (as published).** The terms forbid derivative works and publishing; that conflicts with
  ODbL share-alike and with serving it publicly. Even our own local use to build a routing layer is arguably a
  "derivative work" under the terms; the terms only allow use "for heavy vehicle route purposes". **UNCERTAIN**
  whether NHVR's ODbL-derived content must itself be ODbL (that is NHVR's obligation, not a right we can assume).
  Only written permission from NHVR fixes this.
- **What we may commit:** nothing from NHVR. Keep files in `truck-maps\data\local\nhvr\` (gitignored:
  `data/local/`, `**/nhvr*/`, `**/*nhvr*.gpkg`). Do not build it into anything hosted on GitHub Pages until Ben
  confirms permission. Code that reads a user-supplied NHVR file is fine to commit.
- **Licence conflict (found 2026-12-30, UNRESOLVED):** the downloaded files (QLD wkids 13240101-106; NSW, VIC, SA,
  ACT, 262 files, listed in `data\local\nhvr\DOWNLOADS.md`) carry server metadata saying ODbL, and Mapbox
  (mapbox.com/about/maps) credits "NHVR way2go open data ... Available under ODbL 1.0". The NNM Terms of Use
  (copy: `data\local\nhvr\TERMS-2026-12-30.txt`) forbid derivative works and publishing. The files' internal
  GeoPackage tables hold no licence record (`gpkg_metadata` absent). We can't tell which governs: a metadata
  tag may only reflect the OSM-derived base, and an ODbL claim on the file doesn't override terms Ben accepted.
  **Treatment until NHVR clarifies in writing: Terms of Use govern; local only; never in the public build;
  networks are guidance only** (the map says downloaded copies can't define authorised routes).
- **Coverage:** WA, TAS and NT aren't on the NNM (own maps, e.g. Main Roads WA RAV: separate licence checks
  needed). NSW GHMS (4946) has no download.

## 3. Queensland Spatial Catalogue (QSpatial) / data.qld.gov.au: TMR heavy vehicle routes and restrictions

Publisher: Department of Transport and Main Roads (TMR), opendata@tmr.qld.gov.au.

| Dataset | Holds | Data last updated | Licence |
|---|---|---|---|
| Heavy Vehicle Routes - Queensland, https://www.data.qld.gov.au/dataset/heavy-vehicle-routes-queensland | approved multi-combination and HML routes; oversize on the Critical Road Network | 16/17 Apr 2024 (portal says "near-realtime" but B-double, RT1, RT2, HML, 1 t TMA routes are **static since 5 Apr 2024**) | CC BY 3.0 AU |
| Heavy Vehicle Routes Restrictions - Queensland, https://www.data.qld.gov.au/dataset/heavy-vehicle-routes-restrictions-queensland | restriction points on those routes | 16/17 Apr 2024 (same static note) | CC BY 3.0 AU |
| Heavy Vehicle Operational Areas - Queensland (data.gov.au dde1c5ef-66e7-46b9-b103-0c16d30726a3) | areas approved/restricted for HV types | not checked in detail (**UNCERTAIN**) | not checked (**UNCERTAIN**) |

- **Licence:** Creative Commons Attribution 3.0 Australia, https://creativecommons.org/licenses/by/3.0/au/
  (data.qld.gov.au API `license_title` and QSpatial ISO metadata both say so). Metadata use limitation:
  "© The State of Queensland 2025". No specific attribution text given; use:
  "Contains data © State of Queensland (Department of Transport and Main Roads), CC BY 3.0 AU".
- **Formats:** SHP, TAB, FGDB, KMZ, GPKG; ~10 MiB each.
- **Download:**
  - Files via QSpatial: https://qldspatial.information.qld.gov.au/catalogue/custom/search.page?q=%22Heavy%20Vehicle%20Routes%20-%20Queensland%22
    → Add to my list → My list → Extract/download → choose format → **enter an email address and tick the terms and
    conditions box** → a download link is emailed. That is a manual step for Ben (we didn't do it).
    Metadata (no login): `https://qldspatial.information.qld.gov.au/catalogueadmin/rest/document?id={2757F8EA-5B2F-4F03-902F-F9D7D038BF1B}`
    (routes) and `...?id={C7CA73D1-D7CD-4B36-BE2B-0A9AEFC770DF}` (restrictions).
  - **Live ArcGIS REST (no login, no key; GeoJSON and PBF supported, max 2000 records per request):**
    `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/HeavyVehicleRoutesAndRestrictions/MapServer`
    Layers now published (checked counts): 26 P2B restriction (38 points), 28 P2B route (2,413 lines),
    44 Critical road restriction (0), 46 Critical roads (24,452), 48 Major roads restriction (0), 50 Major roads
    (8,546), 52 Critical area (1). The service no longer carries the B-double / road train / HML layers (they moved
    to NHVR). Query example:
    `.../MapServer/28/query?where=1%3D1&outFields=*&f=geojson&resultOffset=0&resultRecordCount=2000`.
    Copyright text on the service: "© State of Queensland (Department of Natural Resources and Mines, Manufacturing
    and Regional and Rural Development) 2026". The REST service page itself states no licence; we assume the same
    CC BY 3.0 AU as the matching open data product (**UNCERTAIN** for the REST service as such).
- **Overlap with NHVR:** B-double 23 m and 25/26 m, RT1, RT2, HML, 1 t TMA: **prefer NHVR**; the TMR copies are
  frozen at April 2024 and must be labelled stale (confidence: low) if used at all. PBS 2B and Critical/Major
  oversize roads: TMR is the source (not on NNM).
- **ODbL-compatible? Yes, for our use** (combining in our database and serving tiles/routes with attribution).
  CC BY 3.0 AU lets us adapt and relicense the combined database provided we attribute and add no extra
  restrictions on the CC BY content. It is **not** cleared for importing into OSM itself (OSMF requires an explicit
  waiver for CC BY sources); we are not doing that.
- **Commit to git:** allowed by the licence (with attribution). Prefer committing the fetch script and keeping the
  data in `data\local\` for size; small extracts in tests are fine if labelled.

## 4. TMR bridge and culvert restrictions (special purpose vehicles ONLY)

**Never apply these to ordinary trucks.** They cover Category 1 and Category 2 (TMA/IAP) special purpose vehicles
(e.g. mobile cranes, prescribed SPVs) under TMR's excess mass and dimension conditions.

| Dataset (publications.qld.gov.au) | Files | Updated | Licence |
|---|---|---|---|
| Bridge and culvert restrictions, category 1 (TMA/IAP), https://www.publications.qld.gov.au/dataset/bridge-and-culvert-restrictions-class-1 | KMZ (42 KB) `.../8286aec2-1923-4cb2-98e6-0b42a0c9ddf2/resource/84fa6633-56d5-4443-b3d6-7f542af5d42a/download/structurerestrictions_tmaiapspv1_20260424.kmz`; PDF list (986 KB) | file dated 24 Apr 2026, page updated 4 Aug 2026 | CC BY 4.0 |
| Bridge and culvert restrictions, category 2 (TMA/IAP), https://www.publications.qld.gov.au/dataset/bridge-and-culvert-restrictions-class-2 | KMZ (47 KB) `.../c07a63a8-01b3-4bb0-b484-846270d145ca/resource/b39f67fc-95d5-449c-91a1-3f9473aede52/download/structurerestrictions_tmaiapspv2_20260424.kmz`; PDF list (1.06 MB) | 24 Apr 2026 / 4 Aug 2026 | CC BY 4.0 |
| 2-axle prescribed SPVs and 2-axle articulated steering cranes (publications.qld.gov.au) | not checked in detail | 4 Oct 2024 | CC BY 3.0 |
| 3-axle articulated steering cranes (publications.qld.gov.au) | not checked in detail | 13 Sep 2022 | CC BY 4.0 |

- **Format checked:** the category 1 KMZ (no login, CC BY) holds 425 placemarks with Structure ID, Structure Type
  (Bridge/Culvert), Structure Name, Road ID, Road Name, Restriction (e.g. "Single Trip"), Special Conditions, TMR
  District, Restriction Start. These are travel conditions for SPVs, **not load ratings**; they give no capacity
  for ordinary trucks and must not be read as one.
- **Licence:** CC BY 4.0 International, https://creativecommons.org/licenses/by/4.0/. Attribution:
  "© State of Queensland (Department of Transport and Main Roads), CC BY 4.0".
- **ODbL-compatible? Yes** (CC BY 4.0, attribute). **Commit:** allowed; keep it in a separate SPV-only layer.
- Prototype scope: SPVs aren't in the first-user profile (rigids and semis), so this is a later layer.

## 5. Road closures / roadworks: QLDTraffic GeoJSON API

- **Pages:** https://qldtraffic.qld.gov.au/more/Developers-and-Data/ ; API specification v1.10 (19 Feb 2025):
  https://qldtraffic.qld.gov.au/media/moreDevelopers-and-Data/qldtraffic-website-api-specification-v1-10.pdf ;
  data.qld.gov.au listing: https://www.data.qld.gov.au/dataset/131940-traffic-and-travel-information-geojson-api
- **What it holds:** current road events as GeoJSON FeatureCollection: event_type Hazard, Crash, Congestion,
  Roadworks, Special event, Flooding (subtypes incl. planned/emergency roadworks, flash/long-term flooding), with
  status, impact (impact_subtype includes "Subject to a 5/10/15/25/42.5/46 tonne GVM limit", "Limited to 80% of
  legislative axle group limit", "Restricted to high clearance vehicles only", lane closures), duration, road
  summary, last_updated. Also web cams and flood cams. No dedicated height-limit field.
- **Endpoints (HTTPS):** `https://api.qldtraffic.qld.gov.au/v2/events?apikey=KEY` (all current events),
  `https://api.qldtraffic.qld.gov.au/v2/events/past-one-hour?apikey=KEY` (changes in the last hour),
  `https://api.qldtraffic.qld.gov.au/v1/webcams`, `.../v1/floodcams`. ("High risk crash zones" was removed.)
- **Key:** spec section 2.1.1 gives a **public key** usable without registering:
  `3e83add325cbb69ac4d8e5bf433d770b`, "globally limited to 100 requests/minute" across all users. When tested on
  2026-12-30 it returned HTTP 429 ("exceeded the request quota"), so it is unreliable. A personal key is free: email
  qldtraffic@tmr.qld.gov.au with organisation name, contact person, email address and application name. That is a
  step for Ben (we did not email). The key goes in the URL query string; it must live server-side / in `.env`, not
  in the public repo.
- **Update rate:** "Typically this information is updated at least daily"; events carry last_updated. Poll every
  few minutes on the server, not from each phone.
- **Licence:** spec section 2.1: "Use of the data must be in accordance with the Creative Commons Attribution 4.0
  Australia (CC BY 4.0 AU) license" (the PDF links http://creativecommons.org/licenses/by/4.0/au/; data.qld.gov.au
  says CC BY 4.0). Data is "as is" (disclaimer: https://qldtraffic.qld.gov.au/more/Disclaimer/index.html).
  data.gov.au's mirror says "Licence Not Specified"; treat the TMR spec as authoritative. Attribution:
  "Contains QLDTraffic data © State of Queensland (Department of Transport and Main Roads), CC BY 4.0".
  TMR "reserves the right to limit or restrict access".
- **ODbL-compatible? Yes** (CC BY 4.0). **Commit:** code yes; live snapshots not needed in git (they go stale);
  a labelled fixture snapshot is fine.
- Safety note: an absent event never means a road is open. If the feed fails to load, routes must show as
  unverified (Safety rule 4).

## 6. Other useful free sources

| Source | Holds | Access | Licence | Notes |
|---|---|---|---|---|
| **TMR Structure clearances - Queensland** (data.qld.gov.au `structure-clearances-queensland`), live: `https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/StateRoadInformation/MapServer` layers 21 (<4.6 m, 45), 22 (4.6 to 5.4 m, 266), 23 (≥5.4 m, 329), 24 (no clearance data, 39) | vertical_clearance_m, on_roads/over_roads, structure manager, record source, clearance date, publication date (state-controlled roads) | REST GeoJSON, no login | CC BY 3.0 AU (dataset); data last updated 4 Jan 2026 | **High value for height checks.** Layer 24 = UNKNOWN clearance, never safe. |
| **TMR State controlled roads bridges** (`state-controlled-roads-bridges-queensland`; REST layer 3 above, 4,330 points) | structure ID, type, design class, construction type/material | REST / data.qld | CC BY 3.0 AU; updated 13 Feb 2024 | **No posted load limits.** Design class is not a capacity; never infer one (Safety rule 1). Useful to flag "bridge, limit UNKNOWN". |
| **Brisbane City Council: Road height restrictions** https://data.brisbane.qld.gov.au/explore/dataset/road-restrictions | 20 low-clearance structures ≤4.6 m on BCC roads, signed clearance | Opendatasoft API, no login: `https://data.brisbane.qld.gov.au/api/explore/v2.1/catalog/datasets/road-restrictions/exports/geojson` | CC BY 4.0; attribution "© Brisbane City Council 2021"; updated annually | `signed_clearance_max = -9999` means no value: treat as missing. |
| **Queensland Rail low clearance rail bridges (via BCC)** https://data.brisbane.qld.gov.au/explore/dataset/road-restrictions-qr | 106 SEQ rail bridges, road_clearance_m, street, suburb | same API, dataset `road-restrictions-qr` | CC BY 4.0; "© Brisbane City Council 2026 © Queensland Rail 2026"; monthly | Point-in-time; QR is authoritative (https://www.queenslandrail.com.au/forcustomers/safetysecurity/railbridges). |
| QLD Roads and tracks / Bridges and tunnels (`Transportation/RoadsAndTracks/MapServer`) | topographic road/bridge features | REST | not checked (**UNCERTAIN**) | Probably not needed; OSM covers geometry. |
| Queensland Globe | viewer for the same TMR layers | web viewer | n/a | View only; TMR calls its network layers indicative. |
| Other councils (Gold Coast, Logan, Moreton Bay, Ipswich, Sunshine Coast, Redland) local load limits / height restrictions | not checked | | **UNCERTAIN** | Next research task. |
| Geoscience Australia / ABS road data | not checked in detail | | **UNCERTAIN** | Low value: no truck limits; OSM is better for geometry. |

---

## Summary table

| Source | Licence | ODbL-compatible (combine + serve publicly)? | Commit to public git? | Manual step for Ben? |
|---|---|---|---|---|
| OSM (Geofabrik QLD extract) | ODbL 1.0 | n/a (is ODbL); share-alike on derivative DBs we publicly use | Scripts yes; `.pbf` no (size) | No |
| NHVR National Network Map GeoPackages | NNM Terms of Use (personal, no derivative works, no publishing); no open licence | **No** without NHVR written permission | **No, never** (local only, gitignored) | **Yes**: accept the terms, download the files |
| TMR Heavy Vehicle Routes / Restrictions (QSpatial, data.qld) | CC BY 3.0 AU | Yes, with attribution | Yes (prefer script + local data) | Files: yes (QSpatial email + terms tick). REST layers: no |
| TMR bridge and culvert restrictions (SPV only) | CC BY 4.0 | Yes | Yes | No (direct KMZ links) |
| QLDTraffic GeoJSON API | CC BY 4.0 (AU per spec) | Yes | Code yes; key never | Yes, recommended: email for a free key (public key is shared and was over quota) |
| TMR Structure clearances | CC BY 3.0 AU | Yes | Yes | No |
| TMR State controlled bridges | CC BY 3.0 AU | Yes | Yes | No |
| BCC + Queensland Rail height restrictions | CC BY 4.0 | Yes | Yes | No |

## Steps for Ben

1. **NHVR network files (local use only).** Open https://maps.nhvr.gov.au in your browser. Read the Terms of Use
   (link in the pop-up) and, if you're happy, tick the box. This is a binding agreement with the NHVR, which is why
   it's your call. Then: View by → **Networks** → **Queensland** → for each network below, click it → click the
   **?** icon → **Download Network**. Networks to get: General access (if listed), B-double 23 m, B-double 25/26 m,
   Higher Mass Limits (HML), Road train type 1, Road train type 2, 1 tonne tri-axle mass transfer, and any PBS
   Level 1 / 2A networks listed. Move the `.gpkg` files to
   `C:\Users\benny\Software Products\truck-maps\data\local\nhvr\` (create the folder). Don't rename them.
2. **NHVR permission (before anything public).** The terms forbid derivative works and publishing. To use NHVR
   networks in the hosted app, we need written permission from the NHVR (contact via https://www.nhvr.gov.au,
   "Contact us"). Until then the hosted build can't include NHVR routes. Decision for you: ask them, or keep NHVR as
   local-only. (We haven't contacted anyone.)
3. **QLDTraffic API key (free, recommended).** Email qldtraffic@tmr.qld.gov.au with: organisation name (e.g. your
   name, personal project), contact person, email address, application name "Truck Maps (prototype)". Put the key
   you get in `truck-maps\.env` as `QLDTRAFFIC_API_KEY=...` (gitignored). This is an outward-facing email, so it's
   your call; without it we use the shared public key, which was over quota when tested.
4. **Optional: TMR static route files.** Only needed if we want the April-2024 TMR copies: QSpatial link in
   section 3 → Add to my list → My list → Extract/download → GPKG → your email → tick terms. Low priority (NHVR
   is preferred and the live REST layers need no step).
