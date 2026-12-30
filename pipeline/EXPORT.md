# Public store export: `truck-maps.store.v1` (JSON)

Written by the pipeline (`python -m truckmaps_pipeline build ...`) to `data/local/store/public/restrictions-seq.v1.json`
and `.json.gz`, and copied with `--publish-to apps/web/public/data/` (the JSON is gitignored there;
`ATTRIBUTION.md` next to it is committed). The `.json.gz` is also the ODbL derived-database download.
Same rows as `restrictions-public.gpkg` (SCHEMA.md v1), OSM (ODbL) and CC BY sources only. The build fails if a
row from a non-redistributable source (NHVR or any uncertain licence) or a fixture row is present.

## Top level
```jsonc
{
  "format": "truck-maps.store.v1",
  "generatedAt": "2026-12-30T12:00:00Z",
  "bbox": [151.8, -28.4, 153.6, -26.0],          // lon/lat; ways with at least one node inside
  "sources": { "<sourceId>": { "name", "publisher", "licence", "licenceUrl", "attribution",
                                "retrievedAt", "dataTimestamp", "url" } },
  "loadedNetworks": [],                            // network ids loaded; always [] in the public build (no NHVR)
  "ways": { "<osmWayId>": { "r": [Row, ...], "under": [Under, ...] } },
  "unmatched": [Unmatched, ...]
}
```

## `ways[id].r`: limits ON that way (driving on it, bridges included)
One object per limit value; field names follow the engine's `Restriction`. Every variant and direction is its own
row; the engine applies the lowest that applies.

| Field | Always present | Meaning |
|---|---|---|
| `id` | yes | stable row id (`<sourceId>:<kind>:w<way>:<variant or ->:<direction>[:<part>][:n<node>]`) |
| `kind` | yes | `maxheight`, `maxweight` (gross), `maxaxleload` (single axle), `max_axle_group`, `maxwidth`, `maxlength`, `hgv_access` (below) |
| `value` | yes | metres / tonnes, or `null` = UNKNOWN (`default`, `none`, `inf`, unparseable). Never "no limit". |
| `rawValue` | yes | exact source text, e.g. `13'6"`, `default` |
| `rawTag` | OSM rows | exact key, e.g. `maxheight:physical`, `maxweight:hgv:forward`; `node/<id>:maxheight` for a tag on a node of the way |
| `rawUnit` | if written | unit as written (`m`, `ft-in`, `t`, `st`, `lbs`, `kg`); absent = no unit written (OSM default m / t used) |
| `axleGroup` | `max_axle_group` | `single`, `tandem`, `tri`, `quad` |
| `direction` | yes | `both` / `forward` / `backward`, relative to the way's node order (same as EDGES.md) |
| `appliesTo` | yes | `all` or `special_purpose_vehicles` (never applied to ordinary trucks) |
| `variant` | if any | `physical`, `signed`, `hgv`, `conditional`, `hgv:conditional`, `weightrating`, ... |
| `condition` | conditional rows | raw condition text; unparsed conditions are treated as applying |
| `source` | yes | key into `sources` (provenance: licence, retrievedAt from there) |
| `confidence` | yes | `high` / `medium` / `low` |
| `matchMethod` | yes | `osm_native`, `node_on_way` (an `hgv` tag on a node of the way), `crossing`, `structure_id`, `manual` (SCHEMA.md; never nearest-point snapping) |
| `osmWayVersion` | OSM rows | way version the value was read from |

`hgv_access` rows are OSM `hgv=*` truck access on the way: `value` is always `null` and `rawValue` is the exact tag
text, which the engine reads (`no` = no trucks, `yes` / `designated` = allowed, anything else such as `delivery`,
`destination`, `permissive` or per-lane `yes|no|no` = UNKNOWN). `hgv:forward` / `hgv:backward` give `direction`.
`hgv:conditional` is its own row per `VALUE @ (CONDITION)` part with `variant: "conditional"`, `condition` set,
confidence `low` and `rawValue` = the full tag text (so it never reads as a plain `no` or `yes`: UNKNOWN).
`hgv:lanes` has `variant: "lanes"`. Other `hgv:*` sub-keys are not imported. An `hgv` tag on a node (a gate,
bollard or other barrier) gives a row on every way that contains the node, `matchMethod: "node_on_way"`,
`rawTag: "node/<id>:hgv"`, `direction: "both"` (a route through the node is then checked). SEQ 2026-12-29: 788 rows on 735 ways.

Non-OSM clearances (TMR structure clearances, BCC, Queensland Rail) matched by `crossing` appear here on the
**road driven under** the structure, with `kind: "maxheight"`.

## `ways[id].under`: structures ABOVE that road
Key = the road driven on (`passes_under.road_way_id`). Each entry:
`{ "structure": <OSM way id> | "<structure ref>" | null, "status": "under" | "unknown", "source", "confidence",
"method", "otherWay"? }`.
- `under`: the road passes under `structure`. `method` is `osm_layer_crossing` (both layers tagged, confidence
  high) or `implicit_layer0` (an untagged plain way read as OSM's default layer 0, confidence medium; lead
  decision 2026-12-30). Structures are any way: road, rail, footway, cycleway, `man_made=bridge`, any status.
- `unknown`: the road crosses `otherWay` but which is on top could not be settled (shared node, equal layers, an
  untagged bridge / ramp / tunnel / covered way). `structure` is `null`. `method: "barrier_only"` = the crossed way is a `barrier=*` or
  `landuse=*` way (e.g. a layer=1 parapet wall, fence or railing) with no real structure (bridge, `man_made=*`,
  building, covered way, or any `under` row) crossing the same road within 30 m: the bridge may be unmapped. A
  barrier crossing next to a real structure is dropped (QA decision 2026-12-30). The engine treats it as an UNKNOWN height
  on the road.
A road with an `under` or `unknown` entry and no `maxheight` value anywhere is UNKNOWN, never clear. The
structure's own `maxheight` (on `ways[structure].r`) limits traffic ON the structure; the engine may also apply
it to the road under (stricter wins). Rules: `pipeline/truckmaps_pipeline/passes_under.py`.

## `unmatched`
Rows from non-OSM sources that could not be tied to a way by an allowed method. Shown as hazards on the map,
never attached to a way, never used to clear anything:
`{ "id", "kind", "value", "rawValue", "lon", "lat", "source", "confidence", "appliesTo", "name" }`.

## Not in the JSON
Networks (QSpatial P2B / oversize roads, NHVR) are not exported to JSON (guidance only; NHVR local only). A way
missing from `ways` has no known limit: UNKNOWN, never safe.
