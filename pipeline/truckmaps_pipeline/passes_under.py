"""passes_under derivation (SPEC routing logic 4): which roads are driven UNDER which structures.

Only OSM way ids, shared nodes and layer tags are used; crossings are exact segment intersections of the two
ways' own geometries (never nearest-point snapping). Rules for a truck-usable road R crossing another way S
(geometries cross at a point that is not a common vertex):

1. R and S share any node                                    -> unknown (shared_node)
2. Effective layer of each way: its `layer` tag if it is a plain integer; if it has no `layer` tag and is a
   plain way (not bridge, tunnel, covered, `*_link` ramp or man_made=bridge) -> 0, OSM's documented default
   (implicit; lead decision 2026-12-30); otherwise none.
3. Either effective layer none                               -> unknown (no_layer_tag:road|structure)
   e.g. `bridge=yes` with no layer over an untagged road, an untagged ramp crossing an untagged road.
4. layer(S) > layer(R)                                        -> R passes UNDER S. method `implicit_layer0`
   (confidence medium) if either layer was implicit, else `osm_layer_crossing` (confidence high).
5. layer(S) == layer(R)                                       -> unknown (equal_layers)
6. layer(S) < layer(R)                                        -> R is over S: no row for R.
Special case: R is itself a bridge and S is a `man_made=bridge` outline: R is the deck inside that outline, skipped.
Barrier / landuse ways (S has `barrier=*` or `landuse=*` and is not a highway, railway, bridge, building or
man_made structure; e.g. a layer=1 bridge parapet wall, fence or railing): never an overhead structure. A crossing
that rules 1-5 would report gives `unknown` with method `barrier_only` (the bridge may be unmapped), and it is
dropped only when a real structure covers the same crossing of R: R has another row within COVER_M metres of the
crossing point whose way is a bridge, man_made=bridge or other man_made structure, building or covered way, or
that is `under` (QA decision 2026-12-30, tests g5m / g5n). A barrier / landuse way on a lower layer than
the road gives no row (g5o), also with a shared node when both layers are tagged.

`unknown` rows carry no structure (structure_way_id None) and the other way's id in other_way_id: the engine
treats them as UNKNOWN height on the road. Structures are any way (road, railway, footway, cycleway,
man_made=bridge, ...) of any status (disused, abandoned, construction count too).
"""
from __future__ import annotations

import math

from .parse import parse_layer

TRUCK_HIGHWAYS = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
                  "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street",
                  "service", "road", "busway"}
EXCLUDED_SERVICE = {"driveway", "parking_aisle", "drive-through", "drive_through", "emergency_access"}


def truck_usable(tags) -> bool:
    hw = tags.get("highway")
    if hw not in TRUCK_HIGHWAYS:
        return False
    if hw == "service" and tags.get("service") in EXCLUDED_SERVICE:
        return False
    if tags.get("area") == "yes":
        return False
    for k in ("access", "motor_vehicle", "hgv"):
        if tags.get(k) == "no":
            return False
    return True


def _yes(v) -> bool:
    return v is not None and v != "no"


COVER_M = 30.0  # a barrier crossing within this distance of a real structure's crossing of the same road is dropped


def is_barrier_like(tags) -> bool:
    """barrier=* / landuse=* ways that are not themselves a road, railway or structure (parapets, fences, areas)."""
    if "barrier" not in tags and "landuse" not in tags:
        return False
    return not ("highway" in tags or "railway" in tags or _yes(tags.get("bridge")) or "building" in tags
                or "man_made" in tags or _yes(tags.get("covered")))


def is_real_structure(tags) -> bool:
    """A way that can really be overhead: bridge, man_made=* structure (bridge, gantry, pipeline, ...), building,
    covered way."""
    return (_yes(tags.get("bridge")) or "man_made" in tags or ("building" in tags and tags.get("building") != "no")
            or _yes(tags.get("covered")))


def is_candidate(tags) -> bool:
    """Ways that can be over or under a road: any highway, railway, man_made=bridge, or anything with bridge/layer."""
    return ("highway" in tags or "railway" in tags or tags.get("man_made") == "bridge" or _yes(tags.get("bridge"))
            or "layer" in tags)


def way_attrs(tags) -> dict:
    """The few tags the rules need (kept small: stored for every candidate way)."""
    raw = tags.get("layer")
    layer = parse_layer(raw)
    plain = (raw is None and not _yes(tags.get("bridge")) and not _yes(tags.get("tunnel"))
             and not _yes(tags.get("covered")) and not (tags.get("highway") or "").endswith("_link")
             and tags.get("man_made") != "bridge")
    if raw is None and plain:
        eff, implicit = 0, True
    else:
        eff, implicit = layer, False
    return {"eff": eff, "implicit": implicit, "bridge": _yes(tags.get("bridge")),
            "man_made_bridge": tags.get("man_made") == "bridge", "truck": truck_usable(tags),
            "barrier": is_barrier_like(tags), "structure": is_real_structure(tags)}


