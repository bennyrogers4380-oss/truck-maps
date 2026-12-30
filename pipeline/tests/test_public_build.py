"""Public build exclusion, fixture rule and OSM crossing logic, on small synthetic stores (labelled test
fixtures: not real data, never part of a production build)."""
import json
import sqlite3
from pathlib import Path

import pytest

from truckmaps_pipeline import gpkg, public
from truckmaps_pipeline.build import BuildError, check_production
from truckmaps_pipeline.osm_load import load_osm
from truckmaps_pipeline.other_load import insert_source

OSM = {"source_id": "osm-test", "name": "OpenStreetMap", "licence": "ODbL-1.0", "redistributable": 1,
       "retrieved_at": "2026-12-30"}
NHVR = {"source_id": "nhvr-hvn-1-2026-12-30", "name": "NHVR test", "licence": "NHVR-NNM-terms-2023-12-15",
        "redistributable": 0, "retrieved_at": "2026-12-30"}
UNCERTAIN = {"source_id": "uncertain-1", "name": "Uncertain licence", "licence": "unknown", "redistributable": 0,
             "retrieved_at": "2026-12-30"}


def _row(con, rid, sid, lic, way=1, fixture=0, value=4.2):
    con.execute("INSERT INTO restrictions (id, osm_way_id, kind, value, raw_value, direction, applies_to, source_id, "
                "licence, retrieved_at, confidence, match_method, fixture, geom) VALUES "
                "(?,?,'maxheight',?,?,'both','all',?,?,'2026-12-30','medium','osm_native',?,?)",
                (rid, way, value, str(value), sid, lic, fixture, gpkg.point_blob(153.0, -27.5)))


def make_local(tmp_path: Path, fixture=False) -> Path:
    p = tmp_path / "local.gpkg"
    con = gpkg.open_store(p)
    for s in (OSM, NHVR, UNCERTAIN):
        insert_source(con, s)
    _row(con, "osm-test:maxheight:w1", "osm-test", "ODbL-1.0")
    _row(con, "nhvr:1", NHVR["source_id"], NHVR["licence"], way=2)
    _row(con, "unc:1", "uncertain-1", "unknown", way=3)
    con.execute("INSERT INTO networks (osm_way_id, network_id, source_id, licence, retrieved_at, confidence) "
                "VALUES (2, '13240102', ?, ?, '2026-12-30', 'medium')", (NHVR["source_id"], NHVR["licence"]))
    con.execute("INSERT INTO passes_under (road_way_id, structure_way_id, method, status, source_id, licence, "
                "retrieved_at, confidence, geom) VALUES (1, 9, 'osm_layer_crossing', 'under', 'osm-test', "
                "'ODbL-1.0', '2026-12-30', 'medium', ?)", (gpkg.point_blob(153.0, -27.5),))
    if fixture:
        _row(con, "osm-test:fixture", "osm-test", "ODbL-1.0", way=4, fixture=1)
    con.commit()
    con.close()
    return p


def test_public_build_drops_nhvr_and_uncertain(tmp_path):
    local = make_local(tmp_path)
    pub = public.build_public(local, tmp_path / "public.gpkg", log=lambda *a: None)
    con = sqlite3.connect(pub)
    assert [r[0] for r in con.execute("SELECT source_id FROM sources")] == ["osm-test"]
    assert [r[0] for r in con.execute("SELECT id FROM restrictions")] == ["osm-test:maxheight:w1"]
    assert con.execute("SELECT COUNT(*) FROM networks").fetchone()[0] == 0
    con.close()
    js = public.export_json(pub, tmp_path / "out", log=lambda *a: None)
    doc = json.loads(js.read_text(encoding="utf-8"))
    assert doc["format"] == "truck-maps.store.v1"
    assert list(doc["sources"]) == ["osm-test"]
    assert doc["loadedNetworks"] == []
    assert set(doc["ways"]) == {"1"}
    assert doc["ways"]["1"]["under"][0] == {"structure": 9, "status": "under", "source": "osm-test",
                                           "confidence": "medium", "method": "osm_layer_crossing"}
    assert "nhvr" not in js.read_text(encoding="utf-8").lower()
    assert (tmp_path / "out" / "ATTRIBUTION.md").exists()


