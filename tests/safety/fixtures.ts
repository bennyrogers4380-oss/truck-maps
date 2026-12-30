// TEST FIXTURE ONLY: synthetic restrictions and edges. Not real places, never in a production build (SPEC 6).
import type { Edge, Provenance, Restriction, Vehicle } from './contract';

export const FIX: Provenance = {
  source: 'TEST FIXTURE: synthetic, not a real structure',
  licence: 'test-only',
  retrievedAt: '2026-12-30',
  confidence: 'high',
};

let n = 0;
export const r = (p: Partial<Restriction> & Pick<Restriction, 'kind' | 'value' | 'osmWayId'>): Restriction => ({
  id: `fixture-${++n}`, appliesTo: 'all', direction: 'both', provenance: FIX, fixture: true, ...p,
});

// Ways 9000000xx are synthetic IDs.
export const road = (id: number, extra: Partial<Edge> = {}): Edge => ({ osmWayId: id, forward: true, ...extra });
export const bridge = (id: number) => road(id, { isBridge: true });
export const under = (id: number, structure: number) => road(id, { passesUnder: [structure] });

export const rigid: Vehicle = {
  type: 'rigid', heightM: 4.3, widthM: 2.5, lengthM: 12.5, grossMassT: 22,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16 }],
};
export const semi: Vehicle = {
  type: 'semi', heightM: 4.3, widthM: 2.5, lengthM: 19, grossMassT: 42.5,
  axleGroups: [{ type: 'single', axles: 1, massT: 6 }, { type: 'tandem', axles: 2, massT: 16.5 }, { type: 'tri', axles: 3, massT: 20 }],
};

export const ok = (rs: Restriction[]) => async () => rs;
// Synthetic masses for tests only; not NHVR mass limits.
export const failing = async (): Promise<Restriction[]> => { throw new Error('store unavailable (fixture)'); };
export const hanging = () => new Promise<Restriction[]>(() => { /* never resolves */ });
