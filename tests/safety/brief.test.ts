// Release-blocking specs for Ben's full brief (Routing logic 4-9, Required tests). IDs match TEST_PLAN section 7.
// TEST FIXTURE data only (synthetic way IDs 9000002xx).
import { describe, expect, it } from 'vitest';
import { READY, engine } from './adapter';
import { FIX, bridge, failing, ok, r, rigid, road, semi, under } from './fixtures';
import type { Edge, Provenance, Vehicle } from './contract';

const d = describe.skipIf(!READY);
const src = (s: string): Provenance => ({ ...FIX, source: `TEST FIXTURE: ${s}` });

d('G1 per-segment PASS/BLOCKED/UNKNOWN with reason and source (Routing logic 8)', () => {
  const edges = [road(900000201), bridge(900000202), under(900000203, 900000204), road(900000205)];
  const load = ok([
    r({ osmWayId: 900000201, kind: 'maxweight', value: 50 }),
    r({ osmWayId: 900000202, kind: 'maxweight', value: null }),     // unknown
    r({ osmWayId: 900000204, kind: 'maxheight', value: 3.5 }),      // blocks a 4.3 m rigid
    r({ osmWayId: 900000205, kind: 'maxheight', value: 5.0 }),
  ]);
  it('S-01 exactly one segment per input edge, in order', async () => {
    const res = await engine.checkRoute(edges, rigid, load);
    expect(res.segments.map(s => s.edgeIndex)).toEqual([0, 1, 2, 3]);
    expect(res.segments.map(s => s.osmWayId)).toEqual(edges.map(e => e.osmWayId));
  });
  it('S-01b each segment gets the right status', async () => {
    const res = await engine.checkRoute(edges, rigid, load);
    expect(res.segments.map(s => s.status)).toEqual(['PASS', 'UNKNOWN', 'BLOCKED', 'PASS']);
  });
  it('S-02 route status is derived from segments', async () => {
    expect((await engine.checkRoute(edges, rigid, load)).status).toBe('BLOCKED');
    const noBlock = await engine.checkRoute(edges.filter((_, i) => i !== 2), rigid, load);
    expect(noBlock.status).toBe('UNKNOWN_ITEMS');
    const clear = await engine.checkRoute([edges[0], edges[3]], rigid, load);
    expect(clear.status).toBe('NO_KNOWN_RESTRICTION');
    expect(clear.segments.every(s => s.status === 'PASS')).toBe(true);
  });
  it('S-03 every BLOCKED/UNKNOWN segment has a reason and a source', async () => {
    const res = await engine.checkRoute(edges, rigid, load);
    for (const s of res.segments.filter(s => s.status !== 'PASS')) {
      expect(s.reasons.length).toBeGreaterThan(0);
      expect(s.sources.length).toBeGreaterThan(0);
      for (const p of s.sources) expect(p.source && p.licence && p.retrievedAt && p.confidence).toBeTruthy();
    }
  });
  it('S-04 a bridge with no restriction row at all is UNKNOWN, never PASS', async () => {
    const res = await engine.checkRoute([road(900000201), bridge(900000206)], rigid,
      ok([r({ osmWayId: 900000201, kind: 'maxweight', value: 50 })]));
    expect(res.segments[1].status).toBe('UNKNOWN');
    expect(res.segments[1].reasons.length).toBeGreaterThan(0);
  });
  it('S-05 a failed check never leaves any segment PASS', async () => {
    const res = await engine.checkRoute(edges, rigid, failing);
    expect(res.status).toBe('UNVERIFIED');
    expect(res.segments.length).toBe(edges.length);
    expect(res.segments.some(s => s.status === 'PASS')).toBe(false);
  });
  it('S-06 no "safe"/"legal" or "PASS" wording in reasons (internal status only)', async () => {
    const res = await engine.checkRoute(edges, rigid, load);
    for (const t of res.segments.flatMap(s => s.reasons)) expect(t).not.toMatch(/\b(safe|legal|pass(ed)?)\b/i);
  });
});

