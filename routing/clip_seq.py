"""Fallback: clip a routing extract for South East Queensland from the Geofabrik Queensland extract.

The Data and Research pipeline owns the official SEQ extract (data/local/osm/seq-latest.osm.pbf). Use this
only when that file is not there yet. It keeps every highway way with at least one node inside the SEQ box,
all nodes those ways use (with their tags: barriers, signals, node maxheight), and turn-restriction
relations on kept ways. It is a routing extract, not a full map extract.

Usage:
  .venv\\Scripts\\python clip_seq.py [--src data/local/osm/source/queensland-latest.osm.pbf]
                                     [--out data/local/osm/seq-routing.osm.pbf]
"""
import argparse
import sys
import time
from pathlib import Path

import osmium

REPO = Path(__file__).resolve().parent.parent
# SEQ box (lon_min, lat_min, lon_max, lat_max): Toowoomba/Warwick west to the coast, Gympie/Noosa south to
# the NSW border. Same box as the PLAN's SEQ scope; change here and rebuild if the pipeline's box differs.
SEQ_BBOX = (151.80, -28.40, 153.65, -26.00)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=REPO / "data/local/osm/source/queensland-latest.osm.pbf")
    ap.add_argument("--out", type=Path, default=REPO / "data/local/osm/seq-routing.osm.pbf")
    a = ap.parse_args()
    lon0, lat0, lon1, lat1 = SEQ_BBOX
    t0 = time.time()

    # Pass 1: which highway ways touch the box (needs node locations; kept on disk-light sparse index)
    ways = osmium.index.IdSet()
    n = 0
    fp = osmium.FileProcessor(str(a.src), osmium.osm.NODE | osmium.osm.WAY).with_locations("sparse_mem_array")
    for o in fp:
        if not o.is_way() or "highway" not in o.tags:
            continue
        for nd in o.nodes:
            loc = nd.location
            if loc.valid() and lon0 <= loc.lon <= lon1 and lat0 <= loc.lat <= lat1:
                ways.set(o.id)
                n += 1
                break
    print(f"[clip] {n} highway ways in box ({time.time() - t0:.0f}s)", flush=True)

    # Pass 2: turn restrictions on kept ways
    rels = 0
    keep_rel = osmium.index.IdSet()
    for o in osmium.FileProcessor(str(a.src), osmium.osm.RELATION):
        if o.tags.get("type", "").startswith("restriction") and any(
                m.type == "w" and m.ref in ways for m in o.members):
            keep_rel.set(o.id)
            rels += 1
    print(f"[clip] {rels} restriction relations", flush=True)

    # Pass 3: write ways + relations, back-filling the nodes they use (tags kept)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = a.out.with_suffix(".tmp.pbf")
    if tmp.exists():
        tmp.unlink()
    with osmium.BackReferenceWriter(str(tmp), ref_src=str(a.src), overwrite=True, remove_tags=False) as w:
        for o in osmium.FileProcessor(str(a.src), osmium.osm.WAY | osmium.osm.RELATION):
            if (o.is_way() and o.id in ways) or (o.is_relation() and o.id in keep_rel):
                w.add(o)
    tmp.replace(a.out)
    rd = osmium.io.Reader(str(a.src), osmium.osm.NOTHING)
    ts = rd.header().get("osmosis_replication_timestamp", "unknown")
    rd.close()
    # provenance sidecar, read by build_tiles.py into BUILD_INFO.txt
    Path(str(a.out) + ".source.txt").write_text(
        f"source {a.src.name}\nsource_osm_timestamp {ts}\nbbox {SEQ_BBOX}\n", encoding="utf-8")
    print(f"[clip] wrote {a.out} ({a.out.stat().st_size / 1e6:.1f} MB, {time.time() - t0:.0f}s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
