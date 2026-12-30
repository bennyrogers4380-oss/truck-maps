"""G5 (TEST_PLAN section 7): how the pipeline fills the passes_under table (Routing logic 4).

Uses OSM way IDs, shared nodes and layers, never nearest-point snapping. TEST FIXTURE geometry only (synthetic
way IDs 9000003xx, coordinates near 0,0 so it can't be mistaken for a real place).

Contract the pipeline should expose (QA-owned; change it by asking QA):
    from passes_under import derive
    derive(ways: list[dict]) -> list[dict]
      way dict: {"id": int, "nodes": [int], "coords": [(lon, lat)], "tags": {str: str}}
      result row: {"road_way_id": int, "structure_way_id": int, "method": str, "confidence": str}
                  plus rows with "structure_way_id": None and "unknown": True where a crossing can't be settled.
Until it exists these tests skip; at the release gate skipped counts as FAIL.
"""
import pytest

pu = pytest.importorskip("passes_under", reason="pipeline passes_under.derive not built yet (G5)")

TEST_FIXTURE = "TEST FIXTURE: synthetic grade separations"


def way(id_, nodes, coords, **tags):
    return {"id": id_, "nodes": nodes, "coords": coords, "tags": {"highway": "primary", **tags}}


# A bridge running west-east at y=0, layer 1; a road running south-north crossing under it at x=0.
BRIDGE = way(900000301, [1, 2], [(-0.001, 0.0), (0.001, 0.0)], bridge="yes", layer="1", maxheight="4.0")
ROAD_UNDER = way(900000302, [3, 4], [(0.0, -0.001), (0.0, 0.001)])
# Parallel road 4 m south of the bridge, never crossing it.
PARALLEL = way(900000303, [5, 6], [(-0.001, -0.000036), (0.001, -0.000036)])
# Approach road joining the bridge deck at node 2.
APPROACH = way(900000304, [2, 7], [(0.001, 0.0), (0.002, 0.0)])


def pairs(rows):
    return {(r["road_way_id"], r["structure_way_id"]) for r in rows if r.get("structure_way_id")}


def test_g5a_road_crossing_under_a_bridge_is_found():
    rows = pu.derive([BRIDGE, ROAD_UNDER])
    assert (900000302, 900000301) in pairs(rows)
    row = next(r for r in rows if r["road_way_id"] == 900000302 and r.get("structure_way_id") == 900000301)
    assert "snap" not in row["method"].lower()
    assert row["confidence"]


def test_g5b_parallel_road_near_but_not_crossing_is_not_under():
    rows = pu.derive([BRIDGE, PARALLEL])
    assert not any(r["road_way_id"] == 900000303 for r in rows if r.get("structure_way_id"))


def test_g5c_road_joining_the_deck_is_not_under_it():
    rows = pu.derive([BRIDGE, APPROACH])
    assert (900000304, 900000301) not in pairs(rows)


def test_g5d_crossing_with_no_layer_tags_is_unknown_not_a_guess():
    flat_bridge = dict(BRIDGE, tags={"highway": "primary", "bridge": "yes"})  # bridge but no layer
    plain = dict(BRIDGE, tags={"highway": "primary"})                         # no bridge, no layer
    for structure in (flat_bridge, plain):
        rows = pu.derive([structure, ROAD_UNDER])
        under = [r for r in rows if r["road_way_id"] == 900000302]
        # Either flagged unknown, or (for an explicit bridge=yes) recorded with a non-high confidence. Never silently dropped.
        if structure is plain:
            assert all(not r.get("structure_way_id") for r in under), "untagged crossing must not invent a structure"
        assert under, "a crossing without layer data must still be reported (as unknown)"
        assert any(r.get("unknown") or r.get("confidence") != "high" for r in under)


def test_g5e_tunnel_road_passes_under_the_road_above():
    tunnel = way(900000305, [8, 9], [(0.0, -0.001), (0.0, 0.001)], tunnel="yes", layer="-1", maxheight="4.2")
    surface = way(900000306, [10, 11], [(-0.001, 0.0), (0.001, 0.0)])
    rows = pu.derive([tunnel, surface])
    # The tunnel's own maxheight applies to traffic in it (a way's own limit); the surface road is not "under" anything.
    assert (900000306, 900000305) not in pairs(rows)
