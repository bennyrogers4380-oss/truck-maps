"""Public build: redistributable rows only (OSM ODbL + CC BY), GeoPackage + compact JSON (EXPORT.md)."""
from __future__ import annotations

import datetime as dt
import gzip
import json
import shutil
import sqlite3
from pathlib import Path

from . import gpkg
from .build import BuildError, check_production
from .osm_load import SEQ_BBOX

TABLES = ("restrictions", "passes_under", "networks")
FORBIDDEN_LICENCE_PREFIXES = ("NHVR",)


def validate_public(con: sqlite3.Connection):
    """Raise BuildError if anything non-redistributable or a fixture is in a public store."""
    bad = con.execute("SELECT source_id, licence FROM sources WHERE redistributable <> 1 OR licence LIKE 'NHVR%' "
                      "OR source_id LIKE 'nhvr%'").fetchall()
    if bad:
        raise BuildError(f"public build contains non-redistributable sources: {bad}")
    for t in TABLES:
        n = con.execute(f"SELECT COUNT(*) FROM {t} WHERE source_id NOT IN (SELECT source_id FROM sources "
                        f"WHERE redistributable = 1) OR licence LIKE 'NHVR%' OR source_id LIKE 'nhvr%'").fetchone()[0]
        if n:
            raise BuildError(f"public build contains {n} non-redistributable rows in {t}")
        n = con.execute(f"SELECT COUNT(*) FROM {t} WHERE fixture <> 0").fetchone()[0]
        if n:
            raise BuildError(f"public build contains {n} fixture rows in {t}")
    n = con.execute("SELECT COUNT(*) FROM osm_ways WHERE source_id NOT IN (SELECT source_id FROM sources "
                    "WHERE redistributable = 1)").fetchone()[0]
    if n:
        raise BuildError(f"public build contains {n} osm_ways rows from non-redistributable sources")
    check_production(con)


def build_public(local: Path, out: Path, log=print) -> Path:
    local, out = Path(local), Path(out)
    src = sqlite3.connect(f"file:{local}?mode=ro", uri=True)
    check_production(src)  # fixture rows in the input fail the build, they are not silently dropped
    src.close()
    tmp = out.with_suffix(".building.gpkg")
    con = gpkg.open_store(tmp, fresh=True)
    con.execute("ATTACH DATABASE ? AS l", (str(local),))
    ok = "SELECT source_id FROM l.sources WHERE redistributable = 1 AND licence NOT LIKE 'NHVR%' AND source_id NOT LIKE 'nhvr%'"
    con.execute(f"INSERT INTO sources SELECT * FROM l.sources WHERE source_id IN ({ok})")
    for t in TABLES:
        cols = [r[1] for r in con.execute(f"PRAGMA main.table_info({t})")]
        cl = ",".join(cols)
        con.execute(f"INSERT INTO main.{t} ({cl}) SELECT {cl} FROM l.{t} WHERE source_id IN ({ok}) AND fixture = 0")
    con.execute(f"INSERT INTO osm_ways SELECT * FROM l.osm_ways WHERE source_id IN ({ok})")
    con.commit()
    con.execute("DETACH DATABASE l")
    validate_public(con)
    gpkg.finish_store(con)
    con.commit()
    con.execute("VACUUM")
    con.close()
    if out.exists():
        out.unlink()
    tmp.rename(out)
    log(f"public store: {out} ({out.stat().st_size / 1e6:.1f} MB)")
    return out


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v is not None or k == "value"}


