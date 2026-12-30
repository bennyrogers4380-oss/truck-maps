// TEST FIXTURE ONLY: synthetic store documents and way IDs (8100000xx), not real structures (SPEC 6).
import { describe, expect, it } from 'vitest';
import { checkRoute } from './engine';
import { parseStoreV1, storeLoader } from './store';
import type { Vehicle } from './types';

const truck: Vehicle = { type: 'rigid', heightM: 4.3, widthM: 2.5, lengthM: 12.5, grossMassT: 22,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16 }] };

const doc = () => ({
  format: 'truck-maps.store.v1',
  generatedAt: '2026-12-30T12:00:00Z',
  sources: { fix: { name: 'TEST FIXTURE: synthetic store', licence: 'test-only', retrievedAt: '2026-12-30' } },
  loadedNetworks: [],
  ways: {
    '810000001': { r: [
      { id: 'fix:maxweight:w810000001:-:both', kind: 'maxweight', value: 30, rawValue: '30', direction: 'both',
        appliesTo: 'all', source: 'fix', confidence: 'medium', matchMethod: 'osm_native', fixture: true },
      { id: 'fix:max_axle_group:w810000001', kind: 'max_axle_group', axleGroup: 'tandem', value: 15, rawValue: '15 t',
        direction: 'both', appliesTo: 'all', source: 'fix', confidence: 'medium', matchMethod: 'osm_native', fixture: true },
    ] },
    '810000002': { under: [{ structure: 810000003, status: 'under', source: 'fix', confidence: 'medium', method: 'osm_layer_crossing' }] },
    '810000003': { r: [{ id: 'fix:maxheight:w810000003', kind: 'maxheight', value: 4.1, rawValue: '4.1', direction: 'both',
      appliesTo: 'all', source: 'fix', confidence: 'high', matchMethod: 'osm_native', fixture: true }] },
  },
  unmatched: [],
});

describe('store v1 loader', () => {
  it('reads rows with provenance from the sources table and axleGroup as groupType', () => {
    const s = parseStoreV1(doc(), { allowFixtures: true });
    const g = s.restrictions.find(r => r.kind === 'max_axle_group');
    expect(g).toMatchObject({ osmWayId: 810000001, groupType: 'tandem', value: 15 });
    expect(g?.provenance).toEqual({ source: 'TEST FIXTURE: synthetic store', licence: 'test-only', retrievedAt: '2026-12-30', confidence: 'medium' });
    expect(s.under?.[810000002]).toEqual([expect.objectContaining({ structureWayId: 810000003, status: 'under' })]);
  });

  it('end to end: axle group over its limit blocks; structure overhead blocks the road under it', async () => {
    const load = storeLoader(() => doc(), { allowFixtures: true });
    const a = await checkRoute([{ osmWayId: 810000001, forward: true, isBridge: true }], truck, load);
    expect(a.status).toBe('BLOCKED'); // tandem 16 t > 15 t, gross 22 t within 30 t
    expect(a.findings.find(f => f.result === 'exceeded')?.kind).toBe('max_axle_group');
    const b = await checkRoute([{ osmWayId: 810000002, forward: true }], truck, load);
    expect(b.status).toBe('BLOCKED'); // 4.3 m under 4.1 m
  });

  it('fixture rows are refused unless allowed (UNVERIFIED in a production load)', async () => {
    expect(() => parseStoreV1(doc())).toThrow(/fixture/);
    const res = await checkRoute([{ osmWayId: 810000001, forward: true }], truck, storeLoader(() => doc()));
    expect(res.status).toBe('UNVERIFIED');
  });

  it('a source missing from the sources table leaves provenance incomplete => UNKNOWN, never trusted', async () => {
    const d = doc();
    d.ways['810000001'].r![0].source = 'nope';
    const res = await checkRoute([{ osmWayId: 810000001, forward: true, isBridge: true }], { ...truck, axleGroups: [{ type: 'single', axles: 1, massT: 6 }] },
      storeLoader(() => d, { allowFixtures: true }));
    expect(res.status).toBe('UNKNOWN_ITEMS');
  });

  it("an under entry with any status but 'under' is unsettled (UNKNOWN height)", () => {
    const d = doc();
    (d.ways['810000002'].under![0] as { status: string }).status = 'maybe';
    expect(parseStoreV1(d, { allowFixtures: true }).under?.[810000002]?.[0].status).toBe('unknown');
  });

  it("an 'unknown' entry with structure null + otherWay loads, and gives UNKNOWN height (not UNVERIFIED)", async () => {
    const d = doc();
    (d.ways as Record<string, unknown>)['810000004'] = {
      r: [{ id: 'fix:maxwidth:w810000004', kind: 'maxwidth', value: 3, rawValue: '3', direction: 'both', appliesTo: 'all',
        source: 'fix', confidence: 'medium', matchMethod: 'osm_native', fixture: true }],
      under: [{ structure: null, otherWay: 810000005, status: 'unknown', source: 'fix', confidence: 'medium', method: 'implicit_layer0' }],
    };
    const s = parseStoreV1(d, { allowFixtures: true });
    expect(s.under?.[810000004]?.[0]).toMatchObject({ status: 'unknown', otherWayId: 810000005, method: 'implicit_layer0' });
    const res = await checkRoute([{ osmWayId: 810000004, forward: true }], truck, storeLoader(() => d, { allowFixtures: true }));
    expect(res.status).toBe('UNKNOWN_ITEMS');
    expect(res.segments[0].status).toBe('UNKNOWN');
  });

  it.each([
    ['wrong format', (d: ReturnType<typeof doc>) => { (d as { format: string }).format = 'v0'; }],
    ['bad way key', (d: ReturnType<typeof doc>) => { (d.ways as Record<string, unknown>)['abc'] = {}; }],
    ['value missing', (d: ReturnType<typeof doc>) => { delete (d.ways['810000001'].r![0] as { value?: number }).value; }],
    ['value is text', (d: ReturnType<typeof doc>) => { (d.ways['810000001'].r![0] as { value: unknown }).value = '30'; }],
    ['under without structure', (d: ReturnType<typeof doc>) => { delete (d.ways['810000002'].under![0] as { structure?: number }).structure; }],
  ])('malformed store (%s) => UNVERIFIED', async (_, mutate) => {
    const d = doc();
    mutate(d);
    const res = await checkRoute([{ osmWayId: 810000001, forward: true }], truck, storeLoader(() => d, { allowFixtures: true }));
    expect(res.status).toBe('UNVERIFIED');
  });

  it('bad JSON text => UNVERIFIED', async () => {
    const res = await checkRoute([{ osmWayId: 810000001, forward: true }], truck, storeLoader(() => '{not json'));
    expect(res.status).toBe('UNVERIFIED');
  });

  it('getDoc is called on every check (no cache)', async () => {
    let calls = 0;
    const load = storeLoader(() => { calls++; return doc(); }, { allowFixtures: true });
    await checkRoute([{ osmWayId: 810000001, forward: true }], truck, load);
    await checkRoute([{ osmWayId: 810000001, forward: true }], truck, load);
    expect(calls).toBe(2);
  });
});
