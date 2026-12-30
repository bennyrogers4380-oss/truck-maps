"""Build tests/routes/seq_routes.json (G9) from the candidates in candidates.md.

TEST FIXTURE TOOL, QA and Safety. Not production code; never shipped.

For each target way it reads the way's geometry from the local SEQ extract (data/local/osm, ODbL), walks
about WALK_M metres beyond each end along connected roads, and writes a test route from one walk end to the
other, so the shortest path for a small vehicle runs along the target way. run_routes.py then checks that
(a) the small control vehicle really uses the way (the case is meaningful) and (b) the test truck does what
the case expects.

Run with the routing venv (it has osmium):
  ..\\..\\routing\\.venv\\Scripts\\python build_seq_routes.py [--pbf PATH]
"""
import argparse
import json
import math
from pathlib import Path

import osmium

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WALK_M = 250.0

TRUCK_SEMI = {"height_m": 4.3, "width_m": 2.5, "length_m": 19.0, "gross_mass_t": 42.5,
              "axle_load_t": 9.0, "axle_count": 6, "hazmat": False}
RIGID_3_5 = {"height_m": 3.5, "width_m": 2.5, "length_m": 12.5, "gross_mass_t": 22.5,
             "axle_load_t": 9.0, "axle_count": 3, "hazmat": False}
CONTROL = {"height_m": 1.9, "width_m": 1.9, "length_m": 5.5, "gross_mass_t": 1.5,
           "axle_load_t": 0.8, "axle_count": 2, "hazmat": False}

# id, category, target way, expectation for the test truck, note
CASES = [
    # LB: low clearance, semi at 4.3 m must not be routed under/through it
    ("LB-01", "LB", 15791914, "avoid", "Dixon Street maxheight=3"),
    ("LB-02", "LB", 21551293, "avoid", "Towns Street maxheight=3"),
    ("LB-03", "LB", 1104891135, "avoid", "Grace Street maxheight=3"),
    ("LB-04", "LB", 183711143, "avoid", "Price Street, Nambour maxheight=3.3"),
    ("LB-07", "LB", 39510798, "avoid", "Park Road, Yeronga maxheight=3.4"),
    # MB: load-limited bridge, 42.5 t semi must not cross it
    ("MB-01", "MB", 174299013, "avoid", "Bells Pocket Road bridge maxweight=3"),
    ("MB-02", "MB", 29342394, "avoid", "Linkfield Road bridge maxweight=4.5 (over Gympie Arterial)"),
    ("MB-03", "MB", 549074967, "avoid", "Addison Road bridge maxweight=5"),
    ("MB-04", "MB", 177210347, "avoid", "River Drive bridge maxweight=8"),
    ("MB-05", "MB", 325168309, "avoid", "Oakey Flat Road bridge maxweight=8"),
    ("MB-06", "MB", 568088600, "avoid", "O'Brien Road bridge maxweight=8"),
    ("MB-07", "MB", 620999055, "avoid", "Scout Road bridge maxweight=8"),
    ("MB-09", "MB", 47062086, "avoid", "Cedar Creek Road bridge maxweight=15"),
    # UK: non-numeric limit. Valhalla reads it as no limit, so the truck may use it; the CHECK must say UNKNOWN
    ("UK-02", "UK", 14219549, "unknown", "Pacific Highway (tertiary) maxheight=default"),
    ("UK-03", "UK", 14904131, "unknown", "Hope Island Road maxheight=default"),
    ("UK-06", "UK", 114105303, "unknown", "High Road maxheight=default"),
    # OU: road UNDER a mass-limited bridge. The bridge's mass limit must not stop the truck on the road below
    ("OU-01", "OU", 575706258, "allow", "Old Cleveland Road (5.2 m) under Bedivere Street bridge (28 t)"),
    ("OU-02", "OU", 1072281015, "allow", "Gympie Arterial (4.8 m) under Linkfield Road bridge (4.5 t)"),
    ("OU-03", "OU", 570990374, "allow", "Warrego Highway (5.9 m) under Mount Crosby Road bridge (30 t)"),
    # LBc: low clearance a lower rigid truck may pass (3.5 m under a 3.5+ limit): none of the LB ways qualify,
    # so this is the at-the-limit-or-above case for a road with a higher limit
    ("LBc-01", "LBc", 1210018368, "allow_rigid", "Old Cleveland Road (5.3 m): 3.5 m rigid and 4.3 m semi both pass"),
    # BASE: long motorway run, Eight Mile Plains to Nerang on the M1 (target: a 7 km M1 way on the way)
    ("BASE-01", "BASE", 157488485, "baseline", "M1 Pacific Motorway, Eight Mile Plains to Nerang (~58 km)"),
]
# Cases whose end points are set by hand instead of walking from the target way's ends
FIXED_ENDS = {"BASE-01": ((-27.5733, 153.0865), (-27.9935, 153.3360))}


