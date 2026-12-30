"""Truck Maps routing wrapper: Valhalla truck-costing CANDIDATE routes with edge-level OSM detail.

Valhalla only supplies candidate routes. Nothing here is a safety check: every candidate must still be
checked against the restriction store by the check engine (SPEC routing logic item 3). The output says so
in "candidate_only" and "notice".

CLI:
  .venv\\Scripts\\python truck_route.py --from LAT,LON --to LAT,LON --height 4.3 --width 2.5 \\
      --length 19 --gross-mass 42.5 --axle-load 9 [--axle-count 6] [--hazmat] [--alternates 2] [--out FILE]

Local HTTP service (127.0.0.1 only; one request at a time):
  .venv\\Scripts\\python truck_route.py --serve [--port 8002]
  POST /route   JSON body: {"from": [lat, lon], "to": [lat, lon], "alternates": 2,
                            "vehicle": {"height_m": 4.3, "width_m": 2.5, "length_m": 19,
                                        "gross_mass_t": 42.5, "axle_load_t": 9, "axle_count": 6,
                                        "hazmat": false},
                 "exclude_locations": [[lat, lon] | {"lat", "lon", "heading", "bridge"}, ...]}  (optional; max 50)
  GET  /health

Output format: see EDGES.md.
"""
import argparse
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import valhalla

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
CONFIG = HERE / "valhalla.json"
BUILD_INFO = REPO / "data" / "local" / "valhalla" / "BUILD_INFO.txt"
WAY_LAYERS = REPO / "data" / "local" / "valhalla" / "way_layers.json"
WAY_ONEWAY = REPO / "data" / "local" / "valhalla" / "way_oneway.json"
FORMAT_VERSION = "truck-maps.candidates.v1"
NOTICE = ("Candidate routes from Valhalla truck costing only. Not a safety check: missing OSM tags may be "
          "treated as unrestricted. Every edge must be checked against the restriction store; until then "
          "the route is UNVERIFIED.")

# Vehicle profile field -> Valhalla truck costing option. All of these are REQUIRED: we never let Valhalla
# fall back to its built-in default truck (which is US-sized) without the caller knowing.
VEHICLE_FIELDS = {
    "height_m": "height",
    "width_m": "width",
    "length_m": "length",
    "gross_mass_t": "weight",
    "axle_load_t": "axle_load",
}
OPTIONAL_FIELDS = {"axle_count": "axle_count", "hazmat": "hazmat"}

# trace_attributes fields we ask for (exact Valhalla names)
TRACE_FILTER = [
    "edge.way_id", "edge.id", "edge.begin_shape_index", "edge.end_shape_index", "edge.length",
    "edge.bridge", "edge.tunnel", "edge.forward", "edge.traversability", "edge.road_class",
    "edge.use", "edge.names", "edge.speed", "edge.truck_route", "edge.begin_heading", "edge.end_heading",
    "edge.toll", "edge.unpaved", "edge.roundabout", "edge.drive_on_right", "edge.speed_limit",
    "shape", "osm_changeset",
]


class InputError(ValueError):
    pass


def load_config() -> dict:
    """valhalla.json has paths relative to routing/; make them absolute for the in-process Actor."""
    cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    mj = cfg["mjolnir"]
    for key in ("tile_dir", "tile_extract", "admin", "timezone"):
        if mj.get(key):
            mj[key] = str((HERE / mj[key]).resolve())
    cfg["logging"]["type"] = ""  # keep stdout clean for JSON output
    return cfg


def costing_options(vehicle: dict) -> dict:
    opts = {}
    for f, opt in VEHICLE_FIELDS.items():
        if f not in vehicle or vehicle[f] is None:
            raise InputError(f"vehicle.{f} is required")
        v = vehicle[f]
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v <= 0:
            raise InputError(f"vehicle.{f} must be a positive number")
        opts[opt] = float(v)
    if vehicle.get("axle_count") is not None:
        ac = vehicle["axle_count"]
        if isinstance(ac, bool) or not isinstance(ac, int) or ac < 2:
            raise InputError("vehicle.axle_count must be an integer >= 2")
        opts["axle_count"] = ac
    hz = vehicle.get("hazmat", False)
    if not isinstance(hz, bool):
        raise InputError("vehicle.hazmat must be true or false")
    opts["hazmat"] = hz
    unknown = set(vehicle) - set(VEHICLE_FIELDS) - set(OPTIONAL_FIELDS)
    if unknown:
        raise InputError(f"unknown vehicle fields: {sorted(unknown)}")
    return opts