d('G2 conflicting limits: stricter wins and is flagged with every source', () => {
  it('C-01 OSM 4.6 vs another source 4.4 on one structure => 4.4 applied, conflict flagged, both sources', async () => {
    const osm = r({ osmWayId: 900000210, kind: 'maxheight', value: 4.6, provenance: src('OSM-like source') });
    const tmr = r({ osmWayId: 900000210, kind: 'maxheight', value: 4.4, provenance: src('TMR-like source') });
    const tall: Vehicle = { ...rigid, heightM: 4.5 };
    const res = await engine.checkRoute([under(900000211, 900000210)], tall, ok([osm, tmr]));
    expect(res.status).toBe('BLOCKED');
    const f = res.findings.find(f => f.conflict);
    expect(f?.conflict?.values.sort()).toEqual([4.4, 4.6]);
    expect(f?.conflict?.sources.map(p => p.source).sort()).toEqual([osm.provenance.source, tmr.provenance.source].sort());
    expect(f?.message).toMatch(/4\.4/);
  });
  it('C-02 three values: every source named, lowest used', async () => {
    const vals = [30, 25, 28];
    const rs = vals.map((v, i) => r({ osmWayId: 900000212, kind: 'maxweight', value: v, provenance: src(`source ${i}`) }));
    const res = await engine.checkRoute([bridge(900000212)], { ...rigid, grossMassT: 26 }, ok(rs));
    expect(res.status).toBe('BLOCKED');   // 26 t > 25 t
    expect(res.findings.find(f => f.conflict)?.conflict?.sources.length).toBe(3);
  });
  it('C-03 known value vs unknown value for the same thing => the known limit still applies, never ignored', async () => {
    const res = await engine.checkRoute([bridge(900000213)], semi, ok([
      r({ osmWayId: 900000213, kind: 'maxweight', value: 20 }),
      r({ osmWayId: 900000213, kind: 'maxweight', value: null }),
    ]));
    expect(res.status).toBe('BLOCKED');
  });
  it('C-04 equal duplicate values are not a conflict', async () => {
    const res = await engine.checkRoute([bridge(900000214)], rigid, ok([
      r({ osmWayId: 900000214, kind: 'maxweight', value: 40, provenance: src('a') }),
      r({ osmWayId: 900000214, kind: 'maxweight', value: 40, provenance: src('b') }),
    ]));
    expect(res.findings.some(f => f.conflict)).toBe(false);
  });
});

