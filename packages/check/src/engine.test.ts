// TEST FIXTURE ONLY: synthetic restrictions and way IDs (8000000xx), not real structures (SPEC 6).
import { describe, expect, it } from 'vitest';
import { checkRoute } from './engine';
import type { Edge, Provenance, Restriction, Vehicle } from './types';

const FIX: Provenance = { source: 'TEST FIXTURE: synthetic', licence: 'test-only', retrievedAt: '2026-12-30', confidence: 'high' };
let n = 0;
const r = (p: Partial<Restriction> & Pick<Restriction, 'kind' | 'value' | 'osmWayId'>): Restriction =>
  ({ id: `ut-${++n}`, provenance: FIX, fixture: true, ...p });
const road = (id: number, extra: Partial<Edge> = {}): Edge => ({ osmWayId: id, forward: true, ...extra });
const ok = (rs: Restriction[]) => async () => rs;
const truck: Vehicle = { type: 'rigid', heightM: 4.3, widthM: 2.5, lengthM: 12.5, grossMassT: 22,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16 }] };

describe('checkRoute', () => {
  it('within limits everywhere => NO_KNOWN_RESTRICTION with start offered', async () => {
    const res = await checkRoute([road(800000001), road(800000002, { isBridge: true })], truck,
      ok([r({ osmWayId: 800000001, kind: 'maxheight', value: 5 }), r({ osmWayId: 800000002, kind: 'maxweight', value: 40 })]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    expect(res.message).toBe('No known restriction found');
    expect(res.actions).toContain('start');
    expect(res.findings.every(f => f.result === 'within')).toBe(true);
  });

  it('plain road with no rows adds no finding, as long as the route lookup is not empty', async () => {
    const res = await checkRoute([road(800000003), road(800000004)], truck, ok([r({ osmWayId: 800000004, kind: 'maxwidth', value: 3 })]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    expect(res.findings).toHaveLength(1);
  });

  it('a mass limit on a plain road still applies', async () => {
    const res = await checkRoute([road(800000005)], truck, ok([r({ osmWayId: 800000005, kind: 'maxweight', value: 15 })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.actions).toEqual(['details']);
  });

  it('direction-dependent limit applies only in its direction', async () => {
    const lim = [r({ osmWayId: 800000006, kind: 'maxheight', value: 4.0, direction: 'forward' }),
      r({ osmWayId: 800000006, kind: 'maxwidth', value: 3 })];
    expect((await checkRoute([road(800000006)], truck, ok(lim))).status).toBe('BLOCKED');
    expect((await checkRoute([road(800000006, { forward: false })], truck, ok(lim))).status).toBe('NO_KNOWN_RESTRICTION');
  });

  it('a closure blocks', async () => {
    const res = await checkRoute([road(800000007)], truck, ok([r({ osmWayId: 800000007, kind: 'closure', value: null })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.findings[0].message).toContain('road closed');
  });

  it('network rows are ignored for a general access vehicle', async () => {
    const res = await checkRoute([road(800000008)], truck, ok([r({ osmWayId: 800000008, kind: 'network', value: 1, appliesTo: 'b-double' }),
      r({ osmWayId: 800000008, kind: 'maxwidth', value: 3 })]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    expect(res.segments[0].offNetwork).toBeUndefined();
  });

  it('single-axle limit: unknown split within a tandem => unknown; missing axle masses => unknown', async () => {
    const lim = ok([r({ osmWayId: 800000009, kind: 'maxaxleload', value: 9 }), r({ osmWayId: 800000009, kind: 'maxweight', value: 40 })]);
    const split = await checkRoute([road(800000009, { isBridge: true })], truck, lim);
    const f = split.findings.find(f => f.kind === 'maxaxleload');
    expect(f?.result).toBe('unknown'); // 16 t tandem: even share 8 t, but one axle could carry more than 9 t
    expect(f?.message).toContain("splits over its 2 axles isn't known");
    const none = await checkRoute([road(800000009, { isBridge: true })], { ...truck, axleGroups: null }, lim);
    expect(none.status).toBe('UNKNOWN_ITEMS');
  });

  it('single-axle limit: a single axle exactly at the limit is at_limit', async () => {
    const res = await checkRoute([road(800000038)], { ...truck, axleGroups: [{ type: 'single', axles: 1, massT: 6 }] },
      ok([r({ osmWayId: 800000038, kind: 'maxaxleload', value: 6 })]));
    expect(res.findings[0].result).toBe('at_limit');
  });

  it('SPV rows apply to a special purpose vehicle profile', async () => {
    const lim = ok([r({ osmWayId: 800000010, kind: 'maxweight', value: 45 }),
      r({ osmWayId: 800000010, kind: 'maxweight', value: 20, appliesTo: 'special_purpose_vehicles' })]);
    expect((await checkRoute([road(800000010, { isBridge: true })], truck, lim)).status).toBe('NO_KNOWN_RESTRICTION');
    expect((await checkRoute([road(800000010, { isBridge: true })], { ...truck, specialPurpose: true }, lim)).status).toBe('BLOCKED');
  });

  it('a bridge with only an SPV mass row is unknown for an ordinary truck', async () => {
    const res = await checkRoute([road(800000011, { isBridge: true })], truck,
      ok([r({ osmWayId: 800000011, kind: 'maxweight', value: 60, appliesTo: 'special_purpose_vehicles' })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });

  it('float noise does not flip an at-limit verdict', async () => {
    const res = await checkRoute([road(800000012)], { ...truck, heightM: 0.1 + 0.2 + 4.0 },
      ok([r({ osmWayId: 800000012, kind: 'maxheight', value: 4.3 })]));
    expect(res.findings[0].result).toBe('at_limit');
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
    expect(res.message).toContain('at the posted limit');
  });

  it('a zero or negative vehicle value counts as not entered', async () => {
    const res = await checkRoute([road(800000013)], { ...truck, heightM: 0 }, ok([r({ osmWayId: 800000013, kind: 'maxheight', value: 4 })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });

  it('a non-positive limit value is unknown, never "no limit"', async () => {
    const res = await checkRoute([road(800000014)], truck, ok([r({ osmWayId: 800000014, kind: 'maxheight', value: 0 })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });

  it('bad inputs give UNVERIFIED, never a throw', async () => {
    const lim = ok([r({ osmWayId: 800000015, kind: 'maxheight', value: 5 })]);
    expect((await checkRoute([], truck, lim)).status).toBe('UNVERIFIED');
    expect((await checkRoute([road(800000015)], truck, lim, { clearanceMarginM: -1 })).status).toBe('UNVERIFIED');
    expect((await checkRoute([road(800000015)], truck, lim, { timeoutMs: 0 })).status).toBe('UNVERIFIED');
    expect((await checkRoute([road(800000015)], truck, async () => 'nope' as never)).status).toBe('UNVERIFIED');
    expect((await checkRoute([road(800000015)], truck, () => { throw new Error('sync throw'); })).status).toBe('UNVERIFIED');
    expect((await checkRoute([{ forward: true } as never], truck, lim)).status).toBe('UNVERIFIED');
    expect((await checkRoute([road(800000015)], truck, ok([null as never]))).status).toBe('UNVERIFIED');
  });

  it('UNVERIFIED carries a check_failed finding with the reason', async () => {
    const res = await checkRoute([road(800000016)], truck, async () => { throw new Error('disk gone'); });
    expect(res.message).toContain('Unverified: checks could not run');
    expect(res.findings.at(-1)).toMatchObject({ result: 'check_failed', restrictionId: null });
    expect(res.findings.at(-1)?.message).toContain('disk gone');
  });

  it('a passes-under structure with no clearance row at all is unknown', async () => {
    const res = await checkRoute([road(800000017, { passesUnder: [800000018] })], truck,
      ok([r({ osmWayId: 800000018, kind: 'maxweight', value: 40 })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
    expect(res.findings).toEqual([expect.objectContaining({ osmWayId: 800000018, result: 'unknown', kind: 'maxheight' })]);
  });
  it("a bridge's own maxheight applies to traffic on the bridge (e.g. truss portals)", async () => {
    const res = await checkRoute([road(800000020, { isBridge: true })], truck, ok([
      r({ osmWayId: 800000020, kind: 'maxheight', value: 4.2 }), r({ osmWayId: 800000020, kind: 'maxweight', value: 40 })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.findings.find(f => f.result === 'exceeded')?.kind).toBe('maxheight');
  });

  it('every height variant is applied; the lowest decides', async () => {
    const rows = [r({ osmWayId: 800000021, kind: 'maxheight', value: 4.6, variant: 'signed' }),
      r({ osmWayId: 800000021, kind: 'maxheight', value: 4.25, variant: 'physical' })];
    expect((await checkRoute([road(800000021)], truck, ok(rows))).status).toBe('BLOCKED');
  });

  it('compound OSM keys are read as their base kind (maxheight:physical, maxheight:forward)', async () => {
    const phys = ok([r({ osmWayId: 800000022, kind: 'maxheight:physical' as never, value: 4.0 })]);
    expect((await checkRoute([road(800000022)], truck, phys)).status).toBe('BLOCKED');
    const fwd = ok([r({ osmWayId: 800000023, kind: 'maxheight:forward' as never, value: 4.0 }),
      r({ osmWayId: 800000023, kind: 'maxwidth', value: 3 })]);
    expect((await checkRoute([road(800000023)], truck, fwd)).status).toBe('BLOCKED');
    expect((await checkRoute([road(800000023, { forward: false })], truck, fwd)).status).toBe('NO_KNOWN_RESTRICTION');
  });

  it('an unreadable compound key is UNKNOWN, never dropped', async () => {
    const res = await checkRoute([road(800000024)], truck,
      ok([r({ osmWayId: 800000024, kind: 'maxheight:forward:backward' as never, value: 9 })]));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });

  it('a structure overhead: all its directional and variant heights apply to the road below, lowest decides', async () => {
    const res = await checkRoute([road(800000025, { passesUnder: [800000026] })], truck, ok([
      r({ osmWayId: 800000026, kind: 'maxheight', value: 5.0 }),
      r({ osmWayId: 800000026, kind: 'maxheight', value: 4.1, direction: 'backward' }),
      r({ osmWayId: 800000026, kind: 'maxheight:physical' as never, value: 4.8 })]));
    expect(res.status).toBe('BLOCKED');
  });

  it('an axle load block names the axle it compared', async () => {
    const res = await checkRoute([road(800000027)], truck, ok([r({ osmWayId: 800000027, kind: 'maxaxleload', value: 7 })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.findings[0].message).toMatch(/tandem group of 2 axles, 16 t: even share per axle 8 t/);
  });

  it('a max_axle_group limit with no group type is compared with every group (can only over-block)', async () => {
    const res = await checkRoute([road(800000028)], truck, ok([r({ osmWayId: 800000028, kind: 'max_axle_group', value: 15 })]));
    expect(res.status).toBe('BLOCKED');
    expect(res.findings[0].message).toContain('does not say which group type');
  });

  it("the store's axleGroup spelling is read as groupType", async () => {
    const row = { ...r({ osmWayId: 800000029, kind: 'max_axle_group', value: 15 }), axleGroup: 'tri' } as Restriction;
    const res = await checkRoute([road(800000029)], truck, ok([row]));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION'); // no tri group on this rigid
  });

  it("under list from the store: road's own maxheight covers the structure (OSM convention)", async () => {
    const res = await checkRoute([road(800000030)], truck, async () => ({
      restrictions: [r({ osmWayId: 800000030, kind: 'maxheight', value: 4.6 })],
      under: { 800000030: [{ structureWayId: 800000031, status: 'under' as const }] },
    }));
    expect(res.status).toBe('NO_KNOWN_RESTRICTION');
  });

  it("under list from the store: no height anywhere => UNKNOWN; a structure's own height says where it came from", async () => {
    const under = { 800000032: [{ structureWayId: 800000033, status: 'under' as const }] };
    const none = await checkRoute([road(800000032)], truck, async () => ({ restrictions: [], under }));
    expect(none.status).toBe('UNKNOWN_ITEMS');
    expect(none.segments[0].status).toBe('UNKNOWN');
    const low = await checkRoute([road(800000032)], truck, async () => ({
      restrictions: [r({ osmWayId: 800000033, kind: 'maxheight', value: 4.0 })], under }));
    expect(low.status).toBe('BLOCKED');
    expect(low.findings[0]).toMatchObject({ taggedOn: 'structure', osmWayId: 800000033 });
    expect(low.findings[0].message).toContain('tagged on the structure overhead');
  });

  it("under entry with status 'unknown' or a ref-only structure with no height => UNKNOWN", async () => {
    for (const u of [{ structureWayId: 800000035, status: 'unknown' as const }, { structureRef: 'QR-123', status: 'under' as const }]) {
      const res = await checkRoute([road(800000034)], truck, async () => ({
        restrictions: [r({ osmWayId: 800000034, kind: 'maxwidth', value: 3 })], under: { 800000034: [u] } }));
      expect(res.segments[0].status).toBe('UNKNOWN');
    }
  });

  it('hgv_access: yes is within, destination is unknown', async () => {
    const yes = await checkRoute([road(800000036)], truck, ok([r({ osmWayId: 800000036, kind: 'hgv_access', value: 1, rawValue: 'yes' })]));
    expect(yes.status).toBe('NO_KNOWN_RESTRICTION');
    const dest = await checkRoute([road(800000036)], truck, ok([r({ osmWayId: 800000036, kind: 'hgv_access', value: null, rawValue: 'destination' })]));
    expect(dest.status).toBe('UNKNOWN_ITEMS');
  });

  it('a segment with a blocked and an unknown item is BLOCKED and lists only the blocking reason', async () => {
    const res = await checkRoute([road(800000037, { isBridge: true })], truck, ok([r({ osmWayId: 800000037, kind: 'maxheight', value: 3 })]));
    expect(res.segments[0].status).toBe('BLOCKED');
    expect(res.segments[0].reasons).toHaveLength(1);
  });

});