def point(p, name: str) -> dict:
    try:
        lat, lon = float(p[0]), float(p[1])
    except Exception:
        raise InputError(f"{name} must be [lat, lon]")
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise InputError(f"{name} out of range")
    return {"lat": lat, "lon": lon}


def exclude_point(p) -> dict:
    """[lat, lon] or {"lat", "lon", "heading"?, "bridge"?}. With a heading, Valhalla only snaps to edges running
    that way (+-20 deg), so a point on a bridge doesn't exclude a road crossing beneath it. "bridge": false adds
    search_filter.exclude_bridge, so a point on a road doesn't exclude a bridge above it."""
    if isinstance(p, dict):
        loc = point([p.get("lat"), p.get("lon")], "exclude_locations[]")
        h = p.get("heading")
        if h is not None:
            if isinstance(h, bool) or not isinstance(h, (int, float)) or not 0 <= h <= 360:
                raise InputError("exclude_locations[].heading must be 0..360")
            loc["heading"] = int(round(h)) % 360
            loc["heading_tolerance"] = 20
        if p.get("bridge") is False:
            loc["search_filter"] = {"exclude_bridge": True}
        elif p.get("bridge") is True:
            loc["search_filter"] = {"exclude_tunnel": True}
        loc["radius"] = 0
        return loc
    return point(p, "exclude_locations[]")


def _layer(raw):
    """OSM layer tag: int when it is a plain integer, else the raw string; None when the way has no tag."""
    if raw is None:
        return None
    try:
        return int(raw.strip())
    except ValueError:
        return raw


def _edge(e: dict, seq: int, layers: dict, oneway: dict) -> dict:
    fwd = e.get("forward")
    wid = e.get("way_id")
    return {
        "seq": seq,
        "way_id": wid,
        "edge_id": e.get("id"),
        "begin_shape_index": e.get("begin_shape_index"),
        "end_shape_index": e.get("end_shape_index"),
        "length_km": e.get("length"),
        "bridge": bool(e.get("bridge", False)),
        "tunnel": bool(e.get("tunnel", False)),
        "layer": _layer(layers.get(str(wid))) if layers is not None else None,
        "layer_known": layers is not None,
        "oneway": oneway.get(str(wid)) if oneway is not None else None,
        "oneway_known": oneway is not None,
        "direction": None if fwd is None else ("forward" if fwd else "backward"),
        "traversability": e.get("traversability"),
        "road_class": e.get("road_class"),
        "use": e.get("use"),
        "names": e.get("names", []),
        "speed_kph": e.get("speed"),
        "speed_limit_kph": e.get("speed_limit"),
        "truck_route": bool(e.get("truck_route", False)),
        "toll": bool(e.get("toll", False)),
        "unpaved": bool(e.get("unpaved", False)),
        "roundabout": bool(e.get("roundabout", False)),
        "begin_heading": e.get("begin_heading"),
        "end_heading": e.get("end_heading"),
        "drive_on_right": e.get("drive_on_right"),
    }


