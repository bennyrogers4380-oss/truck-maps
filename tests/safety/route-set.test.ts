// G9 route set: real SEQ routes from Valhalla, checked by the real check engine against the real store.
// Inputs are local only (never in git): run tests/routes/run_routes.py first, then
//   ROUTE_RUN_DIR=data/local/route-runs/<date> [STORE_FILE=data/local/store/public/restrictions-seq.v1.json] npx vitest run tests/safety/route-set.test.ts
// Skipped when ROUTE_RUN_DIR is unset (like the build scan). Case meanings: tests/routes/seq_routes.json.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkRoute, storeLoader } from '../../packages/check/src';
import type { Edge, RouteResult, Vehicle } from '../../packages/check/src';

const ROOT = resolve(__dirname, '../..');
const RUN = process.env.ROUTE_RUN_DIR ? resolve(ROOT, process.env.ROUTE_RUN_DIR) : '';
const STORE = resolve(ROOT, process.env.STORE_FILE ?? 'data/local/store/public/restrictions-seq.v1.json');

// Same vehicles as tests/routes/build_seq_routes.py, with axle groups (the engine never defaults them).
const VEHICLES: Record<string, Vehicle> = {
  truck: { type: 'semi', heightM: 4.3, widthM: 2.5, lengthM: 19, grossMassT: 42.5, axleCount: 6,
    axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16.5 },
      { type: 'tri', axles: 3, massT: 20 }] },
  rigid: { type: 'rigid', heightM: 3.5, widthM: 2.5, lengthM: 12.5, grossMassT: 22.5, axleCount: 3,
    axleGroups: [{ type: 'single', axles: 1, massT: 6.5 }, { type: 'tandem', axles: 2, massT: 16 }] },
  control: { type: 'rigid', heightM: 1.9, widthM: 1.9, lengthM: 5.5, grossMassT: 1.5, axleCount: 2,
    axleGroups: [{ type: 'single', axles: 1, massT: 0.7 }, { type: 'single', axles: 1, massT: 0.8 }] },
};

interface Case { id: string; category: string; expect: string; target_way: number; note: string;
  vehicles: Record<string, unknown> }
interface CandEdge { way_id: number; direction: string | null; length_km: number; bridge: boolean; tunnel: boolean;
  layer: unknown; names: string[] }
interface Cand { routes: { edges: CandEdge[]; length_km: number }[] }

const toEdges = (es: CandEdge[]): Edge[] => es.map(e => ({
  osmWayId: e.way_id,
  forward: e.direction !== 'backward',
  lengthM: e.length_km * 1000,
  isBridge: e.bridge,
  isTunnel: e.tunnel,
  layer: typeof e.layer === 'number' ? e.layer : undefined,
  name: e.names[0],
}));

const cases: Case[] = RUN ? JSON.parse(readFileSync(resolve(ROOT, 'tests/routes/seq_routes.json'), 'utf8')).routes : [];
const load = storeLoader(() => readFileSync(STORE, 'utf8'));
const report: string[] = [];

function readCand(c: Case, v: string): Cand | null {
  const f = resolve(RUN, `${c.id}.${v}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}
const uses = (r: { edges: CandEdge[] }, way: number) => r.edges.some(e => e.way_id === way);
const targetSegs = (res: RouteResult, way: number) => res.segments.filter(s => s.osmWayId === way);

describe.skipIf(!RUN)('G9 real SEQ route set (Valhalla candidates -> check engine -> real store)', () => {
  it('store file and route set exist, at least 10 cases', () => {
    expect(existsSync(STORE)).toBe(true);
    expect(cases.length).toBeGreaterThanOrEqual(10);
  });
  it('store parses (so an UNVERIFIED below is the engine being careful, not a load failure)', async () => {
    const d = await load();
    expect(Array.isArray(d) ? d.length : d.restrictions.length).toBeGreaterThan(1000);
  });

  for (const c of cases) {
    describe(`${c.id} ${c.note}`, () => {
      it('control vehicle\'s best route uses the target way (the case tests something)', () => {
        const cand = readCand(c, 'control');
        expect(cand, 'control has a route').not.toBeNull();
        expect(uses(cand!.routes[0], c.target_way)).toBe(true);
      });

      for (const v of Object.keys(c.vehicles).filter(v => v !== 'control')) {
        it(`${v}: every candidate gets a checked result that fits "${c.expect}"`, async () => {
          const cand = readCand(c, v);
          if (!cand) { report.push(`${c.id} ${v}: no route from Valhalla`); return; }  // no route is never unsafe
          for (const [i, r] of cand.routes.entries()) {
            const res = await checkRoute(toEdges(r.edges), VEHICLES[v], load);
            const onTarget = uses(r, c.target_way);
            const tSegs = targetSegs(res, c.target_way);
            report.push(`${c.id} ${v} route ${i} (${r.length_km.toFixed(2)} km): ${res.status}`
              + `${onTarget ? `, on target: ${[...new Set(tSegs.map(s => s.status))].join('/')}` : ', avoids target'}`);
            // UNVERIFIED is allowed (fails safe: e.g. a short route with no store rows at all); it is reported
            expect(res.segments.length).toBe(r.edges.length);
            if (c.expect === 'avoid' && onTarget) {
              // Valhalla sent the truck over/under the limit: the engine must catch it, no override
              expect(res.status).toBe('BLOCKED');
              expect(tSegs.some(s => s.status === 'BLOCKED')).toBe(true);
              expect(res.actions).not.toContain('start');
            }
            if (c.expect === 'unknown' && onTarget) {
              expect(res.status).not.toBe('NO_KNOWN_RESTRICTION');
              expect(tSegs.every(s => s.status !== 'PASS')).toBe(true);
            }
            if ((c.expect === 'allow' || c.expect === 'allow_rigid') && i === 0) {
              expect(onTarget, 'best candidate uses the road under the structure').toBe(true);
              // a mass limit on the bridge ABOVE must never block the road below
              expect(res.findings.filter(f => f.result === 'exceeded' && f.osmWayId !== c.target_way
                && f.kind === 'maxweight' && f.taggedOn === 'structure')).toEqual([]);
              expect(tSegs.some(s => s.status === 'BLOCKED')).toBe(false);
            }
            if (c.expect === 'baseline' && i === 0) {
              expect(onTarget, 'best candidate uses the motorway').toBe(true);
              expect(['BLOCKED', 'UNVERIFIED']).not.toContain(res.status);
            }
          }
        });
      }
    });
  }

  it('report (written to ROUTE_RUN_DIR/check-report.txt)', () => {
    writeFileSync(resolve(RUN, 'check-report.txt'), `G9 route set, check engine on ${RUN}\n${report.join('\n')}\n`);
  });
});
