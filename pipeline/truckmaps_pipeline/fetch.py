"""Download the CC BY sources that need no login (DATA_SOURCES.md 3, 4, 6) into data/local/sources/.

Each source gets a folder data/local/sources/<key>/ with the raw files and MANIFEST.json (urls, retrieved_at,
sha256). Nothing here is committed: data/local/ is gitignored. No accounts, keys or terms acceptance are used.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

SEQ_BBOX = (151.8, -28.4, 153.6, -26.0)  # lon/lat, same box as the OSM clip
UA = "truck-maps-pipeline/0.1 (open data fetch)"

ARCGIS_SRI = "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/StateRoadInformation/MapServer"
ARCGIS_HVR = ("https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/"
              "HeavyVehicleRoutesAndRestrictions/MapServer")
BCC = "https://data.brisbane.qld.gov.au/api/explore/v2.1/catalog/datasets/{ds}/exports/geojson"
PUBS = "https://www.publications.qld.gov.au/dataset"

# key -> description of what to fetch. Licence facts come from DATA_SOURCES.md (checked 2026-12-30).
SOURCES = {
    "tmr-structure-clearances": {
        "name": "TMR Structure clearances - Queensland", "publisher": "Queensland Department of Transport and Main Roads",
        "licence": "CC-BY-3.0-AU", "licence_url": "https://creativecommons.org/licenses/by/3.0/au/",
        "attribution": "Contains data © State of Queensland (Department of Transport and Main Roads), CC BY 3.0 AU",
        "redistributable": 1,
        "notes": "Live ArcGIS REST layers 21-24 of StateRoadInformation (dataset structure-clearances-queensland, "
                 "CC BY 3.0 AU); REST service itself states no licence, the dataset's licence is assumed.",
        "arcgis": [(ARCGIS_SRI, 21), (ARCGIS_SRI, 22), (ARCGIS_SRI, 23), (ARCGIS_SRI, 24)],
    },
    "bcc-road-restrictions": {
        "name": "Brisbane City Council road height restrictions", "publisher": "Brisbane City Council",
        "licence": "CC-BY-4.0", "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "attribution": "© Brisbane City Council 2021, CC BY 4.0", "redistributable": 1,
        "files": [("road-restrictions.geojson", BCC.format(ds="road-restrictions"))],
    },
    "qr-low-clearance": {
        "name": "Queensland Rail low clearance rail bridges (via Brisbane City Council)",
        "publisher": "Brisbane City Council / Queensland Rail",
        "licence": "CC-BY-4.0", "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "attribution": "© Brisbane City Council 2026 © Queensland Rail 2026, CC BY 4.0", "redistributable": 1,
        "files": [("road-restrictions-qr.geojson", BCC.format(ds="road-restrictions-qr"))],
    },
    "tmr-spv-structure-restrictions": {
        "name": "TMR bridge and culvert restrictions, special purpose vehicles cat 1 and 2 (TMA/IAP)",
        "publisher": "Queensland Department of Transport and Main Roads",
        "licence": "CC-BY-4.0", "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "attribution": "© State of Queensland (Department of Transport and Main Roads), CC BY 4.0",
        "redistributable": 1,
        "notes": "Special purpose vehicles ONLY; travel conditions, not load ratings.",
        "files": [
            ("spv_cat1.kmz", PUBS + "/8286aec2-1923-4cb2-98e6-0b42a0c9ddf2/resource/84fa6633-56d5-4443-b3d6-7f542af5d42a"
                                    "/download/structurerestrictions_tmaiapspv1_20260424.kmz"),
            ("spv_cat2.kmz", PUBS + "/c07a63a8-01b3-4bb0-b484-846270d145ca/resource/b39f67fc-95d5-449c-91a1-3f9473aede52"
                                    "/download/structurerestrictions_tmaiapspv2_20260424.kmz"),
        ],
    },
    "qspatial-hv-routes": {
        "name": "TMR Heavy vehicle routes and restrictions (QSpatial live REST)",
        "publisher": "Queensland Department of Transport and Main Roads",
        "licence": "CC-BY-3.0-AU", "licence_url": "https://creativecommons.org/licenses/by/3.0/au/",
        "attribution": "Contains data © State of Queensland (Department of Transport and Main Roads), CC BY 3.0 AU",
        "redistributable": 1,
        "notes": "Layers 26 P2B restriction, 28 P2B route, 44/46 critical roads (oversize), 48/50 major roads, "
                 "52 critical area. Network guidance only; REST licence assumed from the open data product.",
        "arcgis": [(ARCGIS_HVR, n) for n in (26, 28, 44, 46, 48, 50, 52)],
    },
}


def _get(url: str, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))
    raise RuntimeError("unreachable")


def _arcgis_layer(base: str, layer: int, out: Path) -> dict:
    """Page through an ArcGIS layer (max 2000 per request) inside the SEQ box; writes one GeoJSON file."""
    env = ",".join(str(v) for v in SEQ_BBOX)
    feats, offset, pages = [], 0, 0
    while True:
        q = {"where": "1=1", "outFields": "*", "f": "geojson", "outSR": "4326", "geometry": env,
             "geometryType": "esriGeometryEnvelope", "inSR": "4326", "spatialRel": "esriSpatialRelIntersects",
             "resultOffset": str(offset), "resultRecordCount": "2000", "orderByFields": "objectid"}
        url = f"{base}/{layer}/query?" + urllib.parse.urlencode(q)
        data = json.loads(_get(url))
        if "error" in data:
            raise RuntimeError(f"{base}/{layer}: {data['error']}")
        page = data.get("features", [])
        feats += page
        pages += 1
        if not page or not (data.get("exceededTransferLimit") or data.get("properties", {}).get("exceededTransferLimit")):
            break
        offset += len(page)
    meta = json.loads(_get(f"{base}/{layer}?f=json"))
    body = json.dumps({"type": "FeatureCollection", "features": feats}).encode()
    out.write_bytes(body)
    edit = (meta.get("editingInfo") or {}).get("lastEditDate")
    return {"url": f"{base}/{layer}/query", "layer": layer, "layer_name": meta.get("name"), "features": len(feats),
            "pages": pages, "sha256": hashlib.sha256(body).hexdigest(), "file": out.name,
            "layer_last_edit": dt.datetime.fromtimestamp(edit / 1000, dt.timezone.utc).isoformat() if edit else None}


def fetch_all(data_dir: Path, keys: list[str] | None = None) -> None:
    root = Path(data_dir) / "sources"
    for key, spec in SOURCES.items():
        if keys and key not in keys:
            continue
        d = root / key
        d.mkdir(parents=True, exist_ok=True)
        retrieved = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
        files = []
        for base, layer in spec.get("arcgis", []):
            files.append(_arcgis_layer(base, layer, d / f"layer{layer}.geojson"))
            print(f"  {key} layer {layer}: {files[-1]['features']} features")
        for name, url in spec.get("files", []):
            body = _get(url)
            (d / name).write_bytes(body)
            files.append({"url": url, "file": name, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
            print(f"  {key} {name}: {len(body)} bytes")
        manifest = {k: v for k, v in spec.items() if k not in ("arcgis", "files")}
        manifest.update({"key": key, "retrieved_at": retrieved, "files": files})
        (d / "MANIFEST.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
