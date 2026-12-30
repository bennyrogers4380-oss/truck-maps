# SEQ bridge coverage report

Generated 2026-12-30T12:24:08+00:00 from `restrictions-local.gpkg` by `pipeline/truckmaps_pipeline` (numbers only; no third-party data in this file).
Area: OSM ways with at least one node inside bbox lon/lat 151.8, -28.4, 153.6, -26.0 (SEQ incl. Toowoomba edge, Gympie, Gold Coast to the NSW border, ~20 km into NSW).
Truck-usable road = `highway` motorway..tertiary (+ links), unclassified, residential, living_street, road, busway, service (not driveway / parking aisle / drive-through / emergency access), and not `access`/`motor_vehicle`/`hgv` = no. Bridge = `bridge=*` other than `no` on such a way (one OSM way = one count; a dual-carriageway bridge is usually two ways). A limit counts only if its value is known (not `default`/`none`/`inf`/unparseable) and it applies to ordinary trucks (TMR SPV rows excluded).

## Verdict

POOR. Only 1.4% of SEQ truck-road bridges have any mass limit (gross or axle) and 1.2% have a height value. Almost every bridge will show as UNKNOWN for mass, so routes will mostly come back UNKNOWN_ITEMS, not NO_KNOWN_RESTRICTION. That is the honest result: open data does not hold posted bridge load limits for most SEQ bridges. Better coverage needs council/TMR load-limit data or driver reports (reviewed), not inference.

## Bridges (driving OVER)

| | All truck-usable roads | Main roads (motorway..tertiary) |
|---|---|---|
| Bridge ways | 4619 | 3180 |
| with a height limit | 54 (1.2%) | 36 (1.1%) |
| with a gross mass limit | 65 (1.4%) | 51 (1.6%) |
| with a single-axle limit | 0 (0.0%) | 0 (0.0%) |
| with an axle-group limit | 0 (0.0%) | 0 (0.0%) |
| with any mass limit | 65 (1.4%) | 51 (1.6%) |
| with a width limit | 1 (0.0%) | 1 (0.0%) |
| with a length limit | 3 (0.1%) | 3 (0.1%) |
| with NO height or mass limit (UNKNOWN) | 4507 (97.6%) | 3096 (97.4%) |
|   of which tagged but value unknown (default/none/inf) | 731 (15.8%) | 601 (18.9%) |
| with a TMR special-purpose-vehicle restriction (SPV only) | 0 (0.0%) | 0 (0.0%) |

Known limits on bridge ways by source, kind and confidence (distinct ways):

| Source | Kind | Confidence | Ways |
|---|---|---|---|
| OpenStreetMap | maxheight | medium | 54 |
| OpenStreetMap | maxlength | medium | 3 |
| OpenStreetMap | maxweight | medium | 65 |
| OpenStreetMap | maxwidth | medium | 1 |

## Under-crossings (driving UNDER a structure)

From OSM layer crossings only (two ways' geometries cross without a shared node; no snapping).

| Status | Crossings (road, structure) | Roads | Roads with a known height |
|---|---|---|---|
| under | 4993 | 2054 | 674 (32.8%) |
| unknown | 2532 | 1686 | 163 (9.7%) |
| any | | 3656 | 803 (22.0%) |

Why crossings are `unknown` (the engine treats these as UNKNOWN height on the road):

- no_layer_tag:road: 1175
- equal_layers: 722
- no_layer_tag:structure: 574
- shared_node: 53
- no_layer_tag:structure,road: 8

`under` includes 4675 crossings by `implicit_layer0` (road has no `layer` tag, read as OSM's default 0; plain roads only, not ramps, tunnels, covered ways or bridges; lead decision 2026-12-30). That only puts the structure's height on the road: it can block, never clear.

## Rows by source

| Source | Redistributable | Restriction rows | value unknown | not matched to a way |
|---|---|---|---|---|
| Brisbane City Council road height restrictions | yes | 22 | 0 | 11 |
| OpenStreetMap | yes | 4937 | 1682 | 0 |
| Queensland Rail low clearance rail bridges (via Brisbane City Council) | yes | 139 | 0 | 22 |
| TMR Heavy vehicle routes and restrictions (QSpatial live REST) | yes | 0 | 0 | 0 |
| TMR Structure clearances - Queensland | yes | 633 | 31 | 493 |
| TMR bridge and culvert restrictions, special purpose vehicles cat 1 and 2 (TMA/IAP) | yes | 354 | 354 | 354 |

| Network source (guidance only) | Redistributable | Rows | with OSM way id |
|---|---|---|---|
| TMR Heavy vehicle routes and restrictions (QSpatial live REST) | yes | 19840 | 0 |

## Disagreements

- Ways where two sources give different known values for the same kind (> 0.05 m / 0.5 t): 38. Both rows are kept; the engine applies the stricter and names both.
- Ways where OSM tag variants disagree (e.g. `maxheight` vs `maxheight:physical`): 29.

## OSM limit tags (distinct ways, rows with value unknown)

- `maxheight`: 1651 ways (347 unknown)
- `maxweight:signed`: 811 ways (811 unknown)
- `maxweight`: 647 ways (12 unknown)
- `maxweight:conditional`: 374 ways (363 unknown)
- `maxheight:signed`: 132 ways (129 unknown)
- `maxheight:physical`: 116 ways (18 unknown)
- `maxweightrating:hgv`: 51 ways (0 unknown)
- `maxweightrating`: 21 ways (0 unknown)
- `maxlength`: 14 ways (0 unknown)
- `maxwidth`: 8 ways (0 unknown)
- `maxweight:lanes`: 4 ways (0 unknown)
- `maxheight:lanes`: 3 ways (0 unknown)
