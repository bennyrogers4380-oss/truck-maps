// Request validation and the vehicle -> Valhalla mapping. The engine Vehicle (contract v2) is what the client
// sends; nothing is defaulted. Valhalla needs a few numbers to shape CANDIDATES only; the check engine still
// checks every candidate against the store with the vehicle exactly as entered.
import type { AxleGroup, Vehicle } from '@truck-maps/check';

export class InputError extends Error {}

export interface RouteRequest {
  from: [number, number]; // [lat, lon]
  to: [number, number];
  vehicle: Vehicle;
  hazmat: boolean;
  alternates: number;
}

/** What truck_route.py takes (routing/EDGES.md "Vehicle input"). */
export interface ValhallaVehicle {
  height_m: number; width_m: number; length_m: number; gross_mass_t: number; axle_load_t: number;
  axle_count?: number; hazmat: boolean;
}

const GROUP_TYPES = new Set(['single', 'tandem', 'tri', 'quad']);
const VEHICLE_TYPES = new Set(['rigid', 'semi', 'b-double']);
// SEQ routing tiles cover roughly this box (routing/README.md). Points outside can't be routed.
export const SEQ_BOX = { minLon: 151.8, minLat: -28.4, maxLon: 153.65, maxLat: -26.0 };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function latLon(v: unknown, name: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)))
    throw new InputError(`${name} must be [lat, lon]`);
  const [lat, lon] = v as [number, number];
  if (lat < SEQ_BOX.minLat || lat > SEQ_BOX.maxLat || lon < SEQ_BOX.minLon || lon > SEQ_BOX.maxLon)
    throw new InputError(`${name} is outside South East Queensland, which is the only area this prototype covers`);
  return [lat, lon];
}

function num(v: unknown, name: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new InputError(`vehicle.${name} must be a positive number or null`);
  return v;
}

export function parseRequest(body: unknown): RouteRequest {
  if (!isObj(body)) throw new InputError('request body must be a JSON object');
  const v = body.vehicle;
  if (!isObj(v)) throw new InputError('vehicle is required');
  if (typeof v.type !== 'string' || !VEHICLE_TYPES.has(v.type)) throw new InputError('vehicle.type must be rigid, semi or b-double');
  let axleGroups: AxleGroup[] | null = null;
  if (v.axleGroups !== null && v.axleGroups !== undefined) {
    if (!Array.isArray(v.axleGroups) || v.axleGroups.length > 12) throw new InputError('vehicle.axleGroups must be a list or null');
    axleGroups = v.axleGroups.map((g, i) => {
      if (!isObj(g) || typeof g.type !== 'string' || !GROUP_TYPES.has(g.type)) throw new InputError(`vehicle.axleGroups[${i}].type must be single, tandem, tri or quad`);
      if (typeof g.axles !== 'number' || !Number.isInteger(g.axles) || g.axles < 1 || g.axles > 4) throw new InputError(`vehicle.axleGroups[${i}].axles must be 1 to 4`);
      return { type: g.type as AxleGroup['type'], axles: g.axles, massT: num(g.massT, `axleGroups[${i}].massT`) };
    });
  }
  const vehicle: Vehicle = {
    type: v.type as Vehicle['type'],
    heightM: num(v.heightM, 'heightM'),
    widthM: num(v.widthM, 'widthM'),
    lengthM: num(v.lengthM, 'lengthM'),
    grossMassT: num(v.grossMassT, 'grossMassT'),
    axleGroups,
  };
  if (v.axleCount !== undefined) vehicle.axleCount = num(v.axleCount, 'axleCount');
  for (const k of ['trailer', 'massScheme', 'networkClass'] as const) {
    if (typeof v[k] === 'string') (vehicle as unknown as Record<string, unknown>)[k] = v[k];
  }
  for (const k of ['specialPurpose', 'restrictedAccess'] as const) {
    if (typeof v[k] === 'boolean') vehicle[k] = v[k] as boolean;
  }
  const alternates = body.alternates ?? 2;
  if (typeof alternates !== 'number' || !Number.isInteger(alternates) || alternates < 0 || alternates > 3)
    throw new InputError('alternates must be 0 to 3');
  if (body.hazmat !== undefined && typeof body.hazmat !== 'boolean') throw new InputError('hazmat must be true or false');
  return { from: latLon(body.from, 'from'), to: latLon(body.to, 'to'), vehicle, hazmat: body.hazmat === true, alternates };
}

/**
 * Numbers for Valhalla's truck costing. Height, width, length and gross mass must be entered: we never let
 * Valhalla use its built-in default truck. The heaviest axle load is only a routing hint: from the axle groups
 * when every group mass is entered, otherwise the gross mass (an upper bound, so Valhalla avoids more, never less).
 */
export function valhallaVehicle(v: Vehicle, hazmat: boolean): ValhallaVehicle {
  const missing = (
    [['heightM', 'height'], ['widthM', 'width'], ['lengthM', 'length'], ['grossMassT', 'gross mass']] as const
  ).filter(([k]) => v[k] === null).map(([, label]) => label);
  if (missing.length) throw new InputError(`Enter your vehicle's ${missing.join(', ')} to get routes`);
  const groups = v.axleGroups ?? [];
  const allMasses = groups.length > 0 && groups.every((g) => g.massT !== null);
  const axleLoad = allMasses ? Math.max(...groups.map((g) => (g.massT as number) / g.axles)) : (v.grossMassT as number);
  const axleCount = groups.length > 0 ? groups.reduce((a, g) => a + g.axles, 0) : v.axleCount ?? undefined;
  const out: ValhallaVehicle = {
    height_m: v.heightM as number, width_m: v.widthM as number, length_m: v.lengthM as number,
    gross_mass_t: v.grossMassT as number, axle_load_t: Math.round(axleLoad * 100) / 100, hazmat,
  };
  if (axleCount !== undefined && axleCount !== null && axleCount >= 2) out.axle_count = Math.round(axleCount);
  return out;
}
