// Truck API route planning. Uses the labelled routing fixture (real Valhalla output, TEST FIXTURE) and small
// TEST FIXTURE stores. Never shipped (SPEC safety 6): apps/api is not part of the web build.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { storeLoader } from '@truck-maps/check';
import { planRoutes, MAX_REROUTE_ROUNDS, NO_DATA_MESSAGE, type CandidatesV1, type CandidateQuery } from './plan';
import { InputError, parseRequest } from './vehicle';
import { decodePolyline6 } from './polyline';

function encode6(pts: [number, number][]): string {
  let out = '', pl = 0, pn = 0;
  const enc = (v: number) => { let x = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (x >= 0x20) { s += String.fromCharCode((0x20 | (x & 0x1f)) + 63); x >>= 5; } return s + String.fromCharCode(x + 63); };
  for (const [la, lo] of pts) { const a = Math.round(la * 1e6), b = Math.round(lo * 1e6); out += enc(a - pl) + enc(b - pn); pl = a; pn = b; }
  return out;
}

const FIX = JSON.parse(readFileSync(new URL('../../../fixtures/routing/woolloongabba-bowen-hills.candidates.json', import.meta.url), 'utf8')) as CandidatesV1;
const [R0, R1] = FIX.routes;
const ONLY_R0 = 609129092; // way on route 0 only
const ONLY_R1 = 1272910977; // way on route 1 only
const BOTH = 17752193; // way on both routes

const SRC = { fx: { name: 'TEST FIXTURE: api tests', licence: 'test-only', retrievedAt: '2026-12-30' } };
function store(rows: Record<number, { kind: string; value: number | null }[]>) {
  const ways: Record<string, unknown> = {};
  for (const [w, list] of Object.entries(rows))
    ways[w] = { r: list.map((r, i) => ({ id: `fx:${r.kind}:w${w}:${i}`, ...r, rawValue: String(r.value), direction: 'both', appliesTo: 'all', source: 'fx', confidence: 'high', matchMethod: 'manual', fixture: true })) };
  return { format: 'truck-maps.store.v1', generatedAt: '2026-12-30T00:00:00Z', sources: SRC, loadedNetworks: [], ways, unmatched: [] };
}
const loaderOf = (doc: unknown) => { let calls = 0; const l = storeLoader(() => { calls++; return structuredClone(doc); }, { allowFixtures: true }); return { load: l, calls: () => calls }; };

const SEMI = { type: 'semi', heightM: 4.3, widthM: 2.5, lengthM: 19, grossMassT: 42.5,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16.5 }, { type: 'tri', axles: 3, massT: 20 }] };
const REQ = parseRequest({ from: [-27.4897, 153.0355], to: [-27.4436, 153.0386], vehicle: SEMI, alternates: 1 });

function fetcher(rounds: CandidatesV1['routes'][]) {
  const queries: CandidateQuery[] = [];
  const f = async (q: CandidateQuery): Promise<CandidatesV1> => {
    queries.push(q);
    const routes = rounds[Math.min(queries.length - 1, rounds.length - 1)];
    return { ...FIX, routes: structuredClone(routes) };
  };
  return { f, queries };
}

