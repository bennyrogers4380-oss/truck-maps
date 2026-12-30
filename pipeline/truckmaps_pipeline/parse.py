"""Parsing of OSM limit tags (keys and values) into SCHEMA.md v1 restriction fields.

Rules (SPEC safety 1, SCHEMA.md v1):
- Every height / mass / width / length tag variant and direction is its own row; the engine applies the lowest.
- `default`, `none`, `inf`, `unsigned`, `no_sign`, `below_default`, empty or unparseable values give value None
  (UNKNOWN), never "no limit". The raw text is always kept.
- Units are converted to metres / tonnes and the unit as written is recorded (raw_unit None = no unit written,
  the tag's documented default, m or t, was used).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

# base OSM key -> (store kind, axle_group, quantity)
BASE_KEYS: dict[str, tuple[str, str | None, str]] = {
    "maxheight": ("maxheight", None, "length"),
    "maxwidth": ("maxwidth", None, "length"),
    "maxlength": ("maxlength", None, "length"),
    "maxweight": ("maxweight", None, "mass"),
    "maxweightrating": ("maxweight", None, "mass"),  # stored as variant 'weightrating'
    "maxaxleload": ("maxaxleload", None, "mass"),
    "maxbogieweight": ("max_axle_group", "tandem", "mass"),
    "hgv": ("hgv_access", None, "access"),  # OSM truck access (EXPORT.md): raw value kept, value always None
}
# sub-keys read on 'hgv' (access) keys; any other sub-key (e.g. a network or note key) is not an access tag
HGV_PARTS = {"forward", "backward", "conditional", "lanes"}
DIRECTIONS = {"forward", "backward"}
# sub-keys that describe a tag rather than give a limit: not imported as limit rows
META_PARTS = {"note", "source", "description", "fixme", "url", "date", "check_date", "survey", "start_date",
              "end_date", "wikipedia", "wikidata", "ref", "name", "type", "image", "website", "unit"}
# vehicle-class sub-keys for vehicles that are not trucks: those limits do not apply to trucks, so they are not
# imported (hgv, goods, trailer, conditional etc. are). Counted as skipped by the loader.
NON_TRUCK_CLASSES = {"bus", "psv", "motorcar", "motorcycle", "moped", "mofa", "bicycle", "caravan", "coach",
                     "tourist_bus", "minibus", "taxi", "motorhome", "foot", "horse", "share_taxi", "school_bus"}
UNKNOWN_WORDS = {"default", "none", "inf", "infinity", "unsigned", "no_sign", "no", "below_default", "unknown",
                 "nolimit", "no_limit", "unlimited", ""}

FT = 0.3048
IN = 0.0254
SHORT_TON = 0.90718474
LONG_TON = 1.0160469088
LB = 0.00045359237


@dataclass
class TagKey:
    raw_tag: str
    base: str
    kind: str
    axle_group: str | None
    quantity: str           # 'length' or 'mass'
    variant: str | None     # e.g. 'physical', 'signed', 'hgv', 'hgv:conditional'
    direction: str          # 'both' | 'forward' | 'backward'
    conditional: bool
    lanes: bool = False


def parse_key(key: str) -> TagKey | None:
    """Parse an OSM key like 'maxweight:hgv:forward'. None if it is not a limit key we import."""
    parts = key.split(":")
    base = parts[0]
    if base not in BASE_KEYS:
        return None
    rest = parts[1:]
    if base == "hgv" and any(p not in HGV_PARTS for p in rest):
        return None
    if any(p in META_PARTS or p in NON_TRUCK_CLASSES for p in rest):
        return None
    direction = "both"
    variant_parts = []
    for p in rest:
        if p in DIRECTIONS:
            direction = p
        elif p == "":
            return None
        else:
            variant_parts.append(p)
    kind, axle_group, quantity = BASE_KEYS[base]
    if base == "maxweightrating":
        variant_parts.insert(0, "weightrating")
    variant = ":".join(variant_parts) if variant_parts else None
    return TagKey(key, base, kind, axle_group, quantity, variant, direction, "conditional" in variant_parts,
                  "lanes" in variant_parts)


_NUM = r"(\d+(?:\.\d+)?|\.\d+)"
_FTIN_RES = [
    # 13'6"  13'6''  13′6″  13'-6"  13' 6"
    re.compile(r"^" + _NUM + r"\s*(?:'|′|ft|feet|foot)\s*-?\s*" + _NUM + r"\s*(?:\"|''|″|in|inch|inches)?$"),
    # 13'  13 ft
    re.compile(r"^" + _NUM + r"\s*(?:'|′|ft|feet|foot)$"),
    # 6"  (inches only)
    re.compile(r"^" + _NUM + r"\s*(?:\"|''|″|in|inch|inches)$"),
]
_LEN_UNITS = {"m": 1.0, "metre": 1.0, "metres": 1.0, "meter": 1.0, "meters": 1.0, "cm": 0.01, "mm": 0.001,
              "km": 1000.0, "mi": 1609.344}
_MASS_UNITS = {"t": 1.0, "tonne": 1.0, "tonnes": 1.0, "ton": None, "tons": None,  # 'ton' is ambiguous -> unknown
               "kg": 0.001, "st": SHORT_TON, "lt": LONG_TON, "lb": LB, "lbs": LB}
_NUM_UNIT = re.compile(r"^" + _NUM + r"\s*([a-zA-Z]*)$")


def _unknown(raw_unit=None):
    return None, raw_unit


def parse_single(value: str, quantity: str) -> tuple[float | None, str | None]:
    """Parse one value (no ';', no '@'). Returns (value in m or t, or None = UNKNOWN; raw_unit as written)."""
    v = value.strip()
    if v.lower() in UNKNOWN_WORDS:
        return None, None
    if quantity == "length":
        if "'" in v or "′" in v or '"' in v or "″" in v or re.search(r"\d\s*(ft|feet|foot|in|inch)", v):
            for i, rx in enumerate(_FTIN_RES):
                m = rx.match(v)
                if m:
                    if i == 0:
                        metres = float(m.group(1)) * FT + float(m.group(2)) * IN
                    elif i == 1:
                        metres = float(m.group(1)) * FT
                    else:
                        metres = float(m.group(1)) * IN
                    return _positive(round(metres, 4)), "ft-in"
            return None, "ft-in"
    m = _NUM_UNIT.match(v)
    if not m:
        return None, None
    num = float(m.group(1))
    unit = m.group(2)
    if unit == "":
        return _positive(num), None
    table = _LEN_UNITS if quantity == "length" else _MASS_UNITS
    factor = table.get(unit.lower())  # 'T' is read as tonnes; 'ton(s)' is ambiguous -> UNKNOWN
    if factor is None:
        return None, unit
    return _positive(round(num * factor, 4)), unit


def _positive(x: float) -> float | None:
    return x if x > 0 else None


def split_semicolons(value: str) -> list[str]:
    """Split on ';' outside parentheses (OSM multi-value and conditional syntax)."""
    out, depth, cur = [], 0, []
    for ch in value:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == ";" and depth == 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    out.append("".join(cur))
    return [p.strip() for p in out if p.strip() != ""] or [""]


@dataclass
class ParsedValue:
    value: float | None
    raw_unit: str | None
    raw_value: str        # the full raw tag value
    condition: str | None
    part: int             # index for multi-part conditional values (0 for plain)


def parse_value(raw: str, key: TagKey) -> list[ParsedValue]:
    """Parse a tag value into one or more rows.

    Plain tags: one row. Several ';' values: one row with the lowest value if all parse, else None (UNKNOWN).
    ':conditional' tags: one row per 'VALUE @ (CONDITION)' part.
    Access ('hgv') tags: value is always None; the engine reads raw_value (yes/designated, no, anything else
    UNKNOWN). raw_value is the full tag text, so a conditional 'no @ (22:00-06:00)' never reads as a plain 'no'.
    """
    if key.quantity == "access":
        if key.conditional:
            out = []
            for i, part in enumerate(split_semicolons(raw)):
                cond = part.split("@", 1)[1].strip() if "@" in part else ""
                if cond.startswith("(") and cond.endswith(")"):
                    cond = cond[1:-1].strip()
                out.append(ParsedValue(None, None, raw, cond or "(unparsed)", i))
            return out
        return [ParsedValue(None, None, raw, None, 0)]
    if key.conditional:
        rows = []
        for i, part in enumerate(split_semicolons(raw)):
            if "@" in part:
                val, cond = part.split("@", 1)
                cond = cond.strip()
                if cond.startswith("(") and cond.endswith(")"):
                    cond = cond[1:-1].strip()
            else:
                val, cond = part, None
            num, unit = parse_single(val, key.quantity)
            rows.append(ParsedValue(num, unit, raw, cond if cond else "(unparsed)", i))
        return rows
    if key.lanes:
        # per-lane values 'a|b|c': a truck may use any lane, so the lowest known lane value applies;
        # empty lanes carry no value; any unparseable lane text is ignored only if another lane parses
        vals = [parse_single(p, key.quantity) for p in raw.split("|") if p.strip() != ""]
        known = [v for v in vals if v[0] is not None]
        if known:
            best = min(known, key=lambda p: p[0])
            return [ParsedValue(best[0], best[1], raw, None, 0)]
        return [ParsedValue(None, None, raw, None, 0)]
    parts = split_semicolons(raw)
    if len(parts) == 1:
        num, unit = parse_single(parts[0], key.quantity)
        return [ParsedValue(num, unit, raw, None, 0)]
    parsed = [parse_single(p, key.quantity) for p in parts]
    if all(p[0] is not None for p in parsed):
        best = min(parsed, key=lambda p: p[0])
        return [ParsedValue(best[0], best[1], raw, None, 0)]
    return [ParsedValue(None, None, raw, None, 0)]


def limit_rows_from_tags(tags: dict[str, str], access: bool = True):
    """Yield (TagKey, ParsedValue) for every limit tag in an OSM tag dict. access=False skips 'hgv' access keys
    (used for tags on nodes: an access tag on one node is a barrier, not a rule for every way through it)."""
    for k, v in tags.items():
        key = parse_key(k)
        if key is None or (not access and key.kind == "hgv_access"):
            continue
        for pv in parse_value(v, key):
            yield key, pv


def parse_layer(raw: str | None) -> int | None:
    """OSM layer as int, or None when missing or not a plain integer (never inferred)."""
    if raw is None:
        return None
    s = raw.strip()
    if re.fullmatch(r"[+-]?\d+", s):
        return int(s)
    return None
