# Candidate route edge format (`truck-maps.candidates.v1`)

What `truck_route.py` returns (CLI `--out` file or `POST /route`). These are **candidate routes from Valhalla
truck costing only**. They are not a safety check: a missing OSM tag can look unrestricted to Valhalla. Every
route is `"verification": "UNVERIFIED"` until the check engine has checked every edge against the restriction
store (SPEC routing logic item 3, safety rule 4).

## Top level

| Field | Type | Meaning |
|---|---|---|
| `format` | string | `"truck-maps.candidates.v1"` |
| `candidate_only` | bool | always `true` |
| `verification` | string | always `"UNVERIFIED"` here; only the check engine may change a route's status |
| `notice` | string | the candidate-only warning, for logs |
| `engine` | object | `name` (`valhalla`), `version`, `costing` (`truck`), `costing_options` actually sent, `tiles` (lines of `BUILD_INFO.txt`: build time, extract name and size, OSM data timestamp, SEQ box) or `null` |
| `request` | object | echo: `from` `[lat, lon]`, `to`, `vehicle`, `alternates`, `exclude_locations` (reroute points: `[lat, lon]` or `{lat, lon, heading, bridge}`; with a heading Valhalla only snaps to edges running that way +-20 deg, and `bridge: false` adds `exclude_bridge`, so a point on a road never removes a bridge above it and a bridge point never removes the road beneath at a crossing angle) |
| `generated_at`, `elapsed_s` | string, number | when and how long |
| `routes` | array | route 0 is Valhalla's best, then up to 3 alternates |

## Route

| Field | Type | Meaning |
|---|---|---|
| `index` | int | 0 = Valhalla's best |
| `is_alternate` | bool | `index > 0` |
| `length_km`, `time_s` | number | Valhalla's summary (truck speeds) |
| `has_toll` | bool | from Valhalla |
| `shape` | string | encoded polyline, **precision 6** (`shape_format: "polyline6"`), lat/lon order. Shape indexes below refer to this string's decoded points. |
| `shape_matches_route_shape` | bool | `true` when trace_attributes returned the same shape as the route (so far always true) |
| `osm_changeset` | int | Valhalla's data changeset id (0 for our builds) |
| `edges` | array | one entry per Valhalla directed edge, in driving order, covering the whole route |

## Edge

| Field | Type | Meaning |
|---|---|---|
| `seq` | int | position along the route, from 0 |
| `way_id` | int | **OSM way id** the edge comes from. One OSM way is usually split into several edges at junctions, so the same `way_id` can appear on consecutive edges. |
| `edge_id` | int | Valhalla GraphId of the directed edge (only stable for one tile build) |
| `begin_shape_index`, `end_shape_index` | int | inclusive range of points in `shape` covered by this edge. Edges are contiguous: `end_shape_index` of one = `begin_shape_index` of the next. The first and last edge may be partial (route starts/ends mid-edge). |
| `length_km` | number | length driven on this edge |
| `bridge` | bool | OSM `bridge=*` (not `no`) on the way: the truck drives OVER a structure here |
| `tunnel` | bool | OSM `tunnel=*` on the way: the truck drives THROUGH/UNDER here |
| `layer` | int, string or null | the way's raw OSM `layer` tag: an int when it is a plain integer, the raw string otherwise, `null` when the way has **no layer tag**. `null` is not "layer 0"; do not infer. Joined by `way_id` from `data/local/valhalla/way_layers.json` (Valhalla does not keep this tag). |
| `layer_known` | bool | `false` if the layer file was missing when routing; then `layer` is `null` for every edge and means nothing |
| `oneway` | string or null | the way's raw OSM `oneway` tag (`yes`, `no`, `-1`, `alternating`, ...), `"implied"` for untagged motorways and roundabouts, `null` when not tagged. From `data/local/valhalla/way_oneway.json` (built with the tiles). The API turns it into the engine's `Edge.oneway`; driving `forward` on `-1` is UNVERIFIED. |
| `oneway_known` | bool | `false` if the oneway file was missing: the API then makes the route UNVERIFIED |
| `direction` | `"forward"`, `"backward"` or null | travel direction **relative to the OSM way's node order**: `forward` = driving from the way's first node towards its last. Use it for direction-specific tags (`maxheight:forward`, `oneway`, etc.). Checked on real routes: 1,800+ edges agreed with the OSM node order, 0 disagreed; every `oneway=yes` edge came out `forward`. |
| `traversability` | string | Valhalla's access on this edge for the travel mode: `forward`, `backward` or `both` (relative to the edge's own direction). Informational. |
| `road_class` | string | Valhalla class: `motorway`, `trunk`, `primary`, `secondary`, `tertiary`, `unclassified`, `residential`, `service_other` |
| `use` | string | Valhalla use: `road`, `ramp`, `turn_channel`, `service_road`, `driveway`, ... |
| `names` | array of string | road names/refs on the edge (may be empty) |
| `speed_kph`, `speed_limit_kph` | number or null | Valhalla's truck speed; posted limit if tagged |
| `truck_route` | bool | Valhalla's truck-route flag (OSM `hgv=designated` / truck route relations). Not the NHVR network. |
| `toll`, `unpaved`, `roundabout` | bool | from Valhalla |
| `begin_heading`, `end_heading` | int | degrees from north at the start/end of the edge |
| `drive_on_right` | bool | `false` in Queensland (from the admin polygons) |

What Valhalla does **not** give us here (the check engine must get these from the restriction store, by `way_id`):
the raw `maxheight` / `maxweight` / `maxaxleload` / `hgv` values, `maxheight:physical`/`:signed`, which roads pass
UNDER a bridge, and OSM node ids along the way.

## Example (one edge, real output)

From `fixtures/routing/woolloongabba-bowen-hills.candidates.json` (a labelled test fixture; OSM data
© OpenStreetMap contributors, ODbL):

```json
{
 "seq": 30,
 "way_id": 30106341,
 "edge_id": 2007863667912,
 "begin_shape_index": 68,
 "end_shape_index": 69,
 "length_km": 0.018,
 "bridge": true,
 "tunnel": false,
 "layer": 1,
 "layer_known": true,
 "direction": "forward",
 "traversability": "forward",
 "road_class": "primary",
 "use": "ramp",
 "names": [],
 "speed_kph": 60,
 "speed_limit_kph": 60,
 "truck_route": false,
 "toll": false,
 "unpaved": false,
 "roundabout": false,
 "begin_heading": 8,
 "end_heading": 8,
 "drive_on_right": false
}
```

## Vehicle input

`vehicle` fields and the Valhalla truck costing option each maps to. The first five are **required**; we never
let Valhalla quietly use its built-in (US-sized) default truck.

| Field | Unit | Valhalla option | Required |
|---|---|---|---|
| `height_m` | m | `height` | yes |
| `width_m` | m | `width` | yes |
| `length_m` | m | `length` | yes |
| `gross_mass_t` | t | `weight` | yes |
| `axle_load_t` | t (heaviest axle) | `axle_load` | yes |
| `axle_count` | count | `axle_count` | no |
| `hazmat` | bool | `hazmat` | no (default false) |

Errors come back as HTTP 400 (bad input) or 502 (no route, point outside the SEQ tiles) with
`{"error": "...", "verification": "UNVERIFIED"}`.
