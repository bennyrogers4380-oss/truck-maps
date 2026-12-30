"""Build the local store (all sources) from the downloaded files."""
from __future__ import annotations

import datetime as dt
import re
from collections import defaultdict
from pathlib import Path

from . import gpkg, other_load
from .osm_load import SEQ_BBOX, file_sha256, load_osm


class BuildError(RuntimeError):
    pass


def osm_source_row(osm_dir: Path, pbf: Path) -> dict:
    txt = (osm_dir / "SOURCE.txt").read_text(encoding="utf-8") if (osm_dir / "SOURCE.txt").exists() else ""
    ts = re.search(r"osmosis_replication_timestamp[^:]*:\s*(\S+)", txt)
    day = re.search(r"Download date:\s*(\d{4}-\d{2}-\d{2})", txt)
    day = day.group(1) if day else dt.date.today().isoformat()
    return {
        "source_id": f"osm-geofabrik-qld-{day}", "name": "OpenStreetMap", "publisher": "OpenStreetMap contributors (Geofabrik extract)",
        "url": "https://download.geofabrik.de/australia-oceania/australia/queensland-latest.osm.pbf",
        "licence": "ODbL-1.0", "licence_url": "https://opendatacommons.org/licenses/odbl/1-0/",
        "attribution": "© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)", "redistributable": 1,
        "retrieved_at": day, "data_timestamp": ts.group(1) if ts else None, "file_sha256": file_sha256(pbf),
        "notes": f"SEQ clip {pbf.name}; ways kept only if at least one node is inside bbox {SEQ_BBOX}",
    }


def build_local(data_dir: Path, out: Path | None = None, log=print) -> Path:
    data_dir = Path(data_dir)
    out = out or data_dir / "store" / "restrictions-local.gpkg"
    tmp = out.with_suffix(".building.gpkg")
    con = gpkg.open_store(tmp, fresh=True)
    stats = defaultdict(int)

    osm_dir = data_dir / "osm"
    pbf = osm_dir / "seq-latest.osm.pbf"
    if not pbf.exists():
        raise BuildError(f"missing {pbf}")
    osm_src = osm_source_row(osm_dir, pbf)
    other_load.insert_source(con, osm_src)

    srcs = {}
    for d in sorted((data_dir / "sources").glob("*")):
        s = other_load.manifest_source(d)
        if s:
            srcs[s["source_id"].rsplit("-", 3)[0]] = s
            other_load.insert_source(con, s)
    log(f"sources: OSM + {sorted(srcs)}")

    feats = []
    cl = None
    if "tmr-structure-clearances" in srcs:
        feats = other_load.tmr_clearance_features(srcs["tmr-structure-clearances"])
        cl = other_load.clearance_grid(feats)
    res = load_osm(con, pbf, osm_src, out.parent / "nodes.idx.tmp", clearance_lines=cl, log=log)
    import gc
    gc.collect()
    for p in out.parent.glob("nodes.idx.tmp*"):
        try:
            p.unlink()
        except PermissionError:
            pass
    for k, v in res["stats"].items():
        stats[f"osm_{k}"] = v
    crossings = other_load._crossings_index(con)
    if feats:
        other_load.write_tmr_clearances(con, srcs["tmr-structure-clearances"], feats, res["clearance_matches"], stats,
                                        crossings)
    for key, label in (("bcc-road-restrictions", "bcc"), ("qr-low-clearance", "qr")):
        if key in srcs:
            other_load.write_point_clearances(con, srcs[key], label, crossings, res["road_names"], stats)
    if "tmr-spv-structure-restrictions" in srcs:
        other_load.write_spv(con, srcs["tmr-spv-structure-restrictions"], res["structure_refs"], stats)
    if "qspatial-hv-routes" in srcs:
        other_load.write_qspatial_networks(con, srcs["qspatial-hv-routes"], stats)
    nhvr_dir = data_dir / "nhvr"
    if nhvr_dir.exists():
        day = dt.datetime.fromtimestamp(min(p.stat().st_mtime for p in nhvr_dir.glob("*.gpkg")), dt.timezone.utc) \
            .date().isoformat() if list(nhvr_dir.glob("*.gpkg")) else None
        if day:
            other_load.load_nhvr(con, nhvr_dir, day, stats, log=log)
    check_production(con)
    gpkg.finish_store(con)
    con.execute("CREATE TABLE IF NOT EXISTS build_info (key TEXT PRIMARY KEY, value TEXT)")
    con.executemany("INSERT OR REPLACE INTO build_info VALUES (?,?)",
                    [("built_at", dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()),
                     ("bbox", ",".join(map(str, SEQ_BBOX)))] + [(f"stat_{k}", str(v)) for k, v in stats.items()])
    con.commit()
    con.close()
    if out.exists():
        out.unlink()
    tmp.rename(out)
    log(f"local store: {out} ({out.stat().st_size / 1e6:.1f} MB)")
    log(f"stats: {dict(stats)}")
    return out


def check_production(con):
    """SPEC safety 6: a production build must not contain fixture rows; every row needs provenance."""
    for t in ("restrictions", "passes_under", "networks"):
        n = con.execute(f"SELECT COUNT(*) FROM {t} WHERE fixture = 1").fetchone()[0]
        if n:
            raise BuildError(f"production build contains {n} fixture rows in {t}")
        n = con.execute(f"SELECT COUNT(*) FROM {t} WHERE source_id IS NULL OR licence IS NULL OR retrieved_at IS NULL "
                        f"OR confidence IS NULL OR source_id NOT IN (SELECT source_id FROM sources)").fetchone()[0]
        if n:
            raise BuildError(f"{n} rows in {t} lack provenance (source, licence, retrieved_at, confidence)")
