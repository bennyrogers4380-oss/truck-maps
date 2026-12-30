"""OSM loader: limit tags -> restrictions, bridge/road layer crossings -> passes_under (SCHEMA.md v1).

Streams the PBF twice with pyosmium and an on-disk node location index (sparse_file_array), so RAM stays small:
pass 1 collects bridge structures (geometry, nodes, layer) and nodes that carry limit tags; pass 2 streams every
way, writes its limit rows, and tests truck-usable roads against the structures for crossings.

Crossings are geometric segment intersections of the two ways' own geometries (no nearest-point snapping). The
status is `under` only when the rule in SCHEMA.md holds; any doubt gives `unknown` with a reason.
"""
from __future__ import annotations

import gc
import hashlib
import sqlite3
from array import array
import re
from collections import defaultdict
from pathlib import Path

import osmium

from . import gpkg
from . import passes_under as pu
from .parse import limit_rows_from_tags, parse_key, parse_layer

SEQ_BBOX = (151.8, -28.4, 153.6, -26.0)
TRUCK_HIGHWAYS = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
                  "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street",
                  "service", "road", "busway"}
EXCLUDED_SERVICE = {"driveway", "parking_aisle", "drive-through", "drive_through", "emergency_access"}
NO_ACCESS = {"no"}
NAME_KEYS = ("name", "alt_name", "official_name", "old_name", "name:en", "ref", "loc_name", "bridge:name")
# only keys that explicitly name a TMR structure id; generic bridge:ref values (council numbers like "4") collide
STRUCTURE_REF_KEYS = ("tmr:structure_id", "ref:tmr", "ref:tmr:structure", "tmr:bridge_id")
CELL = 0.002  # grid cell (deg) for the crossing search; only a spatial index, never a match tolerance


def _try_unlink(p: Path):
    try:
        p.unlink(missing_ok=True)
    except PermissionError:
        pass  # still mapped by a finished processor on Windows; removed on the next run


def in_bbox(lon, lat, b=SEQ_BBOX):
    return b[0] <= lon <= b[2] and b[1] <= lat <= b[3]


def truck_usable(tags) -> bool:
    hw = tags.get("highway")
    if hw not in TRUCK_HIGHWAYS:
        return False
    if hw == "service" and tags.get("service") in EXCLUDED_SERVICE:
        return False
    if tags.get("area") == "yes":
        return False
    for k in ("access", "motor_vehicle", "hgv"):
        if tags.get(k) in NO_ACCESS:
            return False
    return True


def is_bridge(tags) -> bool:
    b = tags.get("bridge")
    return b is not None and b != "no"


def is_tunnel(tags) -> bool:
    t = tags.get("tunnel")
    return t is not None and t != "no"


def _seg_intersection(p1, p2, p3, p4):
    """Proper or touching intersection of segments p1p2 and p3p4 (lon/lat plane). Returns point or None."""
    x1, y1 = p1
    x2, y2 = p2
    x3, y3 = p3
    x4, y4 = p4
    d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
    if d == 0:
        return None  # parallel / collinear: not a crossing we can establish
    t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d
    u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d
    if 0 <= t <= 1 and 0 <= u <= 1:
        return (x1 + t * (x2 - x1), y1 + t * (y2 - y1))
    return None


def _close(p, q, eps=1e-9):
    return abs(p[0] - q[0]) < eps and abs(p[1] - q[1]) < eps


