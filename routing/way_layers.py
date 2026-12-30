"""Write data/local/valhalla/way_layers.json: OSM way id -> raw `layer` tag, for highway ways that have one.

Valhalla 3.9.3 does not store or return the OSM `layer` tag, so truck_route.py joins it by way id from this
file, built from the SAME extract as the tiles (build_tiles.py runs this). Values are kept as the raw tag
string; truck_route.py turns plain integers into ints and leaves anything else as the raw string.

Usage:  .venv\\Scripts\\python way_layers.py PBF OUT_JSON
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


if __name__ == "__main__":
    n = build(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
    print(f"[layers] {n} highway ways with a layer tag")
