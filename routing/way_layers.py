"""Write data/local/valhalla/way_layers.json: OSM way id -> raw `layer` tag, for highway ways that have one.

Valhalla 3.9.3 does not store or return the OSM `layer` tag, so truck_route.py joins it by way id from this
file, built from the SAME extract as the tiles (build_tiles.py runs this). Values are kept as the raw tag
string; truck_route.py turns plain integers into ints and leaves anything else as the raw string.

Usage:  .venv\\Scripts\\python way_layers.py PBF OUT_JSON [ONEWAY_OUT_JSON]
"""
import json
import sys
from pathlib import Path

import osmium


def build(pbf: Path, out: Path) -> int:
    layers = {}
    fp = osmium.FileProcessor(str(pbf), osmium.osm.WAY).with_filter(osmium.filter.KeyFilter("layer"))
    for w in fp:
        if "highway" in w.tags:
            layers[str(w.id)] = w.tags["layer"]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"source_pbf": pbf.name, "tag": "layer", "ways": layers}), encoding="utf-8")
    return len(layers)


def build_oneway(pbf: Path, out: Path) -> int:
    """data/local/valhalla/way_oneway.json: OSM way id -> raw `oneway` tag for highway ways, plus implied one-ways.

    Valhalla returns access per travel mode, not the tag, so the check engine could not run its own one-way check
    (SPEC routing logic 3: check independently). Raw values are kept; "implied" marks ways OSM treats as one-way
    without a tag (junction=roundabout, highway=motorway). A way missing from the file has no oneway tag.
    """
    ways = {}
    for w in osmium.FileProcessor(str(pbf), osmium.osm.WAY):
        if "highway" not in w.tags:
            continue
        if "oneway" in w.tags:
            ways[str(w.id)] = w.tags["oneway"]
        elif w.tags.get("junction") in ("roundabout", "circular") or w.tags.get("highway") == "motorway":
            ways[str(w.id)] = "implied"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"source_pbf": pbf.name, "tag": "oneway", "ways": ways}), encoding="utf-8")
    return len(ways)


if __name__ == "__main__":
    n = build(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
    print(f"[layers] {n} highway ways with a layer tag")
    if len(sys.argv) > 3:
        n = build_oneway(Path(sys.argv[1]).resolve(), Path(sys.argv[3]).resolve())
        print(f"[oneway] {n} highway ways with a oneway tag (or implied)")