d('G3 gross, single axle and axle group kept separate (Routing logic 7)', () => {
  it('A-01 axle group over its limit while gross passes => BLOCKED naming the group', async () => {
    const res = await engine.checkRoute([bridge(900000220)], semi, ok([
      r({ osmWayId: 900000220, kind: 'maxweight', value: 50 }),                          // gross 42.5 passes
      r({ osmWayId: 900000220, kind: 'max_axle_group', value: 18, groupType: 'tri' }),   // tri 20 t > 18
    ]));
    expect(res.status).toBe('BLOCKED');
    const f = res.findings.find(f => f.result === 'exceeded');
    expect(f?.kind).toBe('max_axle_group');
    expect(f?.message).toMatch(/tri/i);
  });
  // Rigid: steer single 6 t, rear tandem 16 t. Only group masses are entered, so how a group's mass splits over its
  // axles is not known (R1: never infer). QA review of PR #7, 2026-12-30: an even split is a lower bound only.
  it('A-02 single-axle limit is not compared with a group total; an unknown split within a group => UNKNOWN', async () => {
    // 9 t limit: steer 6 t is within; tandem 16 t, shared evenly 8 t, but one axle could carry more than 9 t.
    const res = await engine.checkRoute([bridge(900000221)], rigid, ok([
      r({ osmWayId: 900000221, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000221, kind: 'maxaxleload', value: 9 }),
    ]));
    expect(res.status).not.toBe('BLOCKED');           // 16 t tandem total is not compared with the 9 t limit
    expect(res.segments[0].status).toBe('UNKNOWN');   // but it is not shown as clear either
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });
  it('A-02b every axle certainly within (group total at or under the single-axle limit) => no known restriction', async () => {
    const res = await engine.checkRoute([bridge(900000226)], rigid, ok([
      r({ osmWayId: 900000226, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000226, kind: 'maxaxleload', value: 17 }),
    ]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });
  it('A-02c even share over the single-axle limit => BLOCKED (some axle is certainly over)', async () => {
    const res = await engine.checkRoute([bridge(900000227)], rigid, ok([
      r({ osmWayId: 900000227, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000227, kind: 'maxaxleload', value: 7.5 }),
    ]));
    expect(res.status).toBe('BLOCKED');
  });
  it('A-03 group limit only applies to groups of its type', async () => {
    const res = await engine.checkRoute([bridge(900000222)], rigid, ok([
      r({ osmWayId: 900000222, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000222, kind: 'max_axle_group', value: 10, groupType: 'tri' }),   // rigid has no tri group
    ]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });
  it('A-04 gross over while every axle passes => BLOCKED on gross', async () => {
    const res = await engine.checkRoute([bridge(900000223)], semi, ok([
      r({ osmWayId: 900000223, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000223, kind: 'max_axle_group', value: 25, groupType: 'tri' }),
    ]));
    expect(res.findings.find(f => f.result === 'exceeded')?.kind).toBe('maxweight');
  });
  it('A-05 axle data not entered => an axle limit gives UNKNOWN, never a default', async () => {
    const res = await engine.checkRoute([bridge(900000224)], { ...semi, axleGroups: null }, ok([
      r({ osmWayId: 900000224, kind: 'maxweight', value: 50 }),
      r({ osmWayId: 900000224, kind: 'max_axle_group', value: 18, groupType: 'tri' }),
    ]));
    expect(res.status).not.toBe('NO_KNOWN_RESTRICTION');
    expect(res.segments[0].status).not.toBe('PASS');
  });
  it('A-06 a group mass not entered => that group is UNKNOWN for a group limit', async () => {
    const v: Vehicle = { ...semi, axleGroups: semi.axleGroups!.map(g => g.type === 'tri' ? { ...g, massT: null } : g) };
    const res = await engine.checkRoute([bridge(900000225)], v, ok([
      r({ osmWayId: 900000225, kind: 'maxweight', value: 50 }),
      r({ osmWayId: 900000225, kind: 'max_axle_group', value: 18, groupType: 'tri' }),
    ]));
    expect(res.segments[0].status).toBe('UNKNOWN');
  });
  it.each([['14 t', 14], ['14000 kg', 14], ['5,000 kg', null], ['14 tons', null]] as const)(
    'A-07 mass units %j', (raw, want) => {
      const got = engine.parseLimit('maxweight', raw);
      if (want === null) expect(got).toBeNull(); else expect(got).toBeCloseTo(want);
    });
  // Must parse: OSM's documented forms. Either UNKNOWN or exactly right: looser forms (never a wrong number).
  it.each([["14'", 4.267], ["13'6\"", 4.115], ['4.5', 4.5], ['4.5 m', 4.5]] as const)('A-08 length %j parses', (raw, want) => {
    expect(engine.parseLimit('maxheight', raw)).toBeCloseTo(want, 2);
  });
  it.each([['4.5m', 4.5], ['13 ft 6 in', 4.115], ['4.5 metres', 4.5], ['450 cm', 4.5]] as const)(
    'A-08b length %j is UNKNOWN or exactly right', (raw, want) => {
      const got = engine.parseLimit('maxheight', raw);
      if (got !== null) expect(got).toBeCloseTo(want, 2);
    });
});

d('G4 one-way (independent of Valhalla)', () => {
  it('O-01 driving a one-way way backwards => BLOCKED', async () => {
    const res = await engine.checkRoute([{ ...road(900000230), forward: false, oneway: true }], rigid,
      ok([r({ osmWayId: 900000230, kind: 'maxheight', value: 6 })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.segments[0].status).toBe('BLOCKED');
  });
  it('O-02 driving a one-way way forwards is fine', async () => {
    const res = await engine.checkRoute([{ ...road(900000231), forward: true, oneway: true }], rigid,
      ok([r({ osmWayId: 900000231, kind: 'maxheight', value: 6 })]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });
  it('O-03 hgv_access=no on a way => BLOCKED for trucks', async () => {
    const res = await engine.checkRoute([road(900000232)], rigid, ok([
      r({ osmWayId: 900000232, kind: 'hgv_access', value: 0, rawValue: 'no' }),
    ]));
    expect(res.status).toBe('BLOCKED');
  });
  it('O-04 direction-specific limit applies only in its direction (V-05)', async () => {
    const lim = r({ osmWayId: 900000233, kind: 'maxweight', value: 10, direction: 'backward' });
    const fwd = await engine.checkRoute([{ ...bridge(900000233), forward: true }], rigid, ok([lim, r({ osmWayId: 900000233, kind: 'maxweight', value: 40, direction: 'forward' })]));
    const back = await engine.checkRoute([{ ...bridge(900000233), forward: false }], rigid, ok([lim, r({ osmWayId: 900000233, kind: 'maxweight', value: 40, direction: 'forward' })]));
    expect(fwd.status).toBe('NO_KNOWN_RESTRICTION');
    expect(back.status).toBe('BLOCKED');
  });
});

d('G5 over/under: engine side (derivation itself: tests/pipeline/test_passes_under.py)', () => {
  it('U-01 crossing with unsettled layers => height UNKNOWN, not a guess', async () => {
    const res = await engine.checkRoute([{ ...road(900000240), passesUnderUnknown: true }], rigid,
      ok([r({ osmWayId: 900000240, kind: 'maxweight', value: 40 })]));
    expect(res.segments[0].status).toBe('UNKNOWN');
  });
  it('U-02 a bridge\'s mass limit never applies to the road beneath it', async () => {
    const res = await engine.checkRoute([under(900000241, 900000242)], semi, ok([
      r({ osmWayId: 900000241, kind: 'maxheight', value: 5 }),   // the clearance, tagged on the road below (EXPORT.md)
      r({ osmWayId: 900000242, kind: 'maxweight', value: 5 }),
      r({ osmWayId: 900000242, kind: 'maxheight', value: 6 }),
    ]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });
  it('U-03 a structure\'s own maxheight (traffic ON it) never settles the clearance below => UNKNOWN', async () => {
    // e.g. a truss bridge: 6 m portal over its deck says nothing about the opening underneath (EXPORT.md: the
    // structure's maxheight limits traffic ON it; it may be applied below only as an extra, stricter limit).
    const res = await engine.checkRoute([under(900000243, 900000244)], rigid, ok([
      r({ osmWayId: 900000243, kind: 'maxweight', value: 40 }),
      r({ osmWayId: 900000244, kind: 'maxheight', value: 6 }),
    ]));
    expect(res.segments[0].status).toBe('UNKNOWN');
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });
});

d('G6 approved networks for restricted access vehicles (Routing logic 6)', () => {
  const bd: Vehicle = { ...semi, type: 'b-double', lengthM: 26, grossMassT: 62.5, restrictedAccess: true, networkClass: 'b-double' };
  const on = (id: number) => r({ osmWayId: id, kind: 'network', value: 1, appliesTo: 'b-double' });
  const limits = (ids: number[]) => ids.map(id => r({ osmWayId: id, kind: 'maxweight', value: 80 }));
  // first 600 m and last 400 m off network, middle on it
  const edges: Edge[] = [
    { ...road(900000250), lengthM: 600 }, { ...road(900000251), lengthM: 5000 }, { ...road(900000252), lengthM: 400 },
  ];
  const ids = edges.map(e => e.osmWayId);
  it('N-01 off-network segments flagged, first and last km included', async () => {
    const res = await engine.checkRoute(edges, bd,
      async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: ['b-double'] }));
    expect(res.segments.map(s => !!s.offNetwork)).toEqual([true, false, true]);
    // Lead, 2026-12-30 (open question for Ben): off the approved network = BLOCKED.
    for (const s of res.segments.filter(s => s.offNetwork)) {
      expect(s.status).toBe('BLOCKED');
      expect(s.reasons.join(' ')).toMatch(/Off the approved b-double network: needs a permit or local approval/i);
    }
    expect(res.status).toBe('BLOCKED');
  });
  it('N-02 a general access semi is not network-flagged on the same roads', async () => {
    const res = await engine.checkRoute(edges, semi,
      async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: ['b-double'] }));
    expect(res.segments.some(s => s.offNetwork)).toBe(false);
  });
  it('N-03 network data not loaded for the class => UNVERIFIED, never assumed on-network', async () => {
    const res = await engine.checkRoute(edges, bd, async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: [] }));
    expect(res.segments.every(s => s.status !== 'PASS')).toBe(true);
    expect(res.status).toBe('UNVERIFIED');
  });
  it('N-04 restricted access vehicle with no network class => UNKNOWN segments, not clear', async () => {
    const res = await engine.checkRoute(edges, { ...bd, networkClass: undefined },
      async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: ['b-double'] }));
    expect(res.segments.every(s => s.status === 'UNKNOWN')).toBe(true);
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });
  // D&R, 2026-12-30: NHVR says downloaded network copies can't define authorised routes. Network data is guidance
  // only, so no text may say or imply that a route (or the trip) is approved, authorised or permitted.
  const APPROVAL_CLAIM = /\b(approved|authori[sz]ed|permitted)\s+(route|trip|journey|for (you|this))\b|\broute\s+(is\s+)?(approved|authori[sz]ed|permitted)\b|\bon\s+(the|an|your)\s+approved\b|\b(nhvr|council)[- ]approved\b|\bauthori[sz]ation\s+(confirmed|granted)\b/i;
  const allText = (res: Awaited<ReturnType<typeof engine.checkRoute>>) =>
    [res.message, ...(res.findings ?? []).map(f => f.message), ...(res.segments ?? []).flatMap(s => s.reasons)];
  it('N-05 fully on-network route never says the route is approved; says network data is guidance only', async () => {
    const res = await engine.checkRoute(edges, bd, async () => ({
      restrictions: [...limits(ids), ...ids.map(on)], loadedNetworks: ['b-double'] }));
    expect(res.segments.some(s => s.offNetwork)).toBe(false);
    for (const t of allText(res)) expect(t).not.toMatch(APPROVAL_CLAIM);
    expect(allText(res).join(' ')).toMatch(/network.{0,60}guidance only|guidance only.{0,60}network/i);
  });
  it('N-06 no approval claim in any network scenario (off, on, not loaded, no class)', async () => {
    const runs = [
      await engine.checkRoute(edges, bd, async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: ['b-double'] })),
      await engine.checkRoute(edges, bd, async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: [] })),
      await engine.checkRoute(edges, { ...bd, networkClass: undefined },
        async () => ({ restrictions: [...limits(ids), on(900000251)], loadedNetworks: ['b-double'] })),
    ];
    for (const res of runs) for (const t of allText(res)) expect(t).not.toMatch(APPROVAL_CLAIM);
  });
});

d('G7 every reroute reruns every check (Routing logic 9)', () => {
  it('R-01 each check gets a fresh checkId and timestamp', async () => {
    const load = ok([r({ osmWayId: 900000260, kind: 'maxweight', value: 40 })]);
    const a = await engine.checkRoute([bridge(900000260)], rigid, load);
    const b = await engine.checkRoute([bridge(900000260)], rigid, load);
    expect(a.checkId).not.toBe(b.checkId);
    expect(b.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
  it('R-02 a restriction added between two checks is seen by the second (no cached verdict)', async () => {
    const rows = [r({ osmWayId: 900000261, kind: 'maxweight', value: 40 })];
    const load = async () => rows.slice();
    const first = await engine.checkRoute([bridge(900000261)], rigid, load);
    expect(first.status).toBe('NO_KNOWN_RESTRICTION');
    rows.push(r({ osmWayId: 900000261, kind: 'closure', value: 1 }));
    const second = await engine.checkRoute([bridge(900000261)], rigid, load);
    expect(second.status).toBe('BLOCKED');
  });
});