class Router:
    def __init__(self):
        self.actor = valhalla.Actor(load_config())
        # None means the sidecar is missing: then every edge says layer_known=false (not "no layer")
        self.layers = (json.loads(WAY_LAYERS.read_text(encoding="utf-8"))["ways"]
                       if WAY_LAYERS.exists() else None)
        # Same for the raw OSM oneway tag (None = file missing: then the API must treat the route as UNVERIFIED)
        self.oneway = (json.loads(WAY_ONEWAY.read_text(encoding="utf-8"))["ways"]
                       if WAY_ONEWAY.exists() else None)

    def candidates(self, req: dict) -> dict:
        opts = costing_options(req.get("vehicle") or {})
        a = point(req.get("from"), "from")
        b = point(req.get("to"), "to")
        n_alt = req.get("alternates", 2)
        if isinstance(n_alt, bool) or not isinstance(n_alt, int) or not 0 <= n_alt <= 3:
            raise InputError("alternates must be an integer 0..3")
        # Reroute support: points on edges to avoid (the API sends the midpoint of each BLOCKED edge). Valhalla
        # snaps each point to the nearest edges and leaves them out. This only shapes the candidates; every
        # candidate is still checked by the check engine.
        excl = req.get("exclude_locations") or []
        if not isinstance(excl, list) or len(excl) > 50:
            raise InputError("exclude_locations must be a list of at most 50 [lat, lon] points")
        excl = [exclude_point(p) for p in excl]

        route_req = {
            "locations": [dict(a, type="break"), dict(b, type="break")],
            "costing": "truck",
            "costing_options": {"truck": opts},
            "alternates": n_alt,
            "units": "kilometers",
            "directions_type": "none",
        }
        if excl:
            route_req["exclude_locations"] = excl
        t0 = time.time()
        resp = self.actor.route(route_req)
        trips = [resp["trip"]] + [alt["trip"] for alt in resp.get("alternates", [])]

        routes = []
        for i, trip in enumerate(trips):
            if len(trip["legs"]) != 1:
                raise RuntimeError("expected one leg per route")
            leg = trip["legs"][0]
            ta = self.actor.trace_attributes({
                "encoded_polyline": leg["shape"],
                "shape_format": "polyline6",
                "shape_match": "edge_walk",
                "costing": "truck",
                "costing_options": {"truck": opts},
                "filters": {"attributes": TRACE_FILTER, "action": "include"},
                "units": "kilometers",
            })
            edges = [_edge(e, k, self.layers, self.oneway) for k, e in enumerate(ta.get("edges", []))]
            routes.append({
                "index": i,
                "is_alternate": i > 0,
                "length_km": trip["summary"]["length"],
                "time_s": trip["summary"]["time"],
                "has_toll": trip["summary"].get("has_toll"),
                "shape": ta.get("shape", leg["shape"]),
                "shape_format": "polyline6",
                "shape_matches_route_shape": ta.get("shape") == leg["shape"],
                "osm_changeset": ta.get("osm_changeset"),
                "edges": edges,
            })

        return {
            "format": FORMAT_VERSION,
            "candidate_only": True,
            "verification": "UNVERIFIED",
            "notice": NOTICE,
            "engine": {"name": "valhalla", "version": valhalla.__version__, "costing": "truck",
                       "costing_options": opts,
                       "tiles": BUILD_INFO.read_text(encoding="utf-8").strip().splitlines()
                       if BUILD_INFO.exists() else None},
            "request": {"from": [a["lat"], a["lon"]], "to": [b["lat"], b["lon"]],
                        "vehicle": req["vehicle"], "alternates": n_alt,
                        "exclude_locations": excl},
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "elapsed_s": round(time.time() - t0, 3),
            "routes": routes,
        }


def make_handler(router: Router):
    class H(BaseHTTPRequestHandler):
        def _send(self, code: int, body: dict):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self):
            if self.path == "/health":
                self._send(200, {"ok": True, "engine": "valhalla " + valhalla.__version__})
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self):
            if self.path != "/route":
                return self._send(404, {"error": "not found"})
            try:
                n = int(self.headers.get("Content-Length", "0"))
                if n > 100_000:
                    raise InputError("request too large")
                req = json.loads(self.rfile.read(n) or b"{}")
                self._send(200, router.candidates(req))
            except (InputError, json.JSONDecodeError) as e:
                self._send(400, {"error": str(e), "verification": "UNVERIFIED"})
            except Exception as e:  # Valhalla errors (no route, outside tiles, ...)
                self._send(502, {"error": f"routing failed: {e}", "verification": "UNVERIFIED"})

    return H


def latlon(s: str):
    lat, lon = s.split(",")
    return [float(lat), float(lon)]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--serve", action="store_true")
    ap.add_argument("--port", type=int, default=8002)
    ap.add_argument("--from", dest="frm", type=latlon)
    ap.add_argument("--to", type=latlon)
    ap.add_argument("--height", type=float, help="metres")
    ap.add_argument("--width", type=float, help="metres")
    ap.add_argument("--length", type=float, help="metres")
    ap.add_argument("--gross-mass", type=float, help="tonnes")
    ap.add_argument("--axle-load", type=float, help="tonnes (heaviest axle)")
    ap.add_argument("--axle-count", type=int)
    ap.add_argument("--hazmat", action="store_true")
    ap.add_argument("--alternates", type=int, default=2)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()

    router = Router()
    if a.serve:
        srv = HTTPServer(("127.0.0.1", a.port), make_handler(router))
        print(f"truck_route serving on http://127.0.0.1:{a.port} (POST /route, GET /health)", flush=True)
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass
        return 0

    if not (a.frm and a.to):
        ap.error("--from and --to are required (or use --serve)")
    vehicle = {"height_m": a.height, "width_m": a.width, "length_m": a.length,
               "gross_mass_t": a.gross_mass, "axle_load_t": a.axle_load, "hazmat": a.hazmat}
    if a.axle_count is not None:
        vehicle["axle_count"] = a.axle_count
    try:
        out = router.candidates({"from": a.frm, "to": a.to, "vehicle": vehicle, "alternates": a.alternates})
    except InputError as e:
        print(f"input error: {e}", file=sys.stderr)
        return 2
    text = json.dumps(out, indent=1)
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(text + "\n", encoding="utf-8")
        print(f"wrote {a.out}: {len(out['routes'])} candidate route(s)", file=sys.stderr)
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
