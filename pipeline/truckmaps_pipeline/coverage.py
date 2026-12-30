"""SEQ bridge coverage report (M1). Writes the full report (local, may name NHVR) and a numbers-only copy."""
from __future__ import annotations

import datetime as dt
import sqlite3
from pathlib import Path

from .osm_load import SEQ_BBOX

MAIN = ("motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
        "secondary_link", "tertiary", "tertiary_link")
MASS_KINDS = ("maxweight", "maxaxleload", "max_axle_group")


def _pct(a, b):
    return f"{(100.0 * a / b):.1f}%" if b else "n/a"


def compute(con: sqlite3.Connection) -> dict:
    con.execute("DROP TABLE IF EXISTS temp.br")
    con.execute("""CREATE TEMP TABLE br AS SELECT osm_way_id, highway FROM osm_ways
                   WHERE truck_usable = 1 AND bridge IS NOT NULL AND bridge <> 'no'""")
    con.execute("CREATE INDEX temp.br_i ON br(osm_way_id)")
    # known (non-null) ordinary-truck limits per way and kind
    con.execute("DROP TABLE IF EXISTS temp.known")
    con.execute("""CREATE TEMP TABLE known AS SELECT osm_way_id, kind, axle_group, source_id, confidence, value
                   FROM restrictions WHERE osm_way_id IS NOT NULL AND value IS NOT NULL AND applies_to = 'all'
                   AND fixture = 0""")
    con.execute("CREATE INDEX temp.known_i ON known(osm_way_id, kind)")

    def count(where_extra="", main=False):
        mw = f" AND highway IN ({','.join('?' * len(MAIN))})" if main else ""
        args = list(MAIN) if main else []
        return con.execute(f"SELECT COUNT(*) FROM br WHERE 1=1 {mw} {where_extra}", args).fetchone()[0]

    def has(kind_sql):
        return f" AND osm_way_id IN (SELECT osm_way_id FROM known WHERE {kind_sql})"

    out = {}
    for label, main in (("all", False), ("main", True)):
        out[label] = {
            "bridges": count(main=main),
            "height": count(has("kind='maxheight'"), main),
            "gross": count(has("kind='maxweight'"), main),
            "single_axle": count(has("kind='maxaxleload'"), main),
            "axle_group": count(has("kind='max_axle_group'"), main),
            "any_mass": count(has("kind IN ('maxweight','maxaxleload','max_axle_group')"), main),
            "width": count(has("kind='maxwidth'"), main),
            "length": count(has("kind='maxlength'"), main),
            "none": count(" AND osm_way_id NOT IN (SELECT osm_way_id FROM known WHERE kind IN "
                          "('maxheight','maxweight','maxaxleload','max_axle_group'))", main),
            "tag_but_unknown": count(" AND osm_way_id IN (SELECT osm_way_id FROM restrictions WHERE value IS NULL "
                                     "AND applies_to='all' AND kind IN ('maxheight','maxweight','maxaxleload',"
                                     "'max_axle_group')) AND osm_way_id NOT IN (SELECT osm_way_id FROM known WHERE "
                                     "kind IN ('maxheight','maxweight','maxaxleload','max_axle_group'))", main),
            "spv_rows": count(" AND osm_way_id IN (SELECT osm_way_id FROM restrictions WHERE applies_to="
                              "'special_purpose_vehicles')", main),
        }
    out["by_source"] = con.execute(
        """SELECT s.name, k.kind, k.confidence, COUNT(DISTINCT k.osm_way_id) FROM known k JOIN br USING (osm_way_id)
           JOIN sources s USING (source_id) GROUP BY 1, 2, 3 ORDER BY 1, 2, 3""").fetchall()
    # under-crossings: truck-usable roads that pass under (or may pass under) a structure
    out["under"] = {}
    for status in ("under", "unknown"):
        roads = con.execute("SELECT COUNT(DISTINCT road_way_id) FROM passes_under WHERE status=?", (status,)).fetchone()[0]
        pairs = con.execute("SELECT COUNT(*) FROM passes_under WHERE status=?", (status,)).fetchone()[0]
        with_h = con.execute("""SELECT COUNT(DISTINCT road_way_id) FROM passes_under WHERE status=? AND road_way_id IN
                                (SELECT osm_way_id FROM known WHERE kind='maxheight')""", (status,)).fetchone()[0]
        out["under"][status] = {"crossings": pairs, "roads": roads, "roads_with_height": with_h}
    out["implicit"] = con.execute("SELECT COUNT(*) FROM passes_under WHERE method='implicit_layer0'").fetchone()[0]
    out["unknown_reasons"] = con.execute(
        "SELECT reason, COUNT(*) FROM passes_under WHERE status='unknown' GROUP BY 1 ORDER BY 2 DESC").fetchall()
    out["all_roads_under"] = con.execute("SELECT COUNT(DISTINCT road_way_id) FROM passes_under").fetchone()[0]
    out["all_roads_under_with_height"] = con.execute(
        "SELECT COUNT(DISTINCT road_way_id) FROM passes_under WHERE road_way_id IN "
        "(SELECT osm_way_id FROM known WHERE kind='maxheight')").fetchone()[0]
    # disagreements: same way and kind, known values differing by more than 0.05 m / 0.5 t
    out["disagree_sources"] = con.execute(
        """SELECT COUNT(*) FROM (SELECT osm_way_id, kind FROM known GROUP BY 1, 2
           HAVING COUNT(DISTINCT source_id) > 1 AND MAX(value) - MIN(value) > CASE WHEN kind IN
           ('maxheight','maxwidth','maxlength') THEN 0.05 ELSE 0.5 END)""").fetchone()[0]
    out["disagree_sources_examples"] = con.execute(
        """SELECT k.osm_way_id, k.kind, GROUP_CONCAT(s.name || '=' || k.value, '; ') FROM known k
           JOIN sources s USING (source_id) WHERE (k.osm_way_id, k.kind) IN (SELECT osm_way_id, kind FROM known
           GROUP BY 1, 2 HAVING COUNT(DISTINCT source_id) > 1 AND MAX(value) - MIN(value) > CASE WHEN kind IN
           ('maxheight','maxwidth','maxlength') THEN 0.05 ELSE 0.5 END) GROUP BY 1, 2 LIMIT 15""").fetchall()
    out["disagree_within_osm"] = con.execute(
        """SELECT COUNT(*) FROM (SELECT osm_way_id, kind FROM known WHERE source_id LIKE 'osm-%' GROUP BY 1, 2
           HAVING MAX(value) - MIN(value) > CASE WHEN kind IN ('maxheight','maxwidth','maxlength') THEN 0.05
           ELSE 0.5 END)""").fetchone()[0]
    out["rows_by_source"] = con.execute(
        """SELECT s.name, s.redistributable, COUNT(r.id), SUM(r.id IS NOT NULL AND r.value IS NULL), SUM(r.id IS NOT NULL AND r.osm_way_id IS NULL)
           FROM sources s LEFT JOIN restrictions r USING (source_id) GROUP BY s.source_id ORDER BY 1""").fetchall()
    out["network_rows"] = con.execute(
        """SELECT s.name, s.redistributable, COUNT(n.fid), SUM(n.osm_way_id IS NOT NULL) FROM networks n
           JOIN sources s USING (source_id) GROUP BY s.source_id ORDER BY 1""").fetchall()
    out["bridges_on_nhvr"] = con.execute(
        """SELECT COUNT(*) FROM br WHERE osm_way_id IN (SELECT osm_way_id FROM networks WHERE licence LIKE 'NHVR%')""").fetchone()[0]
    out["osm_tags"] = con.execute(
        """SELECT raw_tag, COUNT(DISTINCT osm_way_id), SUM(value IS NULL) FROM restrictions WHERE source_id LIKE 'osm-%'
           AND raw_tag NOT LIKE 'node/%' GROUP BY 1 ORDER BY 2 DESC LIMIT 25""").fetchall()
    return out


