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


# --- D&R rule (2026-12-30, via the lead): an untagged road (no bridge/tunnel/covered/layer) crossing a structure with
# layer >= 1 and no shared node passes UNDER it (OSM default layer 0), confidence medium, method implicit_layer0.
# It may only ADD a structure over a road; it must never drop a crossing or clear one.

def raw(id_, nodes, coords, **tags):
    """A way with exactly these tags (no default highway tag)."""
    return {"id": id_, "nodes": nodes, "coords": coords, "tags": dict(tags)}


def rows_for(rows, road):
    return [r for r in rows if r["road_way_id"] == road]


def test_g5f_implicit_layer0_is_under_with_medium_confidence():
    rows = pu.derive([BRIDGE, ROAD_UNDER])
    row = next(r for r in rows if r["road_way_id"] == 900000302 and r.get("structure_way_id") == 900000301)
    assert row["method"] == "implicit_layer0"
    assert row["confidence"] == "medium"
    # Direction: the bridge is never recorded as passing under the untagged road.
    assert (900000301, 900000302) not in pairs(rows)


@pytest.mark.parametrize("tags", [
    {"railway": "rail", "bridge": "yes", "layer": "1"},                     # QR rail overbridge: SEQ's classic low bridge
    {"highway": "footway", "bridge": "yes", "layer": "1"},                  # pedestrian overpass
    {"highway": "cycleway", "bridge": "yes", "layer": "1"},
    {"man_made": "bridge", "layer": "1"},                                   # bridge outline area/way
])
def test_g5g_non_road_structures_overhead_are_found(tags):
    structure = raw(900000310, [20, 21], [(-0.001, 0.0), (0.001, 0.0)], **tags)
    rows = pu.derive([structure, ROAD_UNDER])
    assert (900000302, 900000310) in pairs(rows), f"road under a {tags} structure must be recorded"


def test_g5h_untagged_elevated_ramp_crossing_untagged_road_is_unknown_both_ways():
    # An on-ramp mapped without bridge/layer tags crossing a road with no shared node: which is on top is unknown.
    ramp = way(900000311, [22, 23], [(-0.001, 0.0), (0.001, 0.0)], highway="motorway_link")
    rows = pu.derive([ramp, ROAD_UNDER])
    for road in (900000302, 900000311):
        mine = rows_for(rows, road)
        assert mine, f"way {road}: crossing dropped"
        assert all(r.get("unknown") and not r.get("structure_way_id") for r in mine), "no guess which is on top"


def test_g5i_ramp_with_layer_but_no_bridge_tag_is_a_structure():
    ramp = way(900000312, [24, 25], [(-0.001, 0.0), (0.001, 0.0)], highway="motorway_link", layer="1")
    rows = pu.derive([ramp, ROAD_UNDER])
    assert (900000302, 900000312) in pairs(rows)


def test_g5j_equal_layers_are_unknown_not_under():
    ramp = way(900000313, [26, 27], [(0.0, -0.001), (0.0, 0.001)], highway="motorway_link", layer="1")
    rows = pu.derive([BRIDGE, ramp])   # both layer 1, crossing, no shared node
    assert (900000313, 900000301) not in pairs(rows) and (900000301, 900000313) not in pairs(rows)
    assert any(r.get("unknown") for r in rows_for(rows, 900000313))


def test_g5k_road_with_a_tag_is_not_implicit():
    # The implicit rule is only for untagged roads: a road tagged layer=1 under a layer=2 bridge is layer-based, high.
    high = dict(BRIDGE, id=900000314, tags={**BRIDGE["tags"], "layer": "2"})
    mid = way(900000315, [28, 29], [(0.0, -0.001), (0.0, 0.001)], layer="1")
    rows = pu.derive([high, mid])
    row = next(r for r in rows if r["road_way_id"] == 900000315 and r.get("structure_way_id") == 900000314)
    assert row["method"] != "implicit_layer0"


def test_g5l_shared_node_with_a_layered_structure_is_never_implicit_under():
    # A road sharing a node with a layer-1 bridge is a junction (or a mapping error), never an implicit crossing under.
    joined = way(900000316, [3, 2], [(0.0, -0.001), (0.001, 0.0)])
    rows = pu.derive([BRIDGE, joined])
    assert not any(r.get("method") == "implicit_layer0" for r in rows_for(rows, 900000316))


# --- QA decision (2026-12-30): barrier/landuse ways (bridge parapets: layer=1 wall, fence, railing) are not overhead
# structures. Drop such a crossing ONLY when a real structure (bridge, building, man_made, etc.) covers the same
# crossing of that road; a barrier with no structure there stays reported as unknown (the bridge may be unmapped).

def test_g5m_parapet_on_a_mapped_bridge_is_dropped():
    parapet = raw(900000320, [30, 31], [(-0.001, 0.00001), (0.001, 0.00001)], barrier="wall", layer="1")
    rows = pu.derive([BRIDGE, parapet, ROAD_UNDER])
    assert (900000302, 900000301) in pairs(rows), "the bridge itself is still over the road"
    assert not any(r.get("structure_way_id") == 900000320 or r.get("otherWay") == 900000320 for r in rows), "parapet noise"


@pytest.mark.parametrize("tags", [{"barrier": "wall", "layer": "1"}, {"barrier": "fence", "layer": "1"},
                                  {"landuse": "railway", "layer": "1"}])
def test_g5n_barrier_with_no_structure_there_is_kept_as_unknown(tags):
    lone = raw(900000321, [32, 33], [(-0.001, 0.0), (0.001, 0.0)], **tags)
    mine = rows_for(pu.derive([lone, ROAD_UNDER]), 900000302)
    assert mine, "a layer=1 barrier over a road with no mapped bridge must not vanish (the bridge may be unmapped)"
    assert any(r.get("unknown") or r.get("structure_way_id") == 900000321 for r in mine)


def test_g5o_barrier_on_a_lower_layer_than_the_road_is_never_overhead():
    # e.g. jersey barriers (layer=-1) lining a tunnel portal beside an untagged (layer 0) ramp: nothing above the road.
    for tags in ({"barrier": "jersey_barrier", "layer": "-1"}, {"landuse": "residential", "layer": "-1"}):
        low = raw(900000322, [34, 35], [(-0.001, 0.0), (0.001, 0.0)], **tags)
        assert not rows_for(pu.derive([low, ROAD_UNDER]), 900000302), f"{tags} is below the road, not over it"


def test_g5p_negative_barrier_over_a_road_with_no_layer_stays_unknown():
    # QA review of #25 (2026-12-30): an untagged ramp (highway=*_link, no layer) has an UNKNOWN layer: it may be in a
    # cutting below a deck whose only trace is a layer=-1 parapet/barrier. Never clear its height on that guess.
    ramp = way(900000323, [36, 37], [(0.0, -0.001), (0.0, 0.001)], highway="motorway_link")
    low = raw(900000324, [38, 39], [(-0.001, 0.0), (0.001, 0.0)], barrier="jersey_barrier", layer="-1")
    mine = rows_for(pu.derive([low, ramp]), 900000323)
    assert mine and all(r.get("unknown") for r in mine), "road layer unknown => the crossing stays unknown"
