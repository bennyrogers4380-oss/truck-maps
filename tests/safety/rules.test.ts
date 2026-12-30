// Release-blocking safety specs: one block per SPEC safety rule. IDs match tests/TEST_PLAN.md.
import { describe, expect, it } from 'vitest';
import { READY, engine } from './adapter';
import { bridge, failing, hanging, ok, r, rigid, road, semi, under } from './fixtures';

const d = describe.skipIf(!READY);
const BANNED = /\b(safe|safely|safer|legal|legally|compliant|cleared|approved for your)\b/i;

d('R1 missing data is UNKNOWN, never safe', () => {
  it('R1-01/05 bridge with no limit data => UNKNOWN_ITEMS, never clear', async () => {
    const res = await engine.checkRoute([road(900000001), bridge(900000002)], semi,
      ok([r({ osmWayId: 900000002, kind: 'maxweight', value: null })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
    expect(res.findings.some(f => f.osmWayId === 900000002 && f.result === 'unknown')).toBe(true);
  });
  it('R1-01b bridge with no restriction row at all => UNKNOWN, not within', async () => {
    const res = await engine.checkRoute([bridge(900000003)], semi, ok([r({ osmWayId: 1, kind: 'maxheight', value: 9 })]));
    expect(res.status).not.toBe('NO_KNOWN_RESTRICTION');
  });
  it('R1-02 no value carried over from a neighbouring bridge', async () => {
    const res = await engine.checkRoute([bridge(900000004), bridge(900000005)], semi, ok([
      r({ osmWayId: 900000004, kind: 'maxweight', value: 50 }),
      r({ osmWayId: 900000005, kind: 'maxweight', value: null }),
    ]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
    expect(res.findings.find(f => f.osmWayId === 900000005)?.result).toBe('unknown');
  });
  it('R1-03 underpass with no maxheight => UNKNOWN', async () => {
    const res = await engine.checkRoute([under(900000006, 900000007)], rigid,
      ok([r({ osmWayId: 900000007, kind: 'maxheight', value: null })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });
  it.each(['default', 'signed', 'unknown', 'below_default', 'none', 'abc', '', '4,,2'])(
    'R1-04 unreadable maxheight %j parses to null (unknown), never unlimited', raw => {
      expect(engine.parseLimit('maxheight', raw)).toBeNull();
    });
  // Real SEQ OSM has maxweight=inf on 12 ways (2026-12-30 pull): no cited "no limit" source, so UNKNOWN.
  it.each(['inf', 'none', 'default', 'signed'])('R1-04 maxweight %j parses to null', raw => {
    expect(engine.parseLimit('maxweight', raw)).toBeNull();
  });
  it('R1-07 vehicle height not entered => not clear on a height-limited route', async () => {
    const res = await engine.checkRoute([under(900000008, 900000009)], { ...rigid, heightM: null },
      ok([r({ osmWayId: 900000009, kind: 'maxheight', value: 4.0 })]));
    expect(['UNKNOWN_ITEMS', 'UNVERIFIED', 'BLOCKED']).toContain(res.status);
  });
});

d('R2 never "safe" or "legal"; say "No known restriction found"', () => {
  it('R2-02 clear route uses the agreed wording', async () => {
    const res = await engine.checkRoute([bridge(900000010)], rigid,
      ok([r({ osmWayId: 900000010, kind: 'maxweight', value: 40 })]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    expect(res.message).toContain('No known restriction found');
  });
  it('R2-01 no banned words in any engine message, whatever the status', async () => {
    const cases = [
      ok([r({ osmWayId: 900000011, kind: 'maxweight', value: 40 })]),
      ok([r({ osmWayId: 900000011, kind: 'maxweight', value: 10 })]),
      ok([r({ osmWayId: 900000011, kind: 'maxweight', value: null })]),
      failing,
    ];
    for (const load of cases) {
      const res = await engine.checkRoute([bridge(900000011)], rigid, load);
      for (const t of [res.message, ...res.findings.map(f => f.message)]) expect(t).not.toMatch(BANNED);
    }
  });
});

d('R3 exceeded known limit blocks, no override', () => {
  it('R3-01 1 cm over maxheight => BLOCKED', async () => {
    const res = await engine.checkRoute([under(900000012, 900000013)], rigid,
      ok([r({ osmWayId: 900000013, kind: 'maxheight', value: 4.29 })]));
    expect(res.status).toBe('BLOCKED');
  });
  it.each([
    ['maxweight', 20], ['maxaxleload', 5], ['maxwidth', 2.4], ['maxlength', 10],
  ] as const)('R3-03 %s exceeded => BLOCKED with the element named', async (kind, value) => {
    const edge = kind === 'maxweight' || kind === 'maxaxleload' ? bridge(900000014) : road(900000014);
    const res = await engine.checkRoute([edge], rigid, ok([r({ osmWayId: 900000014, kind, value })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.findings.some(f => f.result === 'exceeded' && f.osmWayId === 900000014)).toBe(true);
  });
  it('R3-04 units: 13\'6" = 4.11 m; 4,2 m = 4.2; 5 t = 5', () => {
    expect(engine.parseLimit('maxheight', '13\'6"')).toBeCloseTo(4.115, 2);
    expect(engine.parseLimit('maxheight', '4.2 m')).toBeCloseTo(4.2);
    expect(engine.parseLimit('maxweight', '5 t')).toBeCloseTo(5);
    expect(engine.parseLimit('maxweight', '5000 kg')).toBeCloseTo(5);
  });
  it('R3-02 exactly at the posted limit => not blocked, flagged "At the posted limit"', async () => {
    const res = await engine.checkRoute([under(900000040, 900000041)], rigid,
      ok([r({ osmWayId: 900000041, kind: 'maxheight', value: 4.3 })]));
    expect(res.status).not.toBe('BLOCKED');
    const f = res.findings.find(f => f.osmWayId === 900000041);
    expect(f?.result).toBe('at_limit');
    expect(f?.message).toContain('At the posted limit');
  });
  it('R3-02 within the user clearance margin => at_limit; default margin is 0 (no hidden margin)', async () => {
    const load = ok([r({ osmWayId: 900000043, kind: 'maxheight', value: 4.4 })]);
    const withMargin = await engine.checkRoute([under(900000042, 900000043)], rigid, load, { clearanceMarginM: 0.2 });
    expect(withMargin.findings.find(f => f.osmWayId === 900000043)?.result).toBe('at_limit');
    const noMargin = await engine.checkRoute([under(900000042, 900000043)], rigid, load);
    expect(noMargin.findings.find(f => f.osmWayId === 900000043)?.result).toBe('within');
  });
  it('R3-02 the margin never makes an exceeded limit pass', async () => {
    const res = await engine.checkRoute([under(900000044, 900000045)], rigid,
      ok([r({ osmWayId: 900000045, kind: 'maxheight', value: 4.29 })]), { clearanceMarginM: 0.5 });
    expect(res.status).toBe('BLOCKED');
  });
  it('R3-07 a blocked route offers no start/override action', async () => {
    const res = await engine.checkRoute([under(900000015, 900000016)], rigid,
      ok([r({ osmWayId: 900000016, kind: 'maxheight', value: 3.5 })]));
    expect(res.status).toBe('BLOCKED');
    for (const a of res.actions) expect(a).not.toMatch(/start|go|override|ignore|anyway|continue/i);
  });
  it('R3 blocked beats unknown and failure info on the same route', async () => {
    const res = await engine.checkRoute([under(900000017, 900000018), bridge(900000019)], rigid, ok([
      r({ osmWayId: 900000018, kind: 'maxheight', value: 3.5 }),
      r({ osmWayId: 900000019, kind: 'maxweight', value: null }),
    ]));
    expect(res.status).toBe('BLOCKED');
  });
});

d('R4 failed check or data load => UNVERIFIED', () => {
  it('R4-01 store throws => UNVERIFIED with the agreed wording', async () => {
    const res = await engine.checkRoute([bridge(900000020)], rigid, failing);
    expect(res.status).toBe('UNVERIFIED');
    expect(res.message).toContain('Unverified: checks could not run');
  });
  it('R4-02 store hangs past the timeout => UNVERIFIED', async () => {
    const res = await engine.checkRoute([bridge(900000021)], rigid, hanging, { timeoutMs: 200 });
    expect(res.status).toBe('UNVERIFIED');
  }, 5000);
  it('R4-06 empty store for the whole corridor => UNVERIFIED, not clear', async () => {
    const res = await engine.checkRoute([road(900000022), bridge(900000023)], rigid, ok([]));
    expect(res.status).toBe('UNVERIFIED');
  });
});

d('R5 provenance on every restriction', () => {
  it('R5-04 every finding tied to a restriction carries source, licence, date and confidence', async () => {
    const res = await engine.checkRoute([bridge(900000024), under(900000025, 900000026)], semi, ok([
      r({ osmWayId: 900000024, kind: 'maxweight', value: 30 }),
      r({ osmWayId: 900000026, kind: 'maxheight', value: null }),
    ]));
    for (const f of res.findings.filter(f => f.restrictionId)) {
      expect(f.provenance?.source).toBeTruthy();
      expect(f.provenance?.licence).toBeTruthy();
      expect(f.provenance?.retrievedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(f.provenance?.confidence).toBeTruthy();
    }
  });
  it('R5-02 a restriction with missing provenance is not trusted as clear', async () => {
    const bad = { ...r({ osmWayId: 900000027, kind: 'maxweight', value: 40 }), provenance: undefined as never };
    const res = await engine.checkRoute([bridge(900000027)], rigid, ok([bad]));
    expect(res.status).not.toBe('NO_KNOWN_RESTRICTION');
  });
  it('R5-05 TMR special-purpose-vehicle limits are not applied to an ordinary semi', async () => {
    const spv = r({ osmWayId: 900000028, kind: 'maxweight', value: 20, appliesTo: 'special_purpose_vehicles' });
    const res = await engine.checkRoute([bridge(900000028)], semi, ok([
      r({ osmWayId: 900000028, kind: 'maxweight', value: 45 }), spv,
    ]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    // Lead, 2026-12-30: SPV restrictions are not shown to ordinary trucks in M1.
    expect(res.findings.some(f => f.restrictionId === spv.id)).toBe(false);
  });
});

d('Over vs under (SPEC routing 4, only what SPEC says so far)', () => {
  // OSM: maxheight tagged on a way limits traffic ON that way. On a bridge that means trusses, towers or
  // portals over the deck (real SEQ case: Walter Taylor Bridge, way 5979167, maxheight=4.6). It must apply
  // to vehicles driving over the bridge. Applying it to the road underneath as well only over-blocks
  // (allowed) until item 4 of the brief says how under-clearance is stored. (QA, 2026-12-30)
  it('V-04 a bridge\'s own maxheight applies to vehicles driving over it', async () => {
    const res = await engine.checkRoute([bridge(900000030)], rigid, ok([
      r({ osmWayId: 900000030, kind: 'maxheight', value: 3.0 }),
      r({ osmWayId: 900000030, kind: 'maxweight', value: 40 }),
    ]));
    expect(res.status).toBe('BLOCKED');
  });
  it('V-04 a structure\'s maxheight applies to the road passing under it', async () => {
    const res = await engine.checkRoute([under(900000031, 900000030)], rigid,
      ok([r({ osmWayId: 900000030, kind: 'maxheight', value: 3.0 })]));
    expect(res.status).toBe('BLOCKED');
  });
  it('V-04 mass limit on a bridge does not apply to the road passing under it', async () => {
    const res = await engine.checkRoute([under(900000032, 900000033)], semi, ok([
      r({ osmWayId: 900000032, kind: 'maxheight', value: 5.0 }),   // clearance on the road below (U-03)
      r({ osmWayId: 900000033, kind: 'maxweight', value: 10 }),
      r({ osmWayId: 900000033, kind: 'maxheight', value: 5.0 }),
    ]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });
});
