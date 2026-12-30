"""Build Valhalla routing tiles for South East Queensland (reproducible).

Steps:
  1. (re)write routing/valhalla.json from make_config.py
  2. valhalla_build_admins  -> data/local/valhalla/admin.sqlite  (country/state polygons: gives Australia
     left-hand driving and country access defaults)
  3. valhalla_build_tiles   -> data/local/valhalla/tiles/
  4. way_layers.py          -> data/local/valhalla/way_layers.json (OSM `layer` per way id; Valhalla
     does not keep that tag)

Input defaults to the SEQ extract kept by the Data and Research pipeline:
  data/local/osm/seq-latest.osm.pbf
If that is missing, make one with clip_seq.py (see README.md).

Usage:
  .venv\\Scripts\\python build_tiles.py [--pbf PATH] [--admin-pbf PATH] [--skip-admins]

Nothing written by this script is committed (data/local/ is gitignored).
"""
import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import valhalla

import make_config
import way_layers

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
DATA = REPO / "data" / "local" / "valhalla"
DEFAULT_PBF = REPO / "data" / "local" / "osm" / "seq-latest.osm.pbf"

BIN = Path(valhalla.__file__).parent / "bin"
LIBS = Path(valhalla.__file__).parent.parent / "pyvalhalla.libs"


def run(exe: str, *args: str) -> None:
    env = dict(os.environ)
    env["PATH"] = str(LIBS) + os.pathsep + env.get("PATH", "")
    cmd = [str(BIN / (exe + (".exe" if os.name == "nt" else "")))] + list(args)
    print("[build] " + " ".join(cmd), flush=True)
    t0 = time.time()
    # cwd = routing/ so the relative paths in valhalla.json resolve
    subprocess.run(cmd, cwd=HERE, env=env, check=True)
    print(f"[build] {exe} done in {time.time() - t0:.0f}s", flush=True)


def _source_info(pbf: Path) -> str:
    """OSM data date: from the clip sidecar if there is one, else the extract's own header."""
    side = Path(str(pbf) + ".source.txt")
    if side.exists():
        return side.read_text(encoding="utf-8")
    import osmium
    rd = osmium.io.Reader(str(pbf), osmium.osm.NOTHING)
    ts = rd.header().get("osmosis_replication_timestamp", "unknown")
    rd.close()
    return f"source_osm_timestamp {ts}\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pbf", type=Path, default=DEFAULT_PBF, help="OSM extract to build from (SEQ only)")
    ap.add_argument("--admin-pbf", type=Path, default=None,
                    help="extract for admin polygons (default: same as --pbf)")
    ap.add_argument("--skip-admins", action="store_true", help="reuse an existing admin.sqlite")
    a = ap.parse_args()

    pbf = a.pbf.resolve()
    if not pbf.exists():
        print(f"[build] missing {pbf}. Run clip_seq.py first or pass --pbf.", file=sys.stderr)
        return 2
    if pbf.stat().st_size > 400 * 1024 * 1024:
        print("[build] refusing: extract is over 400 MB; build tiles for SEQ only (laptop RAM).",
              file=sys.stderr)
        return 2

    (HERE / "valhalla.json").write_text(
        __import__("json").dumps(make_config.build_config(), indent=2) + "\n", encoding="utf-8")
    DATA.mkdir(parents=True, exist_ok=True)

    if not a.skip_admins:
        admin_db = DATA / "admin.sqlite"
        if admin_db.exists():
            admin_db.unlink()
        run("valhalla_build_admins", "-c", "valhalla.json", str((a.admin_pbf or pbf).resolve()))

    tiles = DATA / "tiles"
    if tiles.exists():
        shutil.rmtree(tiles)  # tiles are fully regenerated; this folder is ours (data/local/valhalla/tiles)
    tiles.mkdir(parents=True)
    run("valhalla_build_tiles", "-c", "valhalla.json", "-j", "2", str(pbf))

    n = way_layers.build(pbf, DATA / "way_layers.json")
    print(f"[build] {n} highway ways with a layer tag", flush=True)
    n = way_layers.build_oneway(pbf, DATA / "way_oneway.json")
    print(f"[build] {n} highway ways with a oneway tag (or implied)", flush=True)

    # record what was built from (local only)
    (DATA / "BUILD_INFO.txt").write_text(
        f"built {time.strftime('%Y-%m-%d %H:%M:%S %z')}\npbf {pbf.name}\npbf_bytes {pbf.stat().st_size}\n"
        f"pbf_mtime {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(pbf.stat().st_mtime))}\n"
        f"pyvalhalla {valhalla.__version__}\n" + _source_info(pbf), encoding="utf-8")
    print("[build] OK:", tiles)
    return 0


if __name__ == "__main__":
    sys.exit(main())
