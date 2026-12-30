"""Write routing/valhalla.json: pyvalhalla's default config plus the Truck Maps overrides.

Paths in the written file are relative to the routing/ folder. Valhalla's own executables are always run
with routing/ as the working directory (build_tiles.py does this), and truck_route.py turns them into
absolute paths before handing the config to the Python Actor.

Usage:  .venv\\Scripts\\python make_config.py
"""
import json
from pathlib import Path

import valhalla

HERE = Path(__file__).resolve().parent
DATA = "../data/local/valhalla"  # gitignored (data/local/)

# Kept small: the laptop has ~2 GB free RAM and SEQ is a small graph.
OVERRIDES = {
    "mjolnir": {
        "tile_dir": f"{DATA}/tiles",
        "tile_extract": "",  # we use the tile directory, not a tar
        "admin": f"{DATA}/admin.sqlite",
        "timezone": "",  # no tz db: we do not do time-dependent routing yet
        "traffic_extract": "",
        "landmarks": "",
        "transit_dir": "",
        "transit_feeds_dir": "",
        "concurrency": 2,  # low thread count on a shared laptop
        "max_cache_size": 268435456,  # 256 MB tile cache
        "include_construction": False,
        "include_platforms": False,
        "include_bicycle": False,  # trucks only: smaller tiles, less RAM
        "include_pedestrian": True,  # needed so locations snap sensibly near footpaths; cheap
    },
    "logging": {"type": "std_out", "long_request": 110.0, "color": False},
    "thor": {"extended_search": False},
    "service_limits": {
        "max_alternates": 3,
        "truck": {"max_distance": 1000000.0, "max_locations": 20,
                  "max_matrix_distance": 200000.0, "max_matrix_location_pairs": 2500},
    },
}


def deep_update(base: dict, upd: dict) -> dict:
    for k, v in upd.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            deep_update(base[k], v)
        else:
            base[k] = v
    return base


def build_config() -> dict:
    cfg = valhalla.get_config(tile_extract="", tile_dir="")
    return deep_update(cfg, OVERRIDES)


if __name__ == "__main__":
    out = HERE / "valhalla.json"
    out.write_text(json.dumps(build_config(), indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}")