def export_json(public_store: Path, out_dir: Path, log=print) -> Path:
    con = sqlite3.connect(f"file:{public_store}?mode=ro", uri=True)
    validate_public(con)
    sources = {}
    for r in con.execute("SELECT source_id, name, publisher, licence, licence_url, attribution, retrieved_at, "
                         "data_timestamp, url FROM sources ORDER BY source_id"):
        sources[r[0]] = _clean({"name": r[1], "publisher": r[2], "licence": r[3], "licenceUrl": r[4],
                                "attribution": r[5], "retrievedAt": r[6], "dataTimestamp": r[7], "url": r[8]})
    ways: dict[str, dict] = {}
    unmatched = []
    for (rid, wid, ver, kind, ag, value, unit, raw, tag, variant, direction, applies, cond, sid, conf, mm,
         geom, name) in con.execute(
            "SELECT id, osm_way_id, osm_way_version, kind, axle_group, value, raw_unit, raw_value, raw_tag, variant, "
            "direction, applies_to, condition, source_id, confidence, match_method, geom, source_feature_id "
            "FROM restrictions ORDER BY osm_way_id, kind, id"):
        row = _clean({"id": rid, "kind": kind, "value": value, "rawValue": raw, "rawTag": tag, "rawUnit": unit,
                      "axleGroup": ag, "direction": direction, "appliesTo": applies, "variant": variant,
                      "condition": cond, "source": sid, "confidence": conf, "matchMethod": mm,
                      "osmWayVersion": ver})
        if wid is None:
            pts = gpkg.blob_coords(geom)
            if pts:
                row["lon"], row["lat"] = round(pts[0][0], 6), round(pts[0][1], 6)
            row["name"] = name
            for k in ("rawTag", "osmWayVersion", "matchMethod"):
                row.pop(k, None)
            unmatched.append(row)
            continue
        ways.setdefault(str(wid), {"r": [], "under": []})["r"].append(row)
    for road, struct_, sref, other, status, sid, conf, method in con.execute(
            "SELECT road_way_id, structure_way_id, structure_ref, other_way_id, status, source_id, confidence, method "
            "FROM passes_under ORDER BY road_way_id, other_way_id"):
        e = {"structure": struct_ if struct_ is not None else sref, "status": status, "source": sid,
             "confidence": conf, "method": method}
        if other is not None and struct_ is None:
            e["otherWay"] = other
        ways.setdefault(str(road), {"r": [], "under": []})["under"].append(e)
    con.close()
    doc = {"format": "truck-maps.store.v1",
           "generatedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
           "bbox": list(SEQ_BBOX), "sources": sources, "loadedNetworks": [], "ways": ways, "unmatched": unmatched}
    out_dir.mkdir(parents=True, exist_ok=True)
    js = out_dir / "restrictions-seq.v1.json"
    body = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    js.write_bytes(body)
    with gzip.open(out_dir / "restrictions-seq.v1.json.gz", "wb", compresslevel=9) as g:
        g.write(body)
    (out_dir / "ATTRIBUTION.md").write_text(attribution_md(sources), encoding="utf-8")
    log(f"JSON export: {js} ({len(body) / 1e6:.2f} MB, gz {(out_dir / 'restrictions-seq.v1.json.gz').stat().st_size / 1e6:.2f} MB, "
        f"{len(ways)} ways, {len(unmatched)} unmatched)")
    return js


def attribution_md(sources: dict) -> str:
    L = ["# Data attribution (Truck Maps restriction store)", "",
         "The restriction data in `restrictions-seq.v1.json(.gz)` is a derived database of OpenStreetMap and "
         "is made available under the Open Database License (ODbL) 1.0 "
         "(https://opendatacommons.org/licenses/odbl/1-0/). The `.json.gz` file is the full derived database; the "
         "pipeline that builds it is in `pipeline/` of the Truck Maps repository.", "",
         "Sources:", ""]
    seen = set()
    for s in sources.values():
        key = (s["name"], s.get("attribution"))
        if key in seen:
            continue
        seen.add(key)
        L.append(f"- **{s['name']}** ({s['licence']}{', ' + s['licenceUrl'] if s.get('licenceUrl') else ''}): "
                 f"{s.get('attribution', '')}. Retrieved {s['retrievedAt'][:10]}.")
    L += ["", "TMR, Brisbane City Council and Queensland Rail data are used under Creative Commons Attribution "
              "licences; their publishers do not endorse this app. No NHVR data is included.", "",
          "Limits here are as published or as mapped by OSM contributors and can be wrong or out of date. A road with "
          "no limit in this data is UNKNOWN, not safe. Always obey signs.", ""]
    return "\n".join(L)


def publish(out_dir: Path, publish_to: Path, log=print):
    publish_to.mkdir(parents=True, exist_ok=True)
    for n in ("restrictions-seq.v1.json", "restrictions-seq.v1.json.gz", "ATTRIBUTION.md"):
        shutil.copy2(out_dir / n, publish_to / n)
    log(f"published to {publish_to}")