def classify(r: dict, s: dict, shared: bool) -> dict | None:
    """Rules above for road attrs r crossing way attrs s. Returns {status, method, confidence, reason} or None."""
    if r["bridge"] and s["man_made_bridge"]:
        return None
    if s.get("barrier"):
        # a barrier / landuse way whose tagged layer is lower than the road's tagged layer is never overhead, even
        # when the two share a node (QA 2026-12-30). An untagged road (implicit layer 0, or none, e.g. a ramp) keeps
        # the normal rules: shared node / no layer stay unknown (conservative by design)
        if (s["eff"] is not None and not s["implicit"] and r["eff"] is not None and not r["implicit"]
                and s["eff"] < r["eff"]):
            return None
        cls = classify(r, {**s, "barrier": False}, shared)
        if cls is None:
            return None
        return {"status": "unknown", "method": "barrier_only", "confidence": "low", "reason": "barrier_or_landuse"}
    if shared:
        return {"status": "unknown", "method": "osm_layer_crossing", "confidence": "low", "reason": "shared_node"}
    if r["eff"] is None or s["eff"] is None:
        miss = ",".join(n for n, a in (("structure", s), ("road", r)) if a["eff"] is None)
        return {"status": "unknown", "method": "osm_layer_crossing", "confidence": "low", "reason": f"no_layer_tag:{miss}"}
    if s["eff"] > r["eff"]:
        if r["implicit"] or s["implicit"]:
            return {"status": "under", "method": "implicit_layer0", "confidence": "medium", "reason": None}
        return {"status": "under", "method": "osm_layer_crossing", "confidence": "high", "reason": None}
    if s["eff"] == r["eff"]:
        return {"status": "unknown", "method": "osm_layer_crossing", "confidence": "low", "reason": "equal_layers"}
    return None


def _close(p, q, eps=1e-9):
    return abs(p[0] - q[0]) < eps and abs(p[1] - q[1]) < eps


def seg_intersection(a, b, c, d):
    """Intersection of segments ab and cd, or None. Touching at a common vertex (a junction) is not a crossing."""
    x1, y1 = a
    x2, y2 = b
    x3, y3 = c
    x4, y4 = d
    den = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if den == 0:
        return None
    t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / den
    u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / den
    if not (0 <= t <= 1 and 0 <= u <= 1):
        return None
    p = (x1 + t * (x2 - x1), y1 + t * (y2 - y1))
    if (_close(p, a) or _close(p, b)) and (_close(p, c) or _close(p, d)):
        return None
    return p


def first_crossing(c1, c2):
    for a, b in zip(c1, c1[1:]):
        for c, d in zip(c2, c2[1:]):
            p = seg_intersection(a, b, c, d)
            if p is not None:
                return p
    return None


def make_row(road_id, other_id, cls, point=None) -> dict:
    under = cls["status"] == "under"
    return {"road_way_id": road_id, "structure_way_id": other_id if under else None, "other_way_id": other_id,
            "status": cls["status"], "unknown": not under, "method": cls["method"], "confidence": cls["confidence"],
            "reason": cls["reason"], "point": point}


def _metres(p, q) -> float:
    k = math.cos(math.radians((p[1] + q[1]) / 2))
    return math.hypot((p[0] - q[0]) * 111320.0 * k, (p[1] - q[1]) * 110540.0)


def covers(row: dict, other_attrs: dict) -> bool:
    """Does this row show a real structure over the road (for dropping a nearby barrier_only row)?"""
    return row["method"] != "barrier_only" and (row["status"] == "under" or bool(other_attrs.get("structure")))


def covered(barrier_point, cover_points) -> bool:
    return any(_metres(barrier_point, q) <= COVER_M for q in cover_points)


def drop_covered_barriers(rows: list[dict], attrs: dict) -> list[dict]:
    cover = {}
    for r in rows:
        if r["point"] is not None and covers(r, attrs.get(r["other_way_id"], {})):
            cover.setdefault(r["road_way_id"], []).append(r["point"])
    return [r for r in rows if r["method"] != "barrier_only" or r["point"] is None
            or not covered(r["point"], cover.get(r["road_way_id"], ()))]


def derive(ways: list[dict]) -> list[dict]:
    """QA contract (tests/pipeline/test_passes_under.py): ways = [{id, nodes, coords, tags}] -> rows.

    Brute force over all pairs; the production loader uses the same classify() with an on-disk R*Tree.
    """
    rows = []
    attrs = {w["id"]: way_attrs(w["tags"]) for w in ways}
    for r in ways:
        if not attrs[r["id"]]["truck"]:
            continue
        for s in ways:
            if s["id"] == r["id"] or not is_candidate(s["tags"]):
                continue
            p = first_crossing(list(r["coords"]), list(s["coords"]))
            if p is None:
                continue
            cls = classify(attrs[r["id"]], attrs[s["id"]], bool(set(r["nodes"]) & set(s["nodes"])))
            if cls:
                rows.append(make_row(r["id"], s["id"], cls, p))
    return drop_covered_barriers(rows, attrs)