def test_public_validation_fails_if_nhvr_row_present(tmp_path):
    p = tmp_path / "bad.gpkg"
    con = gpkg.open_store(p)
    insert_source(con, OSM)
    _row(con, "x", NHVR["source_id"], NHVR["licence"])  # row whose source is not in the public sources
    con.commit()
    with pytest.raises(BuildError):
        public.validate_public(con)
    insert_source(con, NHVR)
    with pytest.raises(BuildError):
        public.validate_public(con)


def test_public_validation_fails_on_nhvr_licence_even_if_marked_redistributable(tmp_path):
    p = tmp_path / "bad2.gpkg"
    con = gpkg.open_store(p)
    insert_source(con, dict(NHVR, redistributable=1))
    _row(con, "x", NHVR["source_id"], NHVR["licence"])
    con.commit()
    with pytest.raises(BuildError):
        public.validate_public(con)


def test_fixture_rows_fail_production_builds(tmp_path):
    local = make_local(tmp_path, fixture=True)
    con = sqlite3.connect(local)
    with pytest.raises(BuildError):
        check_production(con)
    con.close()
    with pytest.raises(BuildError):
        public.build_public(local, tmp_path / "public.gpkg", log=lambda *a: None)


def test_null_value_exported_as_unknown_not_dropped(tmp_path):
    p = tmp_path / "l.gpkg"
    con = gpkg.open_store(p)
    insert_source(con, OSM)
    _row(con, "osm-test:maxheight:w5", "osm-test", "ODbL-1.0", way=5, value=None)
    con.commit()
    con.close()
    pub = public.build_public(p, tmp_path / "p.gpkg", log=lambda *a: None)
    doc = json.loads(public.export_json(pub, tmp_path / "o", log=lambda *a: None).read_text(encoding="utf-8"))
    r = doc["ways"]["5"]["r"][0]
    assert "value" in r and r["value"] is None


# ---- OSM crossing rules on a tiny synthetic OSM file (test fixture, not real data)
OSM_XML = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="truck-maps test fixture">
 <node id="1" version="1" lat="-27.5000" lon="153.0000"/>
 <node id="2" version="1" lat="-27.5000" lon="153.0100"/>
 <node id="3" version="1" lat="-27.4950" lon="153.0050"/>
 <node id="4" version="1" lat="-27.5050" lon="153.0050"/>
 <node id="5" version="1" lat="-27.4950" lon="153.0020"/>
 <node id="6" version="1" lat="-27.5050" lon="153.0020"/>
 <node id="7" version="1" lat="-27.4950" lon="153.0080"/>
 <node id="8" version="1" lat="-27.5050" lon="153.0080"/>
 <node id="9" version="1" lat="-27.4900" lon="153.0000"/>
 <node id="10" version="1" lat="-27.4950" lon="153.0090"/>
 <node id="11" version="1" lat="-27.5050" lon="153.0090"/>
 <node id="12" version="1" lat="-27.4950" lon="153.0030"/>
 <node id="13" version="1" lat="-27.5050" lon="153.0030"/>
 <way id="100" version="1">
  <nd ref="1"/><nd ref="2"/>
  <tag k="highway" v="primary"/><tag k="bridge" v="yes"/><tag k="layer" v="1"/><tag k="maxheight" v="default"/>
  <tag k="maxweight" v="20"/><tag k="name" v="Test Bridge"/>
 </way>
 <way id="200" version="1">
  <nd ref="3"/><nd ref="4"/>
  <tag k="highway" v="secondary"/><tag k="layer" v="0"/><tag k="maxheight:physical" v="4.3"/>
 </way>
 <way id="300" version="1">
  <nd ref="5"/><nd ref="6"/>
  <tag k="highway" v="residential"/>
 </way>
 <way id="400" version="1">
  <nd ref="7"/><nd ref="8"/>
  <tag k="highway" v="tertiary"/><tag k="layer" v="1"/>
 </way>
 <way id="600" version="1">
  <nd ref="10"/><nd ref="11"/>
  <tag k="highway" v="primary_link"/>
 </way>
 <way id="700" version="1">
  <nd ref="12"/><nd ref="13"/>
  <tag k="highway" v="service"/><tag k="covered" v="yes"/>
 </way>
 <way id="500" version="1">
  <nd ref="9"/><nd ref="1"/>
  <tag k="highway" v="primary"/>
 </way>
