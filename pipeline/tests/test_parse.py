import pytest

from truckmaps_pipeline.parse import limit_rows_from_tags, parse_key, parse_layer, parse_single, parse_value


def rows(tags):
    return [(k.raw_tag, k.kind, k.variant, k.direction, k.axle_group, pv.value, pv.raw_unit, pv.raw_value,
             pv.condition) for k, pv in limit_rows_from_tags(tags)]


@pytest.mark.parametrize("raw,expected,unit", [
    ("4.2", 4.2, None), ("4.2 m", 4.2, "m"), ("4.2m", 4.2, "m"), ("420 cm", 4.2, "cm"),
    ("13'6\"", 4.1148, "ft-in"), ("13'6''", 4.1148, "ft-in"), ("13' 6\"", 4.1148, "ft-in"),
    ("13 ft 6 in", 4.1148, "ft-in"), ("14'", 4.2672, "ft-in"), ("13′6″", 4.1148, "ft-in"),
])
def test_length_units(raw, expected, unit):
    v, u = parse_single(raw, "length")
    assert v == pytest.approx(expected, abs=1e-4)
    assert u == unit


@pytest.mark.parametrize("raw,expected,unit", [
    ("42.5", 42.5, None), ("15 t", 15.0, "t"), ("15t", 15.0, "t"), ("15 T", 15.0, "T"),
    ("15000 kg", 15.0, "kg"), ("10 st", 9.0718, "st"), ("20000 lbs", 9.0718, "lbs"),
])
def test_mass_units(raw, expected, unit):
    v, u = parse_single(raw, "mass")
    assert v == pytest.approx(expected, abs=1e-3)
    assert u == unit


@pytest.mark.parametrize("raw", ["default", "none", "inf", "unsigned", "no_sign", "below_default", "no", "",
                                 "4,2", "abc", "4.2 furlongs", "-3", "0", "10 tons", "13'x", "< 4.6"])
def test_unknown_values_are_null(raw):
    v, _ = parse_single(raw, "length")
    assert v is None
    v, _ = parse_single(raw, "mass")
    assert v is None


def test_default_none_inf_keep_raw_text_and_give_null():
    r = rows({"maxheight": "default", "maxweight": "inf", "maxaxleload": "none"})
    assert {(x[0], x[5], x[7]) for x in r} == {("maxheight", None, "default"), ("maxweight", None, "inf"),
                                              ("maxaxleload", None, "none")}


def test_variants_and_directions_are_separate_rows():
    r = rows({"maxheight": "4.5", "maxheight:physical": "4.3", "maxheight:signed": "4.2",
              "maxweight:hgv:forward": "15", "maxweight:backward": "20", "maxwidth": "2.5", "maxlength": "12"})
    got = {(x[0], x[1], x[2], x[3], x[5]) for x in r}
    assert got == {
        ("maxheight", "maxheight", None, "both", 4.5),
        ("maxheight:physical", "maxheight", "physical", "both", 4.3),
        ("maxheight:signed", "maxheight", "signed", "both", 4.2),
        ("maxweight:hgv:forward", "maxweight", "hgv", "forward", 15.0),
        ("maxweight:backward", "maxweight", None, "backward", 20.0),
        ("maxwidth", "maxwidth", None, "both", 2.5),
        ("maxlength", "maxlength", None, "both", 12.0),
    }


def test_gross_single_axle_and_axle_group_stay_separate():
    r = rows({"maxweight": "42.5", "maxaxleload": "9", "maxbogieweight": "16.5"})
    kinds = {(x[1], x[4]) for x in r}
    assert kinds == {("maxweight", None), ("maxaxleload", None), ("max_axle_group", "tandem")}


def test_conditional_rows_one_per_part():
    k = parse_key("maxweight:conditional")
    pv = parse_value("5 @ (17:30-07:00); none @ destination", k)
    assert [(p.value, p.condition, p.part) for p in pv] == [(5.0, "17:30-07:00", 0), (None, "destination", 1)]
    assert k.variant == "conditional"


