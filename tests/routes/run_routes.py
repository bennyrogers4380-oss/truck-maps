"""Run the G9 route set (seq_routes.json) against the local routing service and save every response.

TEST TOOL, QA and Safety. Not production code; never shipped. Standard library only.

  python run_routes.py [--url http://127.0.0.1:8002] [--out ../../data/local/route-runs/<date>]

Start the service first (routing/README.md: truck_route.py --serve). Writes one candidates file per case and
vehicle (`<id>.<vehicle>.json`, or `.error.json` when there is no route) plus `summary.json`, and prints the
Valhalla-level result per case. The check-engine result comes from tests/safety/route-set.test.ts, run with
ROUTE_RUN_DIR set to the same folder.
"""
import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def post(url, body):
    req = urllib.request.Request(url + "/route", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def uses(route, way):
    return any(e["way_id"] == way for e in route["edges"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8002")
    ap.add_argument("--out", type=Path, default=ROOT / "data/local/route-runs" / time.strftime("%Y-%m-%d"))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    doc = json.loads((HERE / "seq_routes.json").read_text(encoding="utf-8"))
    summary = []
    for case in doc["routes"]:
        row = {"id": case["id"], "expect": case["expect"], "target_way": case["target_way"]}
        for vname, vehicle in case["vehicles"].items():
            code, resp = post(args.url, {"from": case["from"], "to": case["to"], "alternates": 2,
                                         "vehicle": vehicle})
            if code != 200:
                (args.out / f"{case['id']}.{vname}.error.json").write_text(json.dumps(resp), encoding="utf-8")
                row[vname] = {"route": False, "error": resp.get("error")}
                continue
            (args.out / f"{case['id']}.{vname}.json").write_text(json.dumps(resp), encoding="utf-8")
            rs = resp["routes"]
            row[vname] = {"route": True, "n": len(rs), "best_uses_target": uses(rs[0], case["target_way"]),
                          "any_uses_target": any(uses(r, case["target_way"]) for r in rs),
                          "best_km": rs[0]["length_km"]}
        c, t = row.get("control", {}), row.get("truck", {})
        meaningful = bool(c.get("best_uses_target"))
        if case["expect"] == "avoid":
            ok = not t.get("any_uses_target")
        elif case["expect"] in ("allow", "allow_rigid", "baseline"):
            ok = bool(t.get("best_uses_target")) and (
                case["expect"] != "allow_rigid" or bool(row.get("rigid", {}).get("best_uses_target")))
        else:   # unknown: Valhalla may use it; the check engine decides (route-set.test.ts)
            ok = True
        row["meaningful"], row["valhalla_ok"] = meaningful, ok
        summary.append(row)
        print(f"{case['id']:7} {case['expect']:11} control_uses={c.get('best_uses_target')!s:5} "
              f"truck_any={t.get('any_uses_target')!s:5} truck_route={t.get('route')!s:5} "
              f"{'OK' if ok else 'FAIL'}{'' if meaningful else '  (control does not use target: rework)'}")
    (args.out / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    print(f"saved to {args.out}")


if __name__ == "__main__":
    main()