</osm>
"""


def test_osm_crossings_rules(tmp_path):
    f = tmp_path / "fixture.osm"
    f.write_text(OSM_XML, encoding="utf-8")
    con = gpkg.open_store(tmp_path / "s.gpkg")
    insert_source(con, OSM)
    load_osm(con, f, OSM, tmp_path / "idx", log=lambda *a: None)
    pu = {}
    for r in con.execute("SELECT road_way_id, structure_way_id, other_way_id, status, reason, method, confidence "
                         "FROM passes_under"):
        pu.setdefault(r[0], []).append(r[1:])
    assert pu[200] == [(100, 100, "under", None, "osm_layer_crossing", "high")]  # layer 0 under layer 1 bridge
    # untagged plain road under a layer>=1 bridge: OSM default layer 0 (lead decision 2026-12-30)
    assert pu[300] == [(100, 100, "under", None, "implicit_layer0", "medium")]
    assert pu[600] == [(None, 100, "unknown", "no_layer_tag:road", "osm_layer_crossing", "low")]  # untagged ramp
    assert pu[700][0][2] == "unknown"                         # covered=yes: stays unknown
    assert pu[400] == [(None, 100, "unknown", "equal_layers", "osm_layer_crossing", "low")]
    assert 500 not in pu                                      # joins the bridge at its end node: a junction
    # the bridge deck is over 200 and 300 (no rows), and unknown against the equal-layer and untagged ways
    assert sorted(x[1] for x in pu[100]) == [400, 600, 700] and all(x[0] is None for x in pu[100])
    r = {(x[0], x[1]): x[2] for x in con.execute("SELECT osm_way_id, raw_tag, value FROM restrictions")}
    assert r[(100, "maxheight")] is None                      # default -> UNKNOWN
    assert r[(100, "maxweight")] == 20.0                      # a bridge keeps its own limits
    assert r[(200, "maxheight:physical")] == 4.3


HGV_XML = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="truck-maps test fixture">
 <node id="1" version="1" lat="-27.5000" lon="153.0000"/>
 <node id="2" version="1" lat="-27.5000" lon="153.0100"><tag k="barrier" v="gate"/><tag k="hgv" v="no"/></node>
 <node id="3" version="1" lat="-27.5000" lon="153.0200"/>
 <way id="800" version="3">
  <nd ref="1"/><nd ref="2"/>
  <tag k="highway" v="residential"/><tag k="hgv" v="no"/><tag k="hgv:conditional" v="yes @ (06:00-18:00)"/>
 </way>
 <way id="801" version="1">
  <nd ref="2"/><nd ref="3"/>
  <tag k="highway" v="tertiary"/><tag k="hgv:forward" v="destination"/>
 </way>
</osm>
"""


