# Restriction store schema (DRAFT v0, 2026-12-30, Data and Research Manager)

Status: draft for agreement before parallel work (M0). Matches `packages/check/src/types.ts` (check engine,
`Restriction` / `Provenance`) and `routing/EDGES.md` (`truck-maps.candidates.v1`). To be re-checked against Ben's
full brief (Routing logic item 4 onwards) once it is in SPEC.md.

## File and builds
- One **GeoPackage** (SQLite, OGC standard; SpatiaLite functions optional), EPSG:4326, built by the Python
  pipeline (`pipeline/`) into `data/local/store/`.
- Two builds from the same rows:
  - `restrictions-local.gpkg`: every source, including NHVR (local use only, never committed or hosted).
  - `restrictions-public.gpkg` (+ a JSON export keyed by `osm_way_id` for the browser build): only rows whose
    source has `redistributable = 1`. NHVR rows are excluded (its Terms of Use forbid derivative works and
    publishing; DATA_SOURCES.md source 2). The build fails if any excluded source's row is present.
- `fixture = 1` rows exist only in test builds; a production build fails if it finds one (SPEC safety 6).
- ODbL note: public rows joined to OSM way IDs make the public store an ODbL derivative database, so only
  ODbL-compatible sources go in it (OSM, CC BY 3.0 AU / 4.0 with attribution per DATA_SOURCES.md).

## Table `sources` (one row per source *download*)
| Column | Type | Notes |
|---|---|---|
| `source_id` | TEXT PK | e.g. `osm-geofabrik-qld-2026-12-30` |
| `name` | TEXT | e.g. `OpenStreetMap`, `TMR structure clearances` |
| `publisher` | TEXT | |
| `url` | TEXT | exact download URL / endpoint |
| `licence` | TEXT | SPDX-style id, e.g. `ODbL-1.0`, `CC-BY-4.0`, `CC-BY-3.0-AU`, `NHVR-NNM-terms-2023-12-15` |
| `licence_url` | TEXT | |
| `attribution` | TEXT | exact text to show |
| `redistributable` | INTEGER 0/1 | 0 = local only (NHVR, anything uncertain). Default 0. |
| `retrieved_at` | TEXT | ISO date-time of download |
| `data_timestamp` | TEXT NULL | the publisher's own date (OSM replication timestamp, layer "last updated") |
| `file_sha256` | TEXT NULL | of the downloaded file |
| `notes` | TEXT NULL | e.g. "layer frozen since 2024-04-05" |

## Table `restrictions` (one row per limit value; maps 1:1 to the engine's `Restriction`)
| Column | Type | Engine field | Notes |
|---|---|---|---|
| `id` | TEXT PK | `id` | stable: `<source_id>:<kind>:<osm_way_id or feature id>:<variant>:<direction>` |
| `osm_way_id` | INTEGER NULL | `osmWayId` | the way the limit is ON (driving on it). NULL if not matched to OSM yet |
| `osm_way_version` | INTEGER NULL | `osmWayVersion` | |
| `kind` | TEXT | `kind` | `maxheight` `maxweight` `maxaxleload` `maxwidth` `maxlength` `closure` `network` |
| `value` | REAL NULL | `value` | metres / tonnes. **NULL = UNKNOWN** (also for `default`, `none`, `inf`, unparseable). Never "no limit". |
| `raw_value` | TEXT NULL | `rawValue` | exact source text, e.g. `13'6"`, `4.2 m`, `default` |
| `raw_tag` | TEXT NULL | (extra) | exact tag key, e.g. `maxheight:physical`, `maxweight:hgv:forward` |
| `variant` | TEXT NULL | `variant` | `physical`, `signed`, `hgv`, `conditional`, ... NULL for the plain tag. Every variant is its own row; the engine applies the lowest. |
| `direction` | TEXT | `direction` | `both` / `forward` / `backward`, relative to the OSM way's node order (same convention as `EDGES.md` `direction`) |
| `applies_to` | TEXT | `appliesTo` | `all` or `special_purpose_vehicles` (TMR bridge/culvert rows: never applied to ordinary trucks) |
| `condition` | TEXT NULL | (extra) | raw `:conditional` text / time windows; engine treats unparsed conditions as applying |
| `valid_from`, `valid_to` | TEXT NULL | (extra) | closures / roadworks (QLDTraffic) |
| `source_id` | TEXT FK | | -> `sources` |
| `licence` | TEXT | `provenance.licence` | denormalised from `sources` so every row carries it (SPEC safety 5) |
| `retrieved_at` | TEXT | `provenance.retrievedAt` | denormalised |
| `confidence` | TEXT | `provenance.confidence` | `high` / `medium` / `low`, rules below |
| `match_method` | TEXT NULL | (extra) | how a non-OSM feature was joined to `osm_way_id`: `osm_native`, `nearest_way_<n>m`, `manual`; NULL = unmatched |
| `fixture` | INTEGER 0/1 | `fixture` | |
| `geom` | GEOMETRY | | LINESTRING (way) or POINT (structure) |

Rules: all height and mass variants and directional tags are imported (QA, 2026-12-30: `maxheight:physical` 111
ways, `:signed` 39 in SEQ); a way's own `maxheight` limits traffic on it, bridges included.

## Table `passes_under` (driving UNDER a structure: height; SPEC routing item 4)
| Column | Type | Notes |
|---|---|---|
| `road_way_id` | INTEGER | the way driven on (`EDGES.md` `way_id`) |
| `structure_way_id` | INTEGER NULL | OSM bridge/rail way above it |
| `structure_ref` | TEXT NULL | non-OSM structure id (e.g. TMR structure, QR bridge) |
| `method` | TEXT | `osm_layer_intersection` (geometries cross, structure has `bridge=*` and higher `layer`; no layer tag = no inference, row kept with `confidence=low`), `source_point` (TMR/QR clearance point matched to road), `manual` |
| `source_id`, `licence`, `retrieved_at`, `confidence` | | as above |

The height that applies is the restriction on the **road** way (`maxheight` on the way under the structure, OSM
convention) plus any clearance row whose `structure_ref` / point is matched here. A crossing with no height
anywhere is reported to the engine as UNKNOWN, never as clear. The engine's `Edge.passesUnder` is filled from this
table by `way_id`.

## Table `networks` (heavy vehicle network membership)
`osm_way_id`, `network_id`, `network_name`, `vehicle_class`, `source_id`, `licence`, `retrieved_at`,
`confidence`, `match_method`, `geom`. NHVR rows local only. A way not in any network row = UNKNOWN network
status, not "approved".

## Confidence rules (proposed)
- `high`: official publisher value for that structure/road (TMR clearances, QR/BCC low clearances, NHVR), matched
  `osm_native` or within 5 m and same name.
- `medium`: OSM tag on the way (human-mapped, unverified); official value matched by nearest way 5-20 m.
- `low`: inferred joins (layer-based under-crossing, > 20 m match, stale/frozen layer), unparsed conditions.
- Confidence never turns a missing value into a known one.

## Coverage report (M1 deliverable)
Pipeline writes `data/local/store/COVERAGE.md`: SEQ bridges (OSM `bridge=*` ways on roads trucks can use) with
height / gross / axle limit, and with none; under-crossings with and without a height; split by source and
confidence; plain verdict if coverage is too poor.

## Open questions
1. Full brief item 4+ may change the over/under model.
2. Engine wants `axleGroupMassesT`; OSM has only `maxaxleload`. Axle-group limits from TMR/NHVR? (unknown yet)
3. `maxwidth` / `maxlength` included for completeness; are they in scope for M1?