# Dropped 2026-12-30: the control vehicle's best route did not use the target way with these end points (the
# case would test nothing): LB-05 Park Road Milton 981132351, LB-06 unnamed Nambour 1094411235, MB-08 Dornoch
# Terrace 10037618, UK-01 Musgrave Road 6869400, UK-04 Allison Street 61884796, UK-05 Loganlea Road 95626006,
# OU-04 Wickham Terrace 280421138. Rework with hand-picked end points later.


def hav(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


class Ways(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = {}          # id -> (tags, [(node_id, (lat, lon))])

    def way(self, w):
        if "highway" not in w.tags:
            return
        pts = [(n.ref, (n.lat, n.lon)) for n in w.nodes if n.location.valid()]
        self.ways[w.id] = ({t.k: t.v for t in w.tags}, pts)


def walk(ways, node_index, start_node, came_from_way, name, metres):
    """Walk from start_node away from came_from_way along connected highway ways for about `metres`.
    Prefers a way with the same name. Returns (lat, lon)."""
    cur_node, cur_way, done = start_node, came_from_way, 0.0
    pos = None
    for _ in range(20):
        options = [w for w in node_index.get(cur_node, []) if w != cur_way]
        if not options:
            break
        options.sort(key=lambda w: (ways[w][0].get("name") != name, ways[w][0].get("highway") in
                                    ("service", "footway", "cycleway", "path", "steps", "track")))
        wid = options[0]
        pts = ways[wid][1]
        ids = [p[0] for p in pts]
        i = ids.index(cur_node)
        seq = pts[i:] if i < len(pts) - 1 else list(reversed(pts[: i + 1]))
        prev = seq[0][1]
        for nid, ll in seq[1:]:
            done += hav(prev, ll)
            prev, pos = ll, ll
            if done >= metres:
                return pos
        cur_node, cur_way = seq[-1][0], wid
    return pos


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pbf", type=Path, default=ROOT / "data/local/osm/seq-routing.osm.pbf")
    args = ap.parse_args()
    h = Ways()
    h.apply_file(str(args.pbf), locations=True)
    node_index = {}
    for wid, (_, pts) in h.ways.items():
        for nid, _ in pts:
            node_index.setdefault(nid, []).append(wid)

    out = []
    for cid, cat, wid, expect, note in CASES:
        if wid not in h.ways:
            print(f"{cid}: way {wid} not in extract, skipped")
            continue
        tags, pts = h.ways[wid]
        name = tags.get("name")
        if cid in FIXED_ENDS:
            a, b = FIXED_ENDS[cid]
        else:
            a = walk(h.ways, node_index, pts[0][0], wid, name, WALK_M) or pts[0][1]
            b = walk(h.ways, node_index, pts[-1][0], wid, name, WALK_M) or pts[-1][1]
            if tags.get("oneway") == "-1":
                a, b = b, a
        mid = pts[len(pts) // 2][1]
        limits = {k: v for k, v in tags.items() if k.startswith(("maxheight", "maxweight", "maxaxleload"))}
        vehicles = {"control": CONTROL, "truck": TRUCK_SEMI}
        if cat == "LBc":
            vehicles["rigid"] = RIGID_3_5
        out.append({
            "id": cid, "category": cat, "note": note,
            "target_way": wid, "target_name": name, "target_tags": limits,
            "target_structure": {k: tags[k] for k in ("bridge", "tunnel", "covered", "layer") if k in tags},
            "from": [round(a[0], 6), round(a[1], 6)], "to": [round(b[0], 6), round(b[1], 6)],
            "osm_link": f"https://www.openstreetmap.org/way/{wid}",
            "map_link": f"https://www.openstreetmap.org/?mlat={mid[0]:.5f}&mlon={mid[1]:.5f}#map=18/{mid[0]:.5f}/{mid[1]:.5f}",
            "directions_link": ("https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route="
                                f"{a[0]:.5f}%2C{a[1]:.5f}%3B{b[0]:.5f}%2C{b[1]:.5f}"),
            "vehicles": vehicles,
            "expect": expect,
        })
        print(f"{cid}: {name} {limits} from {a} to {b}")

    doc = {
        "format": "truck-maps.route-set.v1",
        "notice": ("TEST FIXTURE, never shipped (SPEC safety rule 6). OSM data (c) OpenStreetMap contributors, "
                   "ODbL 1.0. OSM tags can be wrong or out of date; real signs win. Made by "
                   "tests/routes/build_seq_routes.py; run with tests/routes/run_routes.py."),
        "source_extract": str(args.pbf.name),
        "expect_meaning": {
            "avoid": "the test truck's routes never use target_way (or no route, with a reason); the control "
                     "vehicle's best route does use it",
            "unknown": "the target's limit can't be read: if the truck's route uses target_way, the check must "
                       "mark it UNKNOWN (never PASS); the control's best route uses it",
            "allow": "the truck may use target_way: a structure above it (another way's limit) must not block it",
            "allow_rigid": "both the rigid and the semi may use target_way",
            "baseline": "a long ordinary truck trip: the semi's best route uses target_way and is never BLOCKED or "
                        "UNVERIFIED",
        },
        "routes": out,
    }
    (HERE / "seq_routes.json").write_text(json.dumps(doc, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(out)} routes -> seq_routes.json")


if __name__ == "__main__":
    main()
