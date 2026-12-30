// QA specs for the Truck API (apps/api, PR #10). TEST FIXTURE data only (labelled routing fixture + synthetic stores).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { storeLoader } from '@truck-maps/check';
import { planRoutes, type CandidatesV1 } from '../../apps/api/src/plan';
import { parseRequest } from '../../apps/api/src/vehicle';

const FIX = JSON.parse(readFileSync(new URL('../../fixtures/routing/woolloongabba-bowen-hills.candidates.json', import.meta.url), 'utf8')) as CandidatesV1;
const SEMI = { type: 'semi', heightM: 4.3, widthM: 2.5, lengthM: 19, grossMassT: 42.5,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16.5 }, { type: 'tri', axles: 3, massT: 20 }] };
const REQ = parseRequest({ from: [-27.4897, 153.0355], to: [-27.4436, 153.0386], vehicle: SEMI, alternates: 0 });
const SRC = { fx: { name: 'TEST FIXTURE: QA api specs', licence: 'test-only', retrievedAt: '2026-12-30' } };
const R0 = FIX.routes[0];

// Every way on route 0 gets generous known limits, so a fully covered route 0 is NO_KNOWN_RESTRICTION.
function clearStore(blockWay?: number) {
  const ways: Record<string, unknown> = {};
  for (const e of R0.edges) {
    if (typeof e.way_id !== 'number') continue;
    const rows = [{ kind: 'maxheight', value: 6 }, { kind: 'maxweight', value: e.way_id === blockWay ? 12 : 100 },
      { kind: 'maxwidth', value: 5 }, { kind: 'maxlength', value: 40 }];
    ways[String(e.way_id)] = { r: rows.map((r, i) => ({ id: `fx:${e.way_id}:${i}`, ...r, rawValue: String(r.value), direction: 'both',
      appliesTo: 'all', source: 'fx', confidence: 'high', matchMethod: 'manual', fixture: true })) };
  }
  return { format: 'truck-maps.store.v1', generatedAt: '2026-12-30T00:00:00Z', sources: SRC, loadedNetworks: [], ways, unmatched: [] };
}
const load = (doc: unknown) => storeLoader(() => structuredClone(doc), { allowFixtures: true });
const once = (routes: CandidatesV1['routes']) => async () => ({ ...FIX, routes: structuredClone(routes) });
const BANNED = /\b(safe|safely|safer|legal|legally|compliant|cleared)\b|\b(approved|authori[sz]ed|permitted)\s+(route|trip)\b/i;

describe('QA Truck API', () => {
  it('API-00 baseline: fully covered route 0 with known clear limits is NO_KNOWN_RESTRICTION', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: once([R0]), load: load(clearStore()) });
    expect(set.routes[0].check.status).toBe('NO_KNOWN_RESTRICTION');
  });
  it('API-01 a gap in the edge list (part of the road never checked) => UNVERIFIED, never clear', async () => {
    const mid = Math.floor(R0.edges.length / 2);
    const gapped = { ...R0, edges: R0.edges.filter((_, i) => i !== mid) };
    const set = await planRoutes(REQ, { fetchCandidates: once([gapped]), load: load(clearStore()) });
    expect(set.routes.every((r) => r.check.status === 'UNVERIFIED' || r.check.status === 'BLOCKED')).toBe(true);
  });
  it('API-02 edges that stop before the end of the shape => UNVERIFIED', async () => {
    const short = { ...R0, edges: R0.edges.slice(0, -2) };
    const set = await planRoutes(REQ, { fetchCandidates: once([short]), load: load(clearStore()) });
    expect(set.routes[0].check.status).toBe('UNVERIFIED');
  });
  it('API-03 G8 routing service down => no route returned, error says so', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: async () => { throw new Error('connect ECONNREFUSED'); }, load: load(clearStore()) });
    expect(set.routes).toEqual([]);
    expect(set.error).toMatch(/routing failed/i);
  });
  it('API-04 store unreadable => every route UNVERIFIED', async () => {
    const bad = storeLoader(() => { throw new Error('disk gone'); });
    const set = await planRoutes(REQ, { fetchCandidates: once(FIX.routes), load: bad });
    expect(set.routes.length).toBeGreaterThan(0);
    expect(set.routes.every((r) => r.check.status === 'UNVERIFIED')).toBe(true);
  });
  it('API-05 BLOCKED and UNVERIFIED routes have no start action; all text free of banned wording', async () => {
    const blockWay = R0.edges.find((e) => typeof e.way_id === 'number')!.way_id!;
    const set = await planRoutes(REQ, { fetchCandidates: once([R0]), load: load(clearStore(blockWay)) });
    for (const r of set.routes) {
      if (r.check.status === 'BLOCKED' || r.check.status === 'UNVERIFIED') expect(r.check.actions).not.toContain('start');
    }
    for (const t of [set.explanation ?? '', set.error ?? '', ...set.routes.flatMap((r) => [r.check.message, ...r.check.findings.map((f) => f.message)])])
      expect(t).not.toMatch(BANNED);
  });
});