def test_hgv_access_loaded_and_exported(tmp_path):
    f = tmp_path / "hgv.osm"
    f.write_text(HGV_XML, encoding="utf-8")
    p = tmp_path / "l.gpkg"
    con = gpkg.open_store(p)
    insert_source(con, OSM)
    load_osm(con, f, OSM, tmp_path / "idx", log=lambda *a: None)
    con.commit()
    con.close()
    pub = public.build_public(p, tmp_path / "p.gpkg", log=lambda *a: None)
    doc = json.loads(public.export_json(pub, tmp_path / "o", log=lambda *a: None).read_text(encoding="utf-8"))
    r800 = sorted(doc["ways"]["800"]["r"], key=lambda x: x["id"])
    r800, gate800 = [x for x in r800 if ":n" not in x["id"]], [x for x in r800 if ":n" in x["id"]]
    assert [(x["id"], x["kind"], x["value"], x["rawValue"], x["rawTag"], x["direction"], x.get("variant"))
            for x in r800] == [
        ("osm-test:hgv_access:w800:-:both", "hgv_access", None, "no", "hgv", "both", None),
        ("osm-test:hgv_access:w800:conditional:both:0", "hgv_access", None, "yes @ (06:00-18:00)",
         "hgv:conditional", "both", "conditional")]
    assert r800[1]["condition"] == "06:00-18:00" and r800[1]["confidence"] == "low"
    assert r800[0]["osmWayVersion"] == 3 and r800[0]["matchMethod"] == "osm_native"
    r801 = [x for x in doc["ways"]["801"]["r"] if ":n" not in x["id"]]
    gate801 = [x for x in doc["ways"]["801"]["r"] if ":n" in x["id"]]
    assert [(x["kind"], x["rawValue"], x["direction"]) for x in r801] == [("hgv_access", "destination", "forward")]
    # hgv=no on gate node 2: one row on each way through the node (both ways), method node_on_way, both directions
    gate = [x for x in gate800 + gate801]
    assert sorted((x["id"], x["rawValue"], x["rawTag"], x["direction"], x["matchMethod"]) for x in gate) == [
        ("osm-test:hgv_access:w800:-:both:n2", "no", "node/2:hgv", "both", "node_on_way"),
        ("osm-test:hgv_access:w801:-:both:n2", "no", "node/2:hgv", "both", "node_on_way")]




BARRIER_XML = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="truck-maps test fixture">
 <node id="1" version="1" lat="-27.5000" lon="153.0000"/>
 <node id="2" version="1" lat="-27.5000" lon="153.0100"/>
 <node id="3" version="1" lat="-27.50005" lon="153.0000"/>
 <node id="4" version="1" lat="-27.50005" lon="153.0100"/>
 <node id="5" version="1" lat="-27.4950" lon="153.0050"/>
 <node id="6" version="1" lat="-27.5050" lon="153.0050"/>
 <node id="7" version="1" lat="-27.4800" lon="153.0000"/>
 <node id="8" version="1" lat="-27.4800" lon="153.0100"/>
 <node id="9" version="1" lat="-27.4750" lon="153.0050"/>
 <node id="10" version="1" lat="-27.4850" lon="153.0050"/>
 <way id="100" version="1">
  <nd ref="1"/><nd ref="2"/><tag k="highway" v="primary"/><tag k="bridge" v="yes"/><tag k="layer" v="1"/>
 </way>
 <way id="101" version="1">
  <nd ref="3"/><nd ref="4"/><tag k="barrier" v="wall"/><tag k="layer" v="1"/>
 </way>
 <way id="200" version="1">
  <nd ref="5"/><nd ref="6"/><tag k="highway" v="secondary"/>
 </way>
 <way id="102" version="1">
  <nd ref="7"/><nd ref="8"/><tag k="barrier" v="fence"/><tag k="layer" v="1"/>
 </way>
 <way id="201" version="1">
  <nd ref="9"/><nd ref="10"/><tag k="highway" v="secondary"/>
 </way>
</osm>
"""


def test_barrier_crossings_dropped_only_under_a_real_structure(tmp_path):
    f = tmp_path / "barrier.osm"
    f.write_text(BARRIER_XML, encoding="utf-8")
    con = gpkg.open_store(tmp_path / "s.gpkg")
    insert_source(con, OSM)
    stats = load_osm(con, f, OSM, tmp_path / "idx", log=lambda *a: None)["stats"]
    pu = sorted(con.execute("SELECT road_way_id, structure_way_id, other_way_id, status, method, confidence "
                            "FROM passes_under").fetchall())
    # road 200: the bridge is over it; its parapet wall 5.5 m away is dropped. Road 201: a lone layer=1 fence with no
    # mapped structure stays as an unknown (the bridge may be unmapped).
    assert pu == [(200, 100, 100, "under", "implicit_layer0", "medium"),
                  (201, None, 102, "unknown", "barrier_only", "low")]
    assert stats["crossings_barrier_dropped_covered"] == 1 and stats["barrier_crossings_were_under"] == 2