describe('Truck API planRoutes', () => {
  it('checks every candidate: a way missing from the store is never shown as clear', async () => {
    const { f } = fetcher([[R0, R1]]);
    const set = await planRoutes(REQ, { fetchCandidates: f, load: loaderOf(store({ [BOTH]: [{ kind: 'maxheight', value: 5 }] })).load });
    expect(set.routes).toHaveLength(2);
    for (const r of set.routes) expect(r.check.status).toBe('UNKNOWN_ITEMS');
    expect(set.routes[0].geometry[0][0]).toBeGreaterThan(150); // [lon, lat]
  });

  it('store that will not load => every route UNVERIFIED', async () => {
    const { f } = fetcher([[R0, R1]]);
    const load = storeLoader(() => { throw new Error('missing file'); });
    const set = await planRoutes(REQ, { fetchCandidates: f, load });
    expect(set.routes.map((r) => r.check.status)).toEqual(['UNVERIFIED', 'UNVERIFIED']);
  });

  it('malformed store => UNVERIFIED', async () => {
    const { f } = fetcher([[R0]]);
    const set = await planRoutes(REQ, { fetchCandidates: f, load: storeLoader(() => '{"format":"nope"}') });
    expect(set.routes[0].check.status).toBe('UNVERIFIED');
  });

  it('a fixture store is refused without allowFixtures (production) => UNVERIFIED', async () => {
    const { f } = fetcher([[R0]]);
    const set = await planRoutes(REQ, { fetchCandidates: f, load: storeLoader(() => store({ [BOTH]: [{ kind: 'maxheight', value: 5 }] })) });
    expect(set.routes[0].check.status).toBe('UNVERIFIED');
  });

  it('one route blocked, one not: no reroute, blocked route kept with no start action', async () => {
    const { f, queries } = fetcher([[R0, R1]]);
    const set = await planRoutes(REQ, { fetchCandidates: f, load: loaderOf(store({ [ONLY_R0]: [{ kind: 'maxheight', value: 4.0 }] })).load });
    expect(queries).toHaveLength(1);
    const st = set.routes.map((r) => r.check.status);
    expect(st[st.length - 1]).toBe('BLOCKED');
    expect(st[0]).not.toBe('BLOCKED');
    const blocked = set.routes.find((r) => r.check.status === 'BLOCKED')!;
    expect(blocked.check.actions).not.toContain('start');
    expect(Object.keys(blocked.findingLocations ?? {}).length).toBeGreaterThan(0);
  });

  it('all blocked => reroutes with exclude points, rechecks every round with a fresh store read', async () => {
    const { f, queries } = fetcher([[R0], [R1]]);
    const l = loaderOf(store({ [ONLY_R0]: [{ kind: 'maxheight', value: 4.0 }] }));
    const set = await planRoutes(REQ, { fetchCandidates: f, load: l.load });
    expect(queries).toHaveLength(2);
    expect(queries[0].exclude_locations).toEqual([]);
    expect(queries[1].exclude_locations.length).toBeGreaterThan(0);
    for (const p of queries[1].exclude_locations) { expect(typeof p.heading).toBe("number"); expect(typeof p.bridge).toBe("boolean"); }
    expect(l.calls()).toBe(2);
    expect(set.routes[0].round).toBe(1);
    expect(set.routes[0].check.status).not.toBe('BLOCKED');
    expect(new Set(set.routes.map((r) => r.check.checkId)).size).toBe(set.routes.length);
    expect(set.explanation).toMatch(/searched again/);
  });

  it(`stops after ${MAX_REROUTE_ROUNDS} reroute rounds and explains what blocked the route`, async () => {
    const { f, queries } = fetcher([[R0, R1], [R0, R1], [R0, R1], [R0, R1], [R0, R1]]);
    // Shapes repeat, so make each round "new" by blocking a way on both and returning the same; dedupe stops early.
    const set = await planRoutes(REQ, { fetchCandidates: f, load: loaderOf(store({ [BOTH]: [{ kind: 'maxweight', value: 20 }] })).load });
    expect(queries.length).toBeLessThanOrEqual(MAX_REROUTE_ROUNDS + 1);
    expect(set.routes.every((r) => r.check.status === 'BLOCKED')).toBe(true);
    expect(set.routes.every((r) => !r.check.actions.includes('start'))).toBe(true);
    expect(set.explanation).toMatch(/Every route to this destination crosses|No route found without exceeding a known limit/);
  });

  it('never more than 1 + MAX_REROUTE_ROUNDS routing requests', async () => {
    let n = 0;
    // Each round returns route 0 shifted a few metres, so its blocked points are new every round.
    const g = async (): Promise<CandidatesV1> => {
      const r = structuredClone(R0);
      r.shape = encode6(decodePolyline6(r.shape).map(([la, lo]) => [la + n * 1e-4, lo]));
      n++;
      return { ...FIX, routes: [r] };
    };
    const set = await planRoutes(REQ, { fetchCandidates: g, load: loaderOf(store({ [BOTH]: [{ kind: 'maxweight', value: 20 }] })).load });
    expect(n).toBe(1 + MAX_REROUTE_ROUNDS);
    expect(set.rounds).toHaveLength(1 + MAX_REROUTE_ROUNDS);
    expect(set.routes.every((r) => r.check.status === 'BLOCKED')).toBe(true);
  });

  it('routing failure => error, no routes', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: async () => { throw new Error('no route'); }, load: loaderOf(store({})).load });
    expect(set.error).toMatch(/Routing failed/);
    expect(set.routes).toEqual([]);
  });

  it('reroute request failing (start on a blocked road) still returns the blocked routes with the reason', async () => {
    let n = 0;
    const f = async () => { if (n++ > 0) throw new Error('excluded start'); return { ...FIX, routes: [structuredClone(R0)] }; };
    const set = await planRoutes(REQ, { fetchCandidates: f, load: loaderOf(store({ [ONLY_R0]: [{ kind: 'maxheight', value: 4.0 }] })).load });
    expect(set.routes[0].check.status).toBe('BLOCKED');
    expect(set.explanation).toMatch(/start or destination/);
  });

  it('an edge with no way id or direction => that route UNVERIFIED', async () => {
    const bad = structuredClone(R0); bad.edges[3].direction = null;
    const { f } = fetcher([[bad]]);
    const set = await planRoutes(REQ, { fetchCandidates: f, load: loaderOf(store({ [BOTH]: [{ kind: 'maxheight', value: 5 }] })).load });
    expect(set.routes[0].check.status).toBe('UNVERIFIED');
  });

  it('refuses to route without height/width/length/gross mass (no default truck)', async () => {
    const r = parseRequest({ from: [-27.4897, 153.0355], to: [-27.4436, 153.0386], vehicle: { ...SEMI, heightM: null } });
    await expect(planRoutes(r, { fetchCandidates: fetcher([[R0]]).f, load: loaderOf(store({})).load })).rejects.toThrow(InputError);
  });

  it('rejects points outside SEQ and bad axle groups', () => {
    expect(() => parseRequest({ from: [-33.86, 151.2], to: [-27.44, 153.03], vehicle: SEMI })).toThrow(/outside South East Queensland/);
    expect(() => parseRequest({ from: [-27.4897, 153.0355], to: [-27.4436, 153.0386], vehicle: { ...SEMI, axleGroups: [{ type: 'x', axles: 1, massT: 6 }] } })).toThrow(InputError);
  });

  it('one-way: data file missing => UNVERIFIED; driven against oneway=-1 => UNVERIFIED; oneway=yes backward => BLOCKED by the engine', async () => {
    const st = loaderOf(store({ [BOTH]: [{ kind: 'maxheight', value: 5 }] })).load;
    const noData = structuredClone(R0); noData.edges.forEach((e) => { e.oneway_known = false; });
    expect((await planRoutes(REQ, { fetchCandidates: fetcher([[noData]]).f, load: st })).routes[0].check.status).toBe('UNVERIFIED');
    const fwd = structuredClone(R0); const i = fwd.edges.findIndex((e) => e.direction === 'forward'); fwd.edges[i].oneway = '-1';
    const a = await planRoutes(REQ, { fetchCandidates: fetcher([[fwd]]).f, load: st });
    expect(a.routes[0].check.status).toBe('UNVERIFIED');
    expect(a.routes[0].check.message).toMatch(/against a one-way/);
    const back = structuredClone(R0); back.edges[i].oneway = 'yes'; back.edges[i].direction = 'backward';
    const b = await planRoutes(REQ, { fetchCandidates: fetcher([[back]]).f, load: st });
    expect(b.routes[0].check.status).toBe('BLOCKED');
  });

  it('coverage: overlapping or out-of-order shape ranges, or a length mismatch => UNVERIFIED', async () => {
    const st = loaderOf(store({ [BOTH]: [{ kind: 'maxheight', value: 5 }] })).load;
    const swapped = structuredClone(R0); [swapped.edges[4], swapped.edges[5]] = [swapped.edges[5], swapped.edges[4]];
    const longer = structuredClone(R0); longer.length_km += 1;
    for (const r of [swapped, longer])
      expect((await planRoutes(REQ, { fetchCandidates: fetcher([[r]]).f, load: st })).routes[0].check.status).toBe('UNVERIFIED');
  });

  it('no store rows anywhere on the route => UNVERIFIED with the plain no-data message (QA G9)', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: fetcher([[R0]]).f, load: loaderOf(store({})).load });
    expect(set.routes[0].check.status).toBe('UNVERIFIED');
    expect(set.routes[0].check.message).toBe(NO_DATA_MESSAGE);
  });

  it('every route blocked by the same road => names the road and the limit (brief routing 5)', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: fetcher([[R0, R1]]).f, load: loaderOf(store({ [BOTH]: [{ kind: 'maxweight', value: 3 }] })).load });
    expect(set.routes.every((r) => r.check.status === 'BLOCKED')).toBe(true);
    expect(set.explanation).toMatch(/^Every route to this destination crosses .+ \(gross mass limit 3 t\)\. No route found within your vehicle's limits\.$/);
  });

  it('G8: routing service returns no routes => error says no route could be found or checked', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: fetcher([[]]).f, load: loaderOf(store({})).load });
    expect(set.routes).toEqual([]);
    expect(set.error).toMatch(/^No route could be found or checked/);
  });

  it('G8: routing down => plain message first, technical detail after', async () => {
    const set = await planRoutes(REQ, { fetchCandidates: async () => { throw new Error('connect ECONNREFUSED'); }, load: loaderOf(store({})).load });
    expect(set.error).toMatch(/^No route could be checked: the routing service is not available\. Check signs\. \(Routing failed: connect ECONNREFUSED\)$/);
  });
});
