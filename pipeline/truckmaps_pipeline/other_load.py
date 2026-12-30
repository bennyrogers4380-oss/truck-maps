"""Loaders for the non-OSM sources: TMR structure clearances, BCC / Queensland Rail low clearances, TMR SPV
bridge/culvert restrictions, QSpatial heavy vehicle route layers, and NHVR network GeoPackages (local only).

Matching to OSM ways uses only the SCHEMA.md methods (never nearest-point snapping):
- `crossing`: the source feature's own line geometrically crosses the OSM road way and the road's name matches the
  source's road name (TMR clearances), or the source point is within POINT_RADIUS_M of an OSM layer crossing
  (passes_under) whose road name matches the source's street (BCC / QR points). Matching needs BOTH the crossing and
  the name; a point near a road with no crossing is never attached.
- `structure_id`: the publisher's structure id is tagged on the OSM bridge way.
- `source_osm_way_id`: the publisher itself gives the OSM way id (NHVR road segments).
Unmatched rows are kept with osm_way_id NULL and match_method NULL.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
import struct
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from . import gpkg
from .osm_load import SEQ_BBOX, SegmentGrid, in_bbox, name_variants, norm_name

POINT_RADIUS_M = 40.0
NHVR_LICENCE = "NHVR-NNM-terms-2023-12-15"


def metres(a, b):
    lat = math.radians((a[1] + b[1]) / 2)
    return math.hypot((a[0] - b[0]) * 111320 * math.cos(lat), (a[1] - b[1]) * 110574)


def insert_source(con, row: dict):
    cols = ["source_id", "name", "publisher", "url", "licence", "licence_url", "attribution", "redistributable",
            "retrieved_at", "data_timestamp", "file_sha256", "notes"]
    con.execute(f"INSERT OR REPLACE INTO sources ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                [row.get(c) for c in cols])


def manifest_source(d: Path) -> dict | None:
    m = d / "MANIFEST.json"
    if not m.exists():
        return None
    man = json.loads(m.read_text(encoding="utf-8"))
    day = man["retrieved_at"][:10]
    edits = [f.get("layer_last_edit") for f in man["files"] if f.get("layer_last_edit")]
    return {
        "source_id": f"{man['key']}-{day}", "name": man["name"], "publisher": man.get("publisher"),
        "url": "; ".join(f["url"] for f in man["files"]), "licence": man["licence"],
        "licence_url": man.get("licence_url"), "attribution": man.get("attribution"),
        "redistributable": man.get("redistributable", 0), "retrieved_at": man["retrieved_at"],
        "data_timestamp": max(edits) if edits else None,
        "file_sha256": "; ".join(f"{f['file']}={f['sha256']}" for f in man["files"]), "notes": man.get("notes"),
        "_dir": d, "_files": man["files"],
    }


def _ins_restriction(con, r: dict):
    cols = ["id", "osm_way_id", "osm_way_version", "kind", "axle_group", "value", "raw_unit", "raw_value",
            "raw_tag", "variant", "direction", "applies_to", "condition", "valid_from", "valid_to", "source_id",
            "licence", "retrieved_at", "confidence", "match_method", "source_feature_id", "fixture", "geom"]
    con.execute(f"INSERT INTO restrictions ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                [r.get(c, 0 if c == "fixture" else ("both" if c == "direction" else ("all" if c == "applies_to"
                                                                                    else None))) for c in cols])


# ---------------------------------------------------------------- TMR structure clearances
def tmr_clearance_features(src: dict):
    """-> list of dicts (key, props, coords, names, layer)."""
    out = []
    for f in src["_files"]:
        data = json.loads((src["_dir"] / f["file"]).read_text(encoding="utf-8"))
        for ft in data["features"]:
            g = ft.get("geometry") or {}
            if g.get("type") == "LineString":
                lines = [g["coordinates"]]
            elif g.get("type") == "MultiLineString":
                lines = g["coordinates"]
            else:
                lines = []
            p = ft["properties"]
            out.append({"key": f"tmr-sc:{f['layer']}:{p.get('objectid')}", "props": p, "layer": f["layer"],
                        "lines": [[tuple(c[:2]) for c in ln] for ln in lines],
                        "names": name_variants(p.get("on_roads"))})
    return out


def clearance_grid(features):
    grid = SegmentGrid()
    names = {}
    for ft in features:
        for ln in ft["lines"]:
            if len(ln) >= 2:
                grid.add_line(ft["key"], ln)
        names[ft["key"]] = ft["names"]
    return grid, names


def write_tmr_clearances(con, src, features, matches, stats, crossings):
    """A TMR clearance is attached to an OSM road only if (1) the TMR line geometrically crosses the road, (2) the
    road's name matches TMR's on_roads, (3) the road is not itself a bridge (the clearance is for the road
    UNDER the structure) and (4) the road has an OSM layer crossing (passes_under, any status) within
    POINT_RADIUS_M of the TMR line. Otherwise the row stays unmatched."""
    sid, lic, ret = src["source_id"], src["licence"], src["retrieved_at"]
    bridges = {r[0] for r in con.execute("SELECT osm_way_id FROM osm_ways WHERE bridge IS NOT NULL AND bridge <> 'no'")}
    by_road = {}
    for pt, road, _s in crossings:
        by_road.setdefault(road, []).append(pt)
    for ft in features:
        p = ft["props"]
        v = p.get("vertical_clearance_m")
        value = float(v) if isinstance(v, (int, float)) and v > 0 and ft["layer"] != 24 else None
        raw = "no clearance data (layer 24)" if ft["layer"] == 24 else (str(v) if v is not None else None)
        lon, lat = p.get("longitude"), p.get("latitude")
        if lon is None and ft["lines"]:
            lon, lat = ft["lines"][0][0]
        base = dict(kind="maxheight", value=value, raw_unit="m" if value is not None else None, raw_value=raw,
                    raw_tag="vertical_clearance_m", variant="clearance", source_id=sid, licence=lic,
                    retrieved_at=ret, source_feature_id=str(p.get("structure_id")),
                    condition=None)
        hits = {}
        line_pts = [c for ln in ft["lines"] for c in ln]
        for wid, ver, pt in matches.get(ft["key"], []):
            if wid in bridges:
                stats["tmr_clearance_rejected_bridge_road"] += 1
                continue
            if not any(metres(cp, lp) <= POINT_RADIUS_M for cp in by_road.get(wid, ()) for lp in line_pts + [pt]):
                stats["tmr_clearance_rejected_no_osm_crossing"] += 1
                continue
            hits.setdefault(wid, (ver, pt))
        if hits:
            for wid, (ver, pt) in hits.items():
                _ins_restriction(con, dict(base, id=f"{sid}:maxheight:w{wid}:{p.get('structure_id')}:{p.get('objectid')}",
                                           osm_way_id=wid, osm_way_version=ver, confidence="medium",
                                           match_method="crossing", geom=gpkg.point_blob(*pt)))
            stats["tmr_clearance_matched"] += 1
        else:
            _ins_restriction(con, dict(base, id=f"{sid}:maxheight:unmatched:{p.get('structure_id')}:{p.get('objectid')}",
                                       confidence="high", match_method=None,
                                       geom=gpkg.point_blob(lon, lat) if lon is not None else None))
            stats["tmr_clearance_unmatched"] += 1


# ---------------------------------------------------------------- BCC / QR points
def _crossings_index(con):
    rows = []
    for road, struct_, blob in con.execute("SELECT road_way_id, structure_way_id, geom FROM passes_under"):
        pt = gpkg.blob_coords(blob)[0]
        rows.append((pt, road, struct_))
    return rows


def write_point_clearances(con, src, kind_label, crossings, road_names, stats):
    sid, lic, ret = src["source_id"], src["licence"], src["retrieved_at"]
    bridges = {r[0] for r in con.execute("SELECT osm_way_id FROM osm_ways WHERE bridge IS NOT NULL AND bridge <> 'no'")}
    path = src["_dir"] / src["_files"][0]["file"]
    data = json.loads(path.read_text(encoding="utf-8"))
    for i, ft in enumerate(data["features"]):
        p = ft["properties"]
        g = ft.get("geometry") or {}
        if g.get("type") != "Point":
            continue
        lon, lat = g["coordinates"][:2]
        if not in_bbox(lon, lat):
            continue
        if kind_label == "bcc":
            vals = [v for v in (p.get("signed_clearance_min"), p.get("signed_clearance_max"))
                    if isinstance(v, (int, float)) and v > 0]  # -9999 = no value
            value = min(vals) if vals else None
            raw = f"min={p.get('signed_clearance_min')} max={p.get('signed_clearance_max')}"
            desc = p.get("description") or ""
            m = re.split(r"\s+under\s+", desc, maxsplit=1, flags=re.I)
            street = m[0] if len(m) == 2 else None
            fid = p.get("restriction_id") or str(p.get("objectid"))
            raw_tag = "signed_clearance_min/max"
        else:
            v = p.get("road_clearance_m")
            value = float(v) if isinstance(v, (int, float)) and v > 0 else None
            raw = str(v)
            street = p.get("street")
            fid = f"{street}|{p.get('suburb')}|{lon:.6f},{lat:.6f}"
            raw_tag = "road_clearance_m"
        names = name_variants(street) if street else set()
        hits = {}
        if names:
            for pt, road, _s in crossings:
                if abs(pt[0] - lon) > 0.001 or abs(pt[1] - lat) > 0.001:
                    continue
                if road in bridges:
                    continue  # a clearance is for the road UNDER the structure, never the deck
                if metres(pt, (lon, lat)) <= POINT_RADIUS_M and road_names.get(road, set()) & names:
                    hits.setdefault(road, pt)
        base = dict(kind="maxheight", value=value, raw_unit="m" if value is not None else None, raw_value=raw,
                    raw_tag=raw_tag, variant="signed" if kind_label == "bcc" else "clearance", source_id=sid,
                    licence=lic, retrieved_at=ret, source_feature_id=fid)
        if hits:
            for road, pt in hits.items():
                _ins_restriction(con, dict(base, id=f"{sid}:maxheight:w{road}:{i}", osm_way_id=road,
                                           confidence="medium", match_method="crossing",
                                           geom=gpkg.point_blob(lon, lat)))
            stats[f"{kind_label}_matched"] += 1
        else:
            _ins_restriction(con, dict(base, id=f"{sid}:maxheight:unmatched:{i}", confidence="high",
                                       match_method=None, geom=gpkg.point_blob(lon, lat)))
            stats[f"{kind_label}_unmatched"] += 1


# ---------------------------------------------------------------- TMR SPV KMZ
KML_NS = {"k": "http://www.opengis.net/kml/2.2"}


def write_spv(con, src, structure_refs, stats):
    sid, lic, ret = src["source_id"], src["licence"], src["retrieved_at"]
    for f in src["_files"]:
        cat = "cat1" if "1" in f["file"] else "cat2"
        with zipfile.ZipFile(src["_dir"] / f["file"]) as z:
            kml = z.read([n for n in z.namelist() if n.endswith(".kml")][0])
        root = ET.fromstring(kml)
        for pm in root.iter("{http://www.opengis.net/kml/2.2}Placemark"):
            d = {sd.get("name"): (sd.text or "").strip() for sd in pm.iter("{http://www.opengis.net/kml/2.2}SimpleData")}
            c = pm.find(".//k:Point/k:coordinates", KML_NS)
            if c is None:
                continue
            lon, lat = (float(x) for x in c.text.strip().split(",")[:2])
            if not in_bbox(lon, lat):
                continue
            stid = d.get("Structure ID")
            base = dict(kind="maxweight", value=None, raw_value=d.get("Restriction"), raw_tag=f"SPV {cat} Restriction",
                        variant=f"spv_{cat}_travel_restriction", applies_to="special_purpose_vehicles",
                        condition=d.get("Special Conditions"), valid_from=d.get("Restriction Start"),
                        source_id=sid, licence=lic, retrieved_at=ret, source_feature_id=stid,
                        geom=gpkg.point_blob(lon, lat))
            ways = structure_refs.get(stid, []) if stid else []
            if ways:
                for w in ways:
                    _ins_restriction(con, dict(base, id=f"{sid}:{cat}:w{w}:{stid}", osm_way_id=w, confidence="high",
                                               match_method="structure_id"))
                stats["spv_matched"] += 1
            else:
                _ins_restriction(con, dict(base, id=f"{sid}:{cat}:unmatched:{stid}:{lon:.5f},{lat:.5f}",
                                           confidence="high", match_method=None))
                stats["spv_unmatched"] += 1


# ---------------------------------------------------------------- QSpatial heavy vehicle route layers
def write_qspatial_networks(con, src, stats):
    sid, lic, ret = src["source_id"], src["licence"], src["retrieved_at"]
    rows = []
    for f in src["_files"]:
        data = json.loads((src["_dir"] / f["file"]).read_text(encoding="utf-8"))
        for ft in data["features"]:
            g = ft.get("geometry") or {}
            t = g.get("type")
            if t == "Point":
                blob = gpkg.point_blob(*g["coordinates"][:2])
            elif t == "LineString":
                blob = gpkg.line_blob([tuple(c[:2]) for c in g["coordinates"]])
            elif t == "MultiLineString":
                blob = gpkg.multiline_blob([[tuple(c[:2]) for c in ln] for ln in g["coordinates"]])
            else:
                blob = None
            p = ft.get("properties") or {}
            desc = "; ".join(f"{k}={v}" for k, v in p.items() if v not in (None, "") and k != "objectid")
            rows.append((None, f"qspatial-hvr-layer{f['layer']}", f.get("layer_name"),
                         p.get("route_impact") or f.get("layer_name"), str(p.get("objectid")), sid, lic, ret, "low",
                         None, None, desc[:500], blob))
    con.executemany("INSERT INTO networks (osm_way_id, network_id, network_name, vehicle_class, source_feature_id, "
                    "source_id, licence, retrieved_at, confidence, match_method, access_code, description, geom) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    stats["qspatial_network_rows"] += len(rows)


# ---------------------------------------------------------------- NHVR (local store only)
def _blob_env(blob):
    if not blob or blob[:2] != b"GP":
        return None
    env = (blob[3] >> 1) & 0b111
    if env == 0:
        pts = gpkg.blob_coords(blob)
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return min(xs), max(xs), min(ys), max(ys)
    return struct.unpack_from("<4d", blob, 8)


def _env_in_bbox(env):
    if env is None:
        return False
    minx, maxx, miny, maxy = env
    b = SEQ_BBOX
    return not (maxx < b[0] or minx > b[2] or maxy < b[1] or miny > b[3])


def load_nhvr(con, nhvr_dir: Path, retrieved_at: str, stats, log=print):
    files = sorted(Path(nhvr_dir).glob("nhvr_hvn_*.gpkg"))
    for fpath in files:
        wkid = fpath.stem.split("_")[-1]
        sid = f"nhvr-hvn-{wkid}-{retrieved_at[:10]}"
        src = sqlite3.connect(f"file:{fpath}?mode=ro", uri=True)
        name = src.execute("SELECT network_name FROM hvn_road_segments LIMIT 1").fetchone()
        name = name[0] if name else wkid
        insert_source(con, {
            "source_id": sid, "name": f"NHVR National Network Map: {name}", "publisher": "National Heavy Vehicle Regulator",
            "url": f"https://maps.nhvr.gov.au/way2go-open-data/hvn/{fpath.name}", "licence": NHVR_LICENCE,
            "licence_url": "https://maps.nhvr.gov.au/?view=Terms+and+conditions",
            "attribution": "© National Heavy Vehicle Regulator. Local use only.", "redistributable": 0,
            "retrieved_at": retrieved_at, "data_timestamp": None,
            "file_sha256": None,
            "notes": "LOCAL ONLY. NNM Terms of Use forbid derivative works and publishing. Downloaded copies are not "
                     "legally authorised and cannot define authorised routes: guidance only."})
        rows = []
        for (gw, nname, segid, acc, accd, osm_way, geom) in src.execute(
                "SELECT heavy_vehicle_network_wkid, network_name, road_segment_id, access_code, access_description, "
                "osm_way_id, geom FROM hvn_road_segments"):
            if not _env_in_bbox(_blob_env(geom)):
                continue
            rows.append((osm_way, str(gw), nname, nname, str(segid), sid, NHVR_LICENCE, retrieved_at, "medium",
                         "source_osm_way_id" if osm_way else None, acc, accd, geom))
        for (gw, nname, title, desc, acc, geom) in src.execute(
                "SELECT heavy_vehicle_network_wkid, network_name, title, description, access_code, geom "
                "FROM hvn_feature_points"):
            if not _env_in_bbox(_blob_env(geom)):
                continue
            rows.append((None, str(gw), nname, nname, f"point:{title}", sid, NHVR_LICENCE, retrieved_at, "medium",
                         None, acc, desc, geom))
        con.executemany("INSERT INTO networks (osm_way_id, network_id, network_name, vehicle_class, "
                        "source_feature_id, source_id, licence, retrieved_at, confidence, match_method, access_code, "
                        "description, geom) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        stats["nhvr_network_rows"] += len(rows)
        src.close()
        log(f"  NHVR {fpath.name}: {len(rows)} rows in SEQ ({name})")
    return len(files)
