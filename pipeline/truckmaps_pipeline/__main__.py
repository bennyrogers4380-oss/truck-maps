"""CLI: python -m truckmaps_pipeline {fetch,build,all} --data-dir truck-maps/data/local [--publish-to DIR]

fetch   download the no-login CC BY sources into DATA/sources/
build   local store (+ NHVR if DATA/nhvr/*.gpkg exist), coverage reports, public store, JSON export
all     fetch then build
"""
import argparse
import shutil
import sys
from pathlib import Path

from . import coverage, fetch, public
from .build import build_local

REPO = Path(__file__).resolve().parents[2]


def free_ram_mb():
    try:
        import ctypes

        class MS(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
        m = MS()
        m.dwLength = ctypes.sizeof(MS)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
        return m.ullAvailPhys // (1 << 20)
    except Exception:
        return None


def main(argv=None):
    ap = argparse.ArgumentParser(prog="truckmaps_pipeline")
    ap.add_argument("cmd", choices=["fetch", "build", "all"])
    ap.add_argument("--data-dir", type=Path, default=REPO / "data" / "local")
    ap.add_argument("--publish-to", type=Path, default=None, help="copy JSON + ATTRIBUTION.md here")
    ap.add_argument("--coverage-copy", type=Path, default=REPO / "pipeline" / "COVERAGE.md",
                    help="numbers-only coverage copy (committed)")
    ap.add_argument("--min-free-mb", type=int, default=300)
    a = ap.parse_args(argv)
    if a.cmd in ("fetch", "all"):
        fetch.fetch_all(a.data_dir)
    if a.cmd in ("build", "all"):
        free = free_ram_mb()
        if free is not None and free < a.min_free_mb:
            print(f"only {free} MB RAM free (< {a.min_free_mb}); wait and retry", file=sys.stderr)
            return 2
        store = a.data_dir / "store"
        local = build_local(a.data_dir)
        coverage.write_reports(local, store / "COVERAGE.md", a.coverage_copy)
        print(f"coverage: {store / 'COVERAGE.md'} and {a.coverage_copy}")
        pub = public.build_public(local, store / "restrictions-public.gpkg")
        coverage.write_reports(pub, store / "COVERAGE-public.md", None)
        public.export_json(pub, store / "public")
        if a.publish_to:
            public.publish(store / "public", a.publish_to)
    return 0


if __name__ == "__main__":
    sys.exit(main())