class SegmentGrid:
    """Uniform grid of line segments keyed by owner id."""

    def __init__(self, cell=CELL):
        self.cell = cell
        self.cells = defaultdict(list)

    def _keys(self, a, b):
        c = self.cell
        x0, x1 = sorted((a[0], b[0]))
        y0, y1 = sorted((a[1], b[1]))
        for i in range(int(x0 // c), int(x1 // c) + 1):
            for j in range(int(y0 // c), int(y1 // c) + 1):
                yield i, j

    def add_line(self, owner, coords):
        for a, b in zip(coords, coords[1:]):
            for k in self._keys(a, b):
                self.cells[k].append((owner, a, b))

    def crossings(self, coords, skip=None):
        """Yield (owner, point) for the first intersection of `coords` with each owner's segments."""
        seen = set()
        for a, b in zip(coords, coords[1:]):
            for k in self._keys(a, b):
                for owner, c, d in self.cells.get(k, ()):
                    if owner in seen or owner == skip:
                        continue
                    p = _seg_intersection(a, b, c, d)
                    if p is not None and (_close(p, a) or _close(p, b)) and (_close(p, c) or _close(p, d)):
                        continue  # the two ways touch at a common vertex (a junction), not a crossing
                    if p is not None:
                        seen.add(owner)
                        yield owner, p


_ABBR = {"ROAD": "RD", "STREET": "ST", "HIGHWAY": "HWY", "MOTORWAY": "MWY", "AVENUE": "AVE", "DRIVE": "DR",
         "PARADE": "PDE", "TERRACE": "TCE", "BOULEVARD": "BVD", "BOULEVARDE": "BVD", "PLACE": "PL", "COURT": "CT",
         "CRESCENT": "CRES", "LANE": "LN", "ESPLANADE": "ESP", "PARKWAY": "PKWY", "FREEWAY": "FWY", "WAY": "WAY",
         "CIRCUIT": "CCT", "CLOSE": "CL", "GROVE": "GR", "SUBWAY": "SUBWAY", "NORTH": "N", "SOUTH": "S",
         "EAST": "E", "WEST": "W", "MOUNT": "MT", "SAINT": "ST", "CLOSE": "CL", "HWY": "HWY"}


def norm_name(s: str) -> str:
    s = re.sub(r"[^A-Z0-9 ]", " ", s.upper())
    return " ".join(_ABBR.get(w, w) for w in s.split())


def name_variants(text: str | None) -> set[str]:
    """Split a source road text like 'PACIFIC HIGHWAY (PACIFIC MOTORWAY)' or 'A / B' into normalised names."""
    if not text:
        return set()
    parts = re.split(r"[()/,;]|\bAND\b|&", text.upper())
    return {norm_name(p) for p in parts if norm_name(p)}


def osm_names(tags) -> set[str]:
    out = set()
    for k in NAME_KEYS:
        v = tags.get(k)
        if v:
            for p in v.split(";"):
                n = norm_name(p)
                if n:
                    out.add(n)
    return out


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _coords(way):
    out = []
    for n in way.nodes:
        loc = n.location
        if not loc.valid():
            return None
        out.append((loc.lon, loc.lat))
    return out


def _compute_crossings(tmpdb: Path, log=print, tile=0.05):
    """Directed (road, other, point) crossings. Works tile by tile (R*Tree query per tile, in-memory grid inside
    the tile) so RAM stays small and the run is fast."""
    db = sqlite3.connect(str(tmpdb))
    db.execute("PRAGMA cache_size = -32000")
    truck = {r[0] for r in db.execute("SELECT id FROM w WHERE truck = 1")}
    b = SEQ_BBOX
    seen = set()
    ncand = 0
    nx = int((b[2] - b[0]) / tile) + 1
    ny = int((b[3] - b[1]) / tile) + 1
    for ix in range(nx):
        for iy in range(ny):
            tx0, ty0 = b[0] + ix * tile, b[1] + iy * tile
            tx1, ty1 = tx0 + tile, ty0 + tile
            segs = db.execute("SELECT s.way, s.x1, s.y1, s.x2, s.y2 FROM segidx i JOIN seg s ON s.id = i.id "
                              "WHERE i.minx <= ? AND i.maxx >= ? AND i.miny <= ? AND i.maxy >= ?",
                              (tx1, tx0, ty1, ty0)).fetchall()
            if not segs:
                continue
            grid = SegmentGrid(cell=0.0005)
            for k, (wy, x1, y1, x2, y2) in enumerate(segs):
                for key in grid._keys((x1, y1), (x2, y2)):
                    grid.cells[key].append(k)
            for k, (aw, ax1, ay1, ax2, ay2) in enumerate(segs):
                if aw not in truck:
                    continue
                a1, a2 = (ax1, ay1), (ax2, ay2)
                done = set()
                for key in grid._keys(a1, a2):
                    for m in grid.cells[key]:
                        if m in done:
                            continue
                        done.add(m)
                        bw, bx1, by1, bx2, by2 = segs[m]
                        if bw == aw or (aw, bw) in seen:
                            continue
                        ncand += 1
                        p = pu.seg_intersection(a1, a2, (bx1, by1), (bx2, by2))
                        if p is None or not (tx0 <= p[0] < tx1 and ty0 <= p[1] < ty1):
                            continue  # each crossing point is handled in the one tile that contains it
                        seen.add((aw, bw))
                        yield aw, bw, p
    log(f"  crossings: {ncand} candidate segment pairs, {len(seen)} crossing way pairs")
    db.close()


def load_osm(con, pbf: Path, source: dict, idx_path: Path, clearance_lines=None, log=print):
    """Load OSM into the open store. `source` is the sources row (dict). Returns stats and crossing info.

    clearance_lines: optional SegmentGrid of non-OSM clearance features (owner = feature key) plus a dict
    owner -> set(normalised road names); roads that geometrically cross such a line and carry a matching name
    are returned in ['clearance_matches'][owner] = [(road_way_id, version, (lon, lat)), ...].
    """
    sid, lic, ret = source["source_id"], source["licence"], source["retrieved_at"]
    idx1, idx2 = Path(f"{idx_path}.1"), Path(f"{idx_path}.2")
    tmpdb = Path(f"{idx_path}.crossings.sqlite")
    for p in (idx1, idx2, tmpdb):
        _try_unlink(p)
    stats = defaultdict(int)

    # ---- pass 1: limit-tagged nodes; every candidate way (roads, railways, paths, bridges, layered ways) into an
    # on-disk segment R*Tree, with the few attributes the passes_under rules need
    db = sqlite3.connect(str(tmpdb))
    db.executescript("""PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -16000;
        CREATE TABLE w (id INTEGER PRIMARY KEY, eff INTEGER, implicit INTEGER, bridge INTEGER, mmb INTEGER,
                        truck INTEGER, nodes BLOB, barrier INTEGER, struct INTEGER);
        CREATE TABLE seg (id INTEGER PRIMARY KEY, way INTEGER, x1 REAL, y1 REAL, x2 REAL, y2 REAL);
        CREATE VIRTUAL TABLE segidx USING rtree(id, minx, maxx, miny, maxy);""")
    limit_nodes = {}  # node id -> (tags dict, lon, lat)
    structure_refs = defaultdict(list)  # explicit TMR structure id on an OSM bridge -> [way ids]
    wbuf, sbuf = [], []
    segid = 0
    fp = (osmium.FileProcessor(str(pbf), osmium.osm.NODE | osmium.osm.WAY)
          .with_locations(f"sparse_file_array,{idx1}").with_filter(osmium.filter.EmptyTagFilter()))
    for o in fp:
        if o.is_node():
            if any(parse_key(t.k) for t in o.tags) and in_bbox(o.location.lon, o.location.lat):
                limit_nodes[o.id] = ({t.k: t.v for t in o.tags}, o.location.lon, o.location.lat)
            continue
        tags = {t.k: t.v for t in o.tags}
        if not pu.is_candidate(tags):
            continue
        coords = _coords(o)
        if not coords or len(coords) < 2 or not any(in_bbox(*c) for c in coords):
            continue
        a = pu.way_attrs(tags)
        wbuf.append((o.id, a["eff"], int(a["implicit"]), int(a["bridge"]), int(a["man_made_bridge"]), int(a["truck"]),
                     array("q", (n.ref for n in o.nodes)).tobytes(), int(a["barrier"]), int(a["structure"])))
        for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
            segid += 1
            sbuf.append((segid, o.id, x1, y1, x2, y2))
        if a["bridge"]:
            for k in STRUCTURE_REF_KEYS:
                if tags.get(k):
                    structure_refs[tags[k]].append(o.id)
        if len(sbuf) > 20000:
            db.executemany("INSERT INTO w VALUES (?,?,?,?,?,?,?,?,?)", wbuf)
            db.executemany("INSERT INTO seg VALUES (?,?,?,?,?,?)", sbuf)
            wbuf.clear()
            sbuf.clear()
    db.executemany("INSERT INTO w VALUES (?,?,?,?,?,?,?,?,?)", wbuf)
    db.executemany("INSERT INTO seg VALUES (?,?,?,?,?,?)", sbuf)
    db.execute("INSERT INTO segidx SELECT id, MIN(x1, x2), MAX(x1, x2), MIN(y1, y2), MAX(y1, y2) FROM seg")
    db.execute("CREATE INDEX seg_way ON seg(way)")
    db.commit()
    nways = db.execute("SELECT COUNT(*) FROM w").fetchone()[0]
    log(f"  pass 1: {nways} candidate ways, {segid} segments, {len(limit_nodes)} nodes with limit tags")
    del fp, o
    gc.collect()
    _try_unlink(idx1)

    # ---- crossings -> passes_under (same rules as passes_under.derive)
    keep_ways = set()
    prow_buf = []
    attrs_cache = {}

    def attrs(wid):
        a = attrs_cache.get(wid)
        if a is None:
            eff, imp, br, mmb, truck, nodes, bar, st = db.execute(
                "SELECT eff, implicit, bridge, mmb, truck, nodes, barrier, struct FROM w WHERE id = ?", (wid,)).fetchone()
            a = {"eff": eff, "implicit": bool(imp), "bridge": bool(br), "man_made_bridge": bool(mmb),
                 "truck": bool(truck), "nodes": set(array("q", nodes)), "barrier": bool(bar), "structure": bool(st)}
            if len(attrs_cache) > 50000:
                attrs_cache.clear()
            attrs_cache[wid] = a
        return a

    barrier_rows = []
    cover_points = defaultdict(list)  # road -> crossing points of real structures over it

    def add_row(row):
        road, other = row["road_way_id"], row["other_way_id"]
        prow_buf.append((road, row["structure_way_id"], other, row["method"], row["status"], row["reason"], sid, lic,
                         ret, row["confidence"], gpkg.point_blob(*row["point"])))
        stats[f"crossings_{row['status']}"] += 1
        stats[f"crossings_{row['status']}_{row['method']}"] += 1
        keep_ways.add(road)
        keep_ways.add(other)

    for road, other, p in _compute_crossings(tmpdb, log=log):
        ra, oa = attrs(road), attrs(other)
        cls = pu.classify(ra, oa, bool(ra["nodes"] & oa["nodes"]))
        if cls is None:
            continue
        row = pu.make_row(road, other, cls, p)
        if row["method"] == "barrier_only":
            was = pu.classify(ra, {**oa, "barrier": False}, bool(ra["nodes"] & oa["nodes"]))
            stats[f"barrier_crossings_were_{was['status']}"] += 1  # what the old rules gave (coverage / QA)
            barrier_rows.append(row)  # kept or dropped once every crossing of the road is known
            continue
        if pu.covers(row, oa):
            cover_points[road].append(p)
        add_row(row)
        if len(prow_buf) > 5000:
            _ins_pu(con, prow_buf)
    for row in barrier_rows:
        if pu.covered(row["point"], cover_points.get(row["road_way_id"], ())):
            stats["crossings_barrier_dropped_covered"] += 1
        else:
            add_row(row)
    _ins_pu(con, prow_buf)
    con.commit()
    db.close()
    attrs_cache.clear()
    _try_unlink(tmpdb)

    # ---- pass 2: every way: limit rows, osm_ways rows, clearance-line matches
    limit_node_ids = set(limit_nodes)
    clearance_matches = defaultdict(list)
    rrows, wrows = [], []
    road_info = {}
    fp = (osmium.FileProcessor(str(pbf), osmium.osm.NODE | osmium.osm.WAY)
          .with_locations(f"sparse_file_array,{idx2}").with_filter(osmium.filter.EmptyTagFilter()))

    def flush():
        if rrows:
            con.executemany("INSERT INTO restrictions (id, osm_way_id, osm_way_version, kind, axle_group, value, "
                            "raw_unit, raw_value, raw_tag, variant, direction, applies_to, condition, source_id, "
                            "licence, retrieved_at, confidence, match_method, source_feature_id, fixture, geom) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?,?,'all',?,?,?,?,?,?,?,0,?)", rrows)
            rrows.clear()
        if wrows:
            con.executemany("INSERT OR REPLACE INTO osm_ways VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", wrows)
            wrows.clear()

    for o in fp:
        if not o.is_way():
            continue
        tags = o.tags
        coords = _coords(o)
        if not coords or len(coords) < 2:
            continue
        if not any(in_bbox(*c) for c in coords):
            stats["ways_outside_bbox_skipped"] += 1
            continue
        wid, ver = o.id, o.version
        tagd = None
        geom = None
        has_limit = any(parse_key(t.k) for t in tags)
        node_hits = list(dict.fromkeys(n.ref for n in o.nodes if n.ref in limit_node_ids)) if limit_node_ids else []
        usable = truck_usable(tags)
        if has_limit or node_hits:
            tagd = {t.k: t.v for t in tags}
            geom = gpkg.line_blob(coords)
            for key, pv in limit_rows_from_tags(tagd):
                rid = f"{sid}:{key.kind}:w{wid}:{key.variant or '-'}:{key.direction}" + \
                      (f":{pv.part}" if key.conditional else "") + ("" if key.base == key.kind or key.base == "hgv" else f":{key.base}")
                conf = "low" if key.conditional else "medium"
                rrows.append((rid, wid, ver, key.kind, key.axle_group, pv.value, pv.raw_unit, pv.raw_value,
                              key.raw_tag, key.variant, key.direction, pv.condition, sid, lic, ret, conf,
                              "osm_native", f"way/{wid}", geom))
                stats[f"rows_{key.kind}"] += 1
                if pv.value is None and key.kind != "hgv_access":
                    stats[f"rows_{key.kind}_unknown"] += 1
            for nid in node_hits:
                ntags, lon, lat = limit_nodes[nid]
                for key, pv in limit_rows_from_tags(ntags):
                    # hgv=* on a node (a gate, bollard, ...): attached to every way through that node, so a route
                    # through it is checked; direction is not read on a node (always both)
                    access = key.kind == "hgv_access"
                    direction = "both" if access else key.direction
                    rid = f"{sid}:{key.kind}:w{wid}:{key.variant or '-'}:{direction}" + \
                          (f":{pv.part}" if key.conditional else "") + \
                          ("" if key.base == key.kind or key.base == "hgv" else f":{key.base}") + f":n{nid}"
                    conf = "low" if key.conditional else "medium"
                    rrows.append((rid, wid, ver, key.kind, key.axle_group, pv.value, pv.raw_unit, pv.raw_value,
                                  f"node/{nid}:{key.raw_tag}", key.variant, direction, pv.condition, sid, lic,
                                  ret, conf, "node_on_way" if access else "osm_native", f"node/{nid}",
                                  gpkg.point_blob(lon, lat)))
                    stats["rows_from_nodes_hgv_access" if access else "rows_from_nodes"] += 1
            keep_ways.add(wid)
        if usable:
            stats["truck_usable_ways"] += 1
            if clearance_lines is not None:
                cgrid, cnames = clearance_lines
                mine = None
                for owner, p in cgrid.crossings(coords):
                    if mine is None:
                        mine = osm_names({t.k: t.v for t in tags})
                    if mine & cnames[owner]:
                        clearance_matches[owner].append((wid, ver, p))
                        keep_ways.add(wid)
        if is_bridge(tags) or wid in keep_ways:
            if tagd is None:
                tagd = {t.k: t.v for t in tags}
            if geom is None:
                geom = gpkg.line_blob(coords)
            wrows.append((wid, ver, tagd.get("highway"), tagd.get("railway"), tagd.get("bridge"), tagd.get("tunnel"),
                          tagd.get("layer"), parse_layer(tagd.get("layer")), tagd.get("name"),
                          tagd.get("ref"), 1 if usable else 0, sid, geom))
            road_info[wid] = osm_names(tagd)
        if len(rrows) + len(wrows) > 5000:
            flush()
    flush()
    con.commit()
    del fp, o
    gc.collect()
    for p in (idx1, idx2):
        _try_unlink(p)
    missing = con.execute("SELECT COUNT(DISTINCT other_way_id) FROM passes_under p WHERE NOT EXISTS "
                          "(SELECT 1 FROM osm_ways w WHERE w.osm_way_id = p.other_way_id)").fetchone()[0]
    stats["crossing_ways_missing_way_row"] = missing
    log(f"  pass 2: {dict(stats)}")
    return {"stats": dict(stats), "clearance_matches": clearance_matches, "structure_refs": structure_refs,
            "road_names": road_info}


def _ins_pu(con, buf):
    if buf:
        con.executemany("INSERT INTO passes_under (road_way_id, structure_way_id, other_way_id, method, status, "
                        "reason, source_id, licence, retrieved_at, confidence, fixture, geom) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,0,?)", buf)
        buf.clear()


truck_usable = pu.truck_usable  # one definition, shared with the passes_under rules
