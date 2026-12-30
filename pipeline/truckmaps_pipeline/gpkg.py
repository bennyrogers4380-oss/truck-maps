"""Minimal GeoPackage (OGC 12-128r18) writer on plain sqlite3: no GDAL needed, streams rows to disk.

Geometries are EPSG:4326 LINESTRING / POINT, stored as GeoPackage binary (GP header + little-endian WKB).
"""
from __future__ import annotations

import sqlite3
import struct
from pathlib import Path

SRS_WGS84 = 4326

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS sources (
  source_id TEXT PRIMARY KEY, name TEXT NOT NULL, publisher TEXT, url TEXT, licence TEXT NOT NULL,
  licence_url TEXT, attribution TEXT, redistributable INTEGER NOT NULL DEFAULT 0, retrieved_at TEXT NOT NULL,
  data_timestamp TEXT, file_sha256 TEXT, notes TEXT
);
CREATE TABLE IF NOT EXISTS restrictions (
  id TEXT PRIMARY KEY, osm_way_id INTEGER, osm_way_version INTEGER, kind TEXT NOT NULL, axle_group TEXT,
  value REAL, raw_unit TEXT, raw_value TEXT, raw_tag TEXT, variant TEXT, direction TEXT NOT NULL DEFAULT 'both',
  applies_to TEXT NOT NULL DEFAULT 'all', condition TEXT, valid_from TEXT, valid_to TEXT,
  source_id TEXT NOT NULL REFERENCES sources(source_id), licence TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  confidence TEXT NOT NULL, match_method TEXT, source_feature_id TEXT, fixture INTEGER NOT NULL DEFAULT 0,
  geom BLOB
);
CREATE INDEX IF NOT EXISTS restrictions_way ON restrictions(osm_way_id);
CREATE TABLE IF NOT EXISTS passes_under (
  fid INTEGER PRIMARY KEY AUTOINCREMENT, road_way_id INTEGER NOT NULL, structure_way_id INTEGER,
  structure_ref TEXT, other_way_id INTEGER, method TEXT NOT NULL, status TEXT NOT NULL, reason TEXT,
  source_id TEXT NOT NULL REFERENCES sources(source_id), licence TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  confidence TEXT NOT NULL, fixture INTEGER NOT NULL DEFAULT 0, geom BLOB
);
CREATE INDEX IF NOT EXISTS passes_under_road ON passes_under(road_way_id);
CREATE INDEX IF NOT EXISTS passes_under_structure ON passes_under(structure_way_id);
CREATE TABLE IF NOT EXISTS networks (
  fid INTEGER PRIMARY KEY AUTOINCREMENT, osm_way_id INTEGER, network_id TEXT, network_name TEXT,
  vehicle_class TEXT, source_feature_id TEXT, source_id TEXT NOT NULL REFERENCES sources(source_id),
  licence TEXT NOT NULL, retrieved_at TEXT NOT NULL, confidence TEXT NOT NULL, match_method TEXT,
  access_code TEXT, description TEXT, fixture INTEGER NOT NULL DEFAULT 0, geom BLOB
);
CREATE TABLE IF NOT EXISTS osm_ways (
  osm_way_id INTEGER PRIMARY KEY, osm_version INTEGER, highway TEXT, railway TEXT, bridge TEXT, tunnel TEXT,
  layer_raw TEXT, layer INTEGER, name TEXT, ref TEXT, truck_usable INTEGER NOT NULL DEFAULT 0,
  source_id TEXT NOT NULL, geom BLOB
);
"""

# (table, geometry column, geometry type, description)
FEATURE_TABLES = [
    ("restrictions", "geom", "GEOMETRY", "One row per limit value (SCHEMA.md v1)"),
    ("passes_under", "geom", "POINT", "Road driven under a structure; geom = crossing point"),
    ("networks", "geom", "GEOMETRY", "Heavy vehicle network rows (guidance only)"),
    ("osm_ways", "geom", "LINESTRING", "OSM bridge ways and ways referenced by the store"),
]
ATTRIBUTE_TABLES = [("sources", "One row per source download")]


def open_store(path: Path, fresh: bool = True) -> sqlite3.Connection:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if fresh and path.exists():
        path.unlink()
    con = sqlite3.connect(str(path))
    con.execute("PRAGMA application_id = 1196444487")  # 'GPKG'
    con.execute("PRAGMA user_version = 10400")
    con.execute("PRAGMA journal_mode = OFF")
    con.execute("PRAGMA synchronous = OFF")
    con.execute("PRAGMA cache_size = -16000")  # 16 MB page cache: the laptop is short of RAM
    con.executescript("""
    CREATE TABLE IF NOT EXISTS gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY,
      organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL,
      description TEXT);
    CREATE TABLE IF NOT EXISTS gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL,
      identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT
      (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE,
      srs_id INTEGER);
    CREATE TABLE IF NOT EXISTS gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL,
      geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
      CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));
    """)
    con.executemany("INSERT OR IGNORE INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)", [
        ("Undefined cartesian SRS", -1, "NONE", -1, "undefined", None),
        ("Undefined geographic SRS", 0, "NONE", 0, "undefined", None),
        ("WGS 84 geodetic", 4326, "EPSG", 4326,
         'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],'
         'AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",'
         '0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]', "longitude/latitude"),
    ])
    con.executescript(SCHEMA_SQL)
    for t, col, gtype, desc in FEATURE_TABLES:
        con.execute("INSERT OR IGNORE INTO gpkg_contents (table_name,data_type,identifier,description,srs_id) "
                    "VALUES (?,?,?,?,?)", (t, "features", t, desc, SRS_WGS84))
        con.execute("INSERT OR IGNORE INTO gpkg_geometry_columns VALUES (?,?,?,?,0,0)", (t, col, gtype, SRS_WGS84))
    for t, desc in ATTRIBUTE_TABLES:
        con.execute("INSERT OR IGNORE INTO gpkg_contents (table_name,data_type,identifier,description) "
                    "VALUES (?,?,?,?)", (t, "attributes", t, desc))
    con.commit()
    return con


def finish_store(con: sqlite3.Connection):
    """Set the bounding boxes in gpkg_contents and commit."""
    for t, *_ in FEATURE_TABLES:
        con.execute("UPDATE gpkg_contents SET min_x=151.8, min_y=-28.4, max_x=153.6, max_y=-26.0 WHERE table_name=?",
                    (t,))
    con.commit()


def _header(env: tuple[float, float, float, float] | None) -> bytes:
    if env is None:
        return b"GP" + bytes([0, 0b00000001]) + struct.pack("<i", SRS_WGS84)
    return b"GP" + bytes([0, 0b00000011]) + struct.pack("<i", SRS_WGS84) + struct.pack("<4d", *env)


def point_blob(lon: float, lat: float) -> bytes:
    return _header(None) + struct.pack("<BIdd", 1, 1, lon, lat)


def line_blob(coords: list[tuple[float, float]]) -> bytes:
    xs = [c[0] for c in coords]
    ys = [c[1] for c in coords]
    env = (min(xs), max(xs), min(ys), max(ys))
    body = struct.pack("<BII", 1, 2, len(coords)) + b"".join(struct.pack("<dd", x, y) for x, y in coords)
    return _header(env) + body


def multiline_blob(lines: list[list[tuple[float, float]]]) -> bytes:
    xs = [c[0] for ln in lines for c in ln]
    ys = [c[1] for ln in lines for c in ln]
    env = (min(xs), max(xs), min(ys), max(ys))
    body = struct.pack("<BII", 1, 5, len(lines))
    for ln in lines:
        body += struct.pack("<BII", 1, 2, len(ln)) + b"".join(struct.pack("<dd", x, y) for x, y in ln)
    return _header(env) + body


def blob_coords(blob: bytes | None) -> list[tuple[float, float]]:
    """Decode a POINT / LINESTRING / MULTILINESTRING blob back to a flat coordinate list (for tests/matching)."""
    if not blob:
        return []
    flags = blob[3]
    env = (flags >> 1) & 0b111
    off = 8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]
    wkb = blob[off:]

    def read(buf, pos):
        _, gtype = struct.unpack_from("<BI", buf, pos)
        pos += 5
        if gtype == 1:
            x, y = struct.unpack_from("<dd", buf, pos)
            return [(x, y)], pos + 16
        if gtype == 2:
            (n,) = struct.unpack_from("<I", buf, pos)
            pos += 4
            pts = [struct.unpack_from("<dd", buf, pos + 16 * i) for i in range(n)]
            return pts, pos + 16 * n
        if gtype in (4, 5, 6):
            (n,) = struct.unpack_from("<I", buf, pos)
            pos += 4
            out = []
            for _ in range(n):
                pts, pos = read(buf, pos)
                out += pts
            return out, pos
        raise ValueError(f"unsupported WKB type {gtype}")

    return read(wkb, 0)[0]