def test_lanes_lowest_known_value():
    k = parse_key("maxheight:lanes")
    assert parse_value("3.2|none|none", k)[0].value == 3.2
    assert parse_value("3.8||", k)[0].value == 3.8
    assert parse_value("none|default", k)[0].value is None


def test_multi_value_semicolon_lowest_or_unknown():
    k = parse_key("maxheight")
    assert parse_value("4.5;4.2", k)[0].value == 4.2
    assert parse_value("4.5;abc", k)[0].value is None


def test_non_limit_keys_ignored():
    for key in ("maxheight:note", "maxweight:source", "maxspeed", "maxheightx", "height", "maxweight:date"):
        assert parse_key(key) is None


def test_layer_never_inferred():
    assert parse_layer(None) is None
    assert parse_layer("1") == 1
    assert parse_layer("-1") == -1
    assert parse_layer("1;2") is None
    assert parse_layer("high") is None


def test_non_truck_vehicle_class_limits_not_imported():
    assert parse_key("maxweight:bus") is None
    assert parse_key("maxheight:motorcar") is None
    assert parse_key("maxweight:hgv").variant == "hgv"
    assert parse_key("maxweight:goods:conditional").variant == "goods:conditional"


# ---- hgv=* access (kind hgv_access): raw value kept, value always None; the engine reads rawValue
def test_hgv_access_rows_keep_raw_value_and_direction():
    r = rows({"hgv": "no", "hgv:forward": "destination", "hgv:backward": "yes"})
    assert sorted((x[1], x[2], x[3], x[5], x[7]) for x in r) == [
        ("hgv_access", None, "backward", None, "yes"), ("hgv_access", None, "both", None, "no"),
        ("hgv_access", None, "forward", None, "destination")]


def test_hgv_conditional_own_row_never_reads_as_plain_no():
    r = rows({"hgv:conditional": "no @ (22:00-06:00); delivery @ (Mo-Fr 07:00-09:00)"})
    assert [(x[1], x[2], x[5], x[8]) for x in r] == [("hgv_access", "conditional", None, "22:00-06:00"),
                                                      ("hgv_access", "conditional", None, "Mo-Fr 07:00-09:00")]
    assert all(x[7] == "no @ (22:00-06:00); delivery @ (Mo-Fr 07:00-09:00)" for x in r)  # full text: UNKNOWN
    assert rows({"hgv:forward:conditional": "no @ wet"})[0][2:4] == ("conditional", "forward")


def test_hgv_other_subkeys_and_nodes_not_imported():
    assert rows({"hgv:note": "x", "hgv:national_network": "yes", "maxweight:hgv": "15"}) == [
        ("maxweight:hgv", "maxweight", "hgv", "both", None, 15.0, None, "15", None)]
    assert list(limit_rows_from_tags({"hgv": "no", "maxheight": "4"}, access=False))[0][0].kind == "maxheight"
    assert len(list(limit_rows_from_tags({"hgv": "no"}, access=False))) == 0


def test_barrier_below_road_gives_no_row_even_with_shared_node_or_untagged_ramp():
    from truckmaps_pipeline import passes_under as pu
    road = pu.way_attrs({"highway": "residential"})
    ramp = pu.way_attrs({"highway": "motorway_link"})
    low = pu.way_attrs({"landuse": "residential", "layer": "-1"})
    jersey = pu.way_attrs({"barrier": "jersey_barrier", "layer": "-1"})
    assert pu.classify(road, low, True) is None            # landuse outline sharing a node with the road
    assert pu.classify(ramp, jersey, False) is None        # tunnel-portal barrier beside an untagged ramp
    up = pu.way_attrs({"barrier": "wall", "layer": "1"})
    assert pu.classify(ramp, up, False)["method"] == "barrier_only"   # above or unknown: still kept