def verdict(c) -> str:
    a = c["all"]
    h, m = a["height"] / a["bridges"] if a["bridges"] else 0, a["any_mass"] / a["bridges"] if a["bridges"] else 0
    if m < 0.2:
        return (f"POOR. Only {_pct(a['any_mass'], a['bridges'])} of SEQ truck-road bridges have any mass limit "
                f"(gross or axle) and {_pct(a['height'], a['bridges'])} have a height value. Almost every bridge "
                "will show as UNKNOWN for mass, so routes will mostly come back UNKNOWN_ITEMS, not "
                "NO_KNOWN_RESTRICTION. That is the honest result: open data does not hold posted bridge load "
                "limits for most SEQ bridges. Better coverage needs council/TMR load-limit data or driver "
                "reports (reviewed), not inference.")
    if h < 0.5:
        return "PARTIAL: mass coverage is usable on some roads but most bridges have no height value."
    return "Fair: most bridges carry a height and mass value."


def render(c, store_name: str, local: bool) -> str:
    L = []
    a, mn = c["all"], c["main"]
    L.append("# SEQ bridge coverage report")
    L.append("")
    L.append(f"Generated {dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()} from `{store_name}` by "
             "`pipeline/truckmaps_pipeline` (numbers only; no third-party data in this file).")
    L.append(f"Area: OSM ways with at least one node inside bbox lon/lat {', '.join(map(str, SEQ_BBOX))} "
             "(SEQ incl. Toowoomba edge, Gympie, Gold Coast to the NSW border, ~20 km into NSW).")
    L.append("Truck-usable road = `highway` motorway..tertiary (+ links), unclassified, residential, living_street, "
             "road, busway, service (not driveway / parking aisle / drive-through / emergency access), and not "
             "`access`/`motor_vehicle`/`hgv` = no. Bridge = `bridge=*` other than `no` on such a way (one OSM way = "
             "one count; a dual-carriageway bridge is usually two ways). A limit counts only if its value is known "
             "(not `default`/`none`/`inf`/unparseable) and it applies to ordinary trucks (TMR SPV rows excluded).")
    L.append("")
    L.append("## Verdict")
    L.append("")
    L.append(verdict(c))
    L.append("")
    L.append("## Bridges (driving OVER)")
    L.append("")
    L.append("| | All truck-usable roads | Main roads (motorway..tertiary) |")
    L.append("|---|---|---|")
    for k, lab in (("bridges", "Bridge ways"), ("height", "with a height limit"), ("gross", "with a gross mass limit"),
                   ("single_axle", "with a single-axle limit"), ("axle_group", "with an axle-group limit"),
                   ("any_mass", "with any mass limit"), ("width", "with a width limit"),
                   ("length", "with a length limit"),
                   ("none", "with NO height or mass limit (UNKNOWN)"),
                   ("tag_but_unknown", "  of which tagged but value unknown (default/none/inf)"),
                   ("spv_rows", "with a TMR special-purpose-vehicle restriction (SPV only)")):
        av = a[k] if k == "bridges" else f"{a[k]} ({_pct(a[k], a['bridges'])})"
        mv = mn[k] if k == "bridges" else f"{mn[k]} ({_pct(mn[k], mn['bridges'])})"
        L.append(f"| {lab} | {av} | {mv} |")
    if local:
        L.append(f"| on any NHVR network (local only, guidance) | {c['bridges_on_nhvr']} ({_pct(c['bridges_on_nhvr'], a['bridges'])}) | |")
    L.append("")
    L.append("Known limits on bridge ways by source, kind and confidence (distinct ways):")
    L.append("")
    L.append("| Source | Kind | Confidence | Ways |")
    L.append("|---|---|---|---|")
    for r in c["by_source"]:
        L.append(f"| {r[0]} | {r[1]} | {r[2]} | {r[3]} |")
    L.append("")
    L.append("## Under-crossings (driving UNDER a structure)")
    L.append("")
    u = c["under"]
    L.append("From OSM layer crossings only (two ways' geometries cross without a shared node; no snapping).")
    L.append("")
    L.append("| Status | Crossings (road, structure) | Roads | Roads with a known height |")
    L.append("|---|---|---|---|")
    for s in ("under", "unknown"):
        L.append(f"| {s} | {u[s]['crossings']} | {u[s]['roads']} | {u[s]['roads_with_height']} "
                 f"({_pct(u[s]['roads_with_height'], u[s]['roads'])}) |")
    L.append(f"| any | | {c['all_roads_under']} | {c['all_roads_under_with_height']} "
             f"({_pct(c['all_roads_under_with_height'], c['all_roads_under'])}) |")
    L.append("")
    L.append("Why crossings are `unknown` (the engine treats these as UNKNOWN height on the road):")
    L.append("")
    for r in c["unknown_reasons"]:
        L.append(f"- {r[0]}: {r[1]}")
    L.append("")
    L.append(f"`under` includes {c['implicit']} crossings by `implicit_layer0` (road has no `layer` tag, read as "
             "OSM's default 0; plain roads only, not ramps, tunnels, covered ways or bridges; lead decision "
             "2026-12-30). That only puts the structure's height on the road: it can block, never clear.")
    L.append("")
    L.append("## Rows by source")
    L.append("")
    L.append("| Source | Redistributable | Restriction rows | value unknown | not matched to a way |")
    L.append("|---|---|---|---|---|")
    for r in c["rows_by_source"]:
        if not local and not r[1]:
            continue
        L.append(f"| {r[0]} | {'yes' if r[1] else 'no (local only)'} | {r[2]} | {r[3] or 0} | {r[4] or 0} |")
    L.append("")
    L.append("| Network source (guidance only) | Redistributable | Rows | with OSM way id |")
    L.append("|---|---|---|---|")
    for r in c["network_rows"]:
        if not local and not r[1]:
            continue
        L.append(f"| {r[0]} | {'yes' if r[1] else 'no (local only)'} | {r[2]} | {r[3] or 0} |")
    L.append("")
    L.append("## Disagreements")
    L.append("")
    L.append(f"- Ways where two sources give different known values for the same kind (> 0.05 m / 0.5 t): "
             f"{c['disagree_sources']}. Both rows are kept; the engine applies the stricter and names both.")
    L.append(f"- Ways where OSM tag variants disagree (e.g. `maxheight` vs `maxheight:physical`): "
             f"{c['disagree_within_osm']}.")
    if local and c["disagree_sources_examples"]:
        L.append("")
        L.append("Examples (way, kind, values):")
        for r in c["disagree_sources_examples"]:
            L.append(f"- way {r[0]} {r[1]}: {r[2]}")
    L.append("")
    L.append("## OSM limit tags (distinct ways, rows with value unknown)")
    L.append("")
    for r in c["osm_tags"]:
        L.append(f"- `{r[0]}`: {r[1]} ways ({r[2]} unknown)")
    L.append("")
    return "\n".join(L)


def write_reports(store: Path, local_out: Path, numbers_out: Path | None):
    con = sqlite3.connect(str(store))
    c = compute(con)
    con.close()
    local_out.write_text(render(c, store.name, local=True), encoding="utf-8")
    if numbers_out:
        numbers_out.write_text(render(c, store.name, local=False), encoding="utf-8")
    return c
