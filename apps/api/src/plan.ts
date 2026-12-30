// POST /route core: Valhalla candidates -> independent check of EVERY candidate -> reroute around BLOCKED ways.
// Safety (SPEC): Valhalla is never the check. Any failure gives UNVERIFIED, never a clear route. A BLOCKED route
// is returned with its reasons and no start action; there is no override.
import { checkRoute, WORDING, type Edge, type RouteResult, type StoreLoader, type Vehicle } from '@truck-maps/check';
import { decodePolyline6, midpoint, midpointWithHeading } from './polyline';
import { valhallaVehicle, type RouteRequest, type ValhallaVehicle } from './vehicle';

/** routing/EDGES.md (truck-maps.candidates.v1), only the fields used here. */
export interface CandidateEdge {
  way_id: number | null; begin_shape_index: number; end_shape_index: number; length_km: number | null;
  bridge: boolean; tunnel: boolean; layer: number | string | null; direction: 'forward' | 'backward' | null;
  /** Raw OSM oneway tag ("yes", "-1", "implied" = motorway/roundabout, ...); null = not tagged. */
  oneway?: string | null; oneway_known?: boolean;
  names?: string[];
}
export interface CandidateRouteV1 { index: number; length_km: number; time_s: number; shape: string; edges: CandidateEdge[] }
export interface CandidatesV1 { format: string; routes: CandidateRouteV1[]; engine?: { tiles?: string[] | null } }

/** A point Valhalla must avoid next round. heading + bridge keep it on the blocked edge itself (truck_route.py). */
export interface ExcludePoint { lat: number; lon: number; heading?: number; bridge: boolean }
export interface CandidateQuery {
  from: [number, number]; to: [number, number]; alternates: number; vehicle: ValhallaVehicle;
  exclude_locations: ExcludePoint[];
}
export type FetchCandidates = (q: CandidateQuery) => Promise<CandidatesV1>;

/** Same shape as the web app's CandidateRoute (apps/web/src/types.ts). */
export interface ApiRoute {
  id: string; label: string; distanceM: number; durationS: number;
  geometry: [number, number][]; // [lon, lat]
  check: RouteResult;
  findingLocations?: Record<number, [number, number]>; // [lon, lat]
  round: number; // 0 = first request, 1..3 = reroute rounds
}
export interface ApiRouteSet {
  requestId: string; createdAt: string; routes: ApiRoute[];
  error?: string;
  /** Plain-language summary when every route found is blocked, or rerouting was needed. */
  explanation?: string;
  rounds: { round: number; candidates: number; blocked: number; excluded: number; error?: string }[];
  engine?: { tiles?: string[] | null };
}

/** Reroute rounds after the first request (lead's brief: max 3, recheck every round). */
export const MAX_REROUTE_ROUNDS = 3;
const MAX_ROUTES_SHOWN = 5;

/** Edge lengths may differ from the route summary by rounding; more than this means road is missing. */
const LENGTH_TOLERANCE_KM = 0.05;
const LENGTH_TOLERANCE_FRAC = 0.02;

/**
 * The edges must cover the WHOLE route: contiguous from shape point 0 to the last point, and their lengths must
 * add up to the route length. Otherwise part of the road would never be checked (QA API-01/02) => UNVERIFIED.
 */
export function coverageProblem(edges: CandidateEdge[], shapePoints: number, routeLengthKm: number): string | undefined {
  if (edges.length === 0) return 'route has no road segments';
  if (edges[0].begin_shape_index !== 0) return 'road segments do not start at the start of the route';
  for (let i = 1; i < edges.length; i++)
    if (edges[i].begin_shape_index !== edges[i - 1].end_shape_index) return `gap in the road segments after segment ${i - 1}`;
  for (const e of edges)
    if (!(e.end_shape_index >= e.begin_shape_index)) return 'a road segment has a bad shape range';
  if (edges[edges.length - 1].end_shape_index !== shapePoints - 1) return 'road segments stop before the end of the route';
  const sum = edges.reduce((a, e) => a + (typeof e.length_km === 'number' ? e.length_km : NaN), 0);
  if (!Number.isFinite(sum)) return 'a road segment has no length';
  if (!(typeof routeLengthKm === 'number' && Number.isFinite(routeLengthKm))) return 'route has no length';
  if (Math.abs(sum - routeLengthKm) > Math.max(LENGTH_TOLERANCE_KM, LENGTH_TOLERANCE_FRAC * routeLengthKm))
    return `road segments add up to ${sum.toFixed(2)} km but the route is ${routeLengthKm.toFixed(2)} km`;
  return undefined;
}

/** OSM oneway tag -> engine Edge.oneway (one-way in the drawing direction). '-1' is handled by the caller. */
function onewayOf(raw: string | null | undefined): boolean | null {
  if (raw === null || raw === undefined) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1' || v === 'implied') return true;
  if (v === 'no' || v === 'false' || v === '0') return false;
  return null; // alternating, reversible, -1, conditional ...: not a plain one-way in drawing direction
}

/** Valhalla edge -> engine Edge. A missing way id or direction can't be checked: the caller makes it UNVERIFIED. */
export function toEngineEdges(edges: CandidateEdge[]): { edges: Edge[]; problem?: string } {
  const out: Edge[] = [];
  for (const [i, e] of edges.entries()) {
    if (typeof e.way_id !== 'number' || !Number.isFinite(e.way_id)) return { edges: out, problem: `road segment ${i} has no OSM way id` };
    if (e.direction !== 'forward' && e.direction !== 'backward') return { edges: out, problem: `road segment ${i} has no travel direction` };
    if (e.oneway_known !== true) return { edges: out, problem: 'one-way data did not load' };
    const forward = e.direction === 'forward';
    if (typeof e.oneway === 'string' && e.oneway.trim() === '-1' && forward)
      return { edges: out, problem: `road segment ${i} (OSM way ${e.way_id}) is driven against a one-way street` };
    const edge: Edge = { osmWayId: e.way_id, forward, isBridge: e.bridge === true, isTunnel: e.tunnel === true, oneway: onewayOf(e.oneway) };
    if (typeof e.length_km === 'number') edge.lengthM = Math.round(e.length_km * 1000 * 10) / 10;
    if (typeof e.layer === 'number') edge.layer = e.layer;
    if (e.names?.length) edge.name = e.names[0];
    out.push(edge);
  }
  return { edges: out };
}

function unverifiedResult(reason: string): RouteResult {
  return {
    status: 'UNVERIFIED', message: `${WORDING.unverified}: ${reason}`,
    findings: [{ restrictionId: null, result: 'check_failed', message: `${WORDING.unverified}: ${reason}` }],
    segments: [], actions: ['details'], checkId: `api-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    checkedAt: new Date().toISOString(),
  };
}

function label(edges: CandidateEdge[]): string {
  const byName = new Map<string, number>();
  for (const e of edges) for (const n of e.names ?? []) byName.set(n, (byName.get(n) ?? 0) + (e.length_km ?? 0));
  const best = [...byName.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? `Via ${best[0]}` : 'Route';
}

interface Checked { cand: CandidateRouteV1; points: [number, number][]; check: RouteResult; round: number }

async function checkOne(cand: CandidateRouteV1, vehicle: Vehicle, load: StoreLoader, round: number): Promise<Checked> {
  let points: [number, number][] = [];
  try {
    points = decodePolyline6(cand.shape);
  } catch {
    return { cand, points, check: unverifiedResult('route shape could not be read'), round };
  }
  const gap = coverageProblem(cand.edges ?? [], points.length, cand.length_km);
  if (gap) return { cand, points, check: unverifiedResult(`not every part of the route could be checked: ${gap}`), round };
  const { edges, problem } = toEngineEdges(cand.edges ?? []);
  if (problem) return { cand, points, check: unverifiedResult(problem), round };
  let check: RouteResult;
  try {
    check = await checkRoute(edges, vehicle, load);
  } catch (e) {
    check = unverifiedResult(`check failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (check.status === 'UNVERIFIED' && /no restriction data found anywhere on this route/.test(check.message))
    check = { ...check, message: NO_DATA_MESSAGE };
  return { cand, points, check, round };
}

/** A point on every BLOCKED segment, used as Valhalla exclude_locations next round. */
function blockedPoints(c: Checked): ExcludePoint[] {
  const out: ExcludePoint[] = [];
  for (const s of c.check.segments ?? []) {
    if (s.status !== 'BLOCKED') continue;
    const e = c.cand.edges[s.edgeIndex];
    if (!e) continue;
    try {
      const { at, heading } = midpointWithHeading(c.points, e.begin_shape_index, e.end_shape_index);
      const p: ExcludePoint = { lat: at[0], lon: at[1], bridge: e.bridge === true };
      if (heading !== null) p.heading = Math.round(heading) % 360;
      out.push(p);
    } catch { /* no shape */ }
  }
  return out;
}

const key = (p: ExcludePoint) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)},${p.heading ?? ''},${p.bridge}`;

function toApiRoute(c: Checked, n: number): ApiRoute {
  const locs: Record<number, [number, number]> = {};
  c.check.findings.forEach((f, i) => {
    const e = f.edgeIndex !== undefined ? c.cand.edges[f.edgeIndex] : undefined;
    if (!e) return;
    try {
      const [lat, lon] = midpoint(c.points, e.begin_shape_index, e.end_shape_index);
      locs[i] = [lon, lat];
    } catch { /* no shape */ }
  });
  return {
    id: `r${n}`, label: label(c.cand.edges ?? []), distanceM: Math.round(c.cand.length_km * 1000), durationS: Math.round(c.cand.time_s),
    geometry: c.points.map(([lat, lon]) => [lon, lat]), check: c.check, findingLocations: locs, round: c.round,
  };
}

/** Words for a limit, e.g. "gross mass limit 12 t". */
const KIND_WORDS: Record<string, [string, string]> = {
  maxheight: ['height limit', 'm'], maxwidth: ['width limit', 'm'], maxlength: ['length limit', 'm'],
  maxweight: ['gross mass limit', 't'], maxaxleload: ['axle mass limit', 't'], max_axle_group: ['axle group mass limit', 't'],
  closure: ['road closed', ''], hgv_access: ['no trucks', ''],
};

/** A blocking item (same OSM way) on EVERY route, as "<road> (<limit>)" (brief routing item 5), or null. */
function commonBlock(all: Checked[]): string | null {
  const per = all.map((c) => new Map(c.check.findings.filter((f) => f.result === 'exceeded' && typeof f.osmWayId === 'number')
    .map((f) => [f.osmWayId as number, { f, c }])));
  const first = per[0];
  for (const [way, { f, c }] of first) {
    if (!per.every((m) => m.has(way))) continue;
    const e = f.edgeIndex !== undefined ? c.cand.edges[f.edgeIndex] : undefined;
    const road = e?.names?.find((n) => /[a-z]/.test(n)) ?? e?.names?.[0] ?? `OSM way ${way}`;
    const [words, unit] = KIND_WORDS[f.kind ?? ''] ?? ['a known limit', ''];
    const lim = (f as { limit?: number | null }).limit;
    return `${road} (${words}${typeof lim === 'number' ? ` ${lim} ${unit}`.trimEnd() : ''})`;
  }
  return null;
}

/** QA G9: a route with no store rows at all says so plainly (still UNVERIFIED). */
export const NO_DATA_MESSAGE = 'No restriction data along this route: the checks could not confirm anything. Check signs.';

/** QA G8: plain words first, technical detail after. */
export const ROUTING_DOWN_MESSAGE = 'No route could be checked: the routing service is not available. Check signs.';
export const NO_ROUTE_MESSAGE = 'No route could be found or checked between these points. Check signs.';

export interface PlanDeps { fetchCandidates: FetchCandidates; load: StoreLoader; now?: () => Date }

export async function planRoutes(req: RouteRequest, deps: PlanDeps): Promise<ApiRouteSet> {
  const createdAt = (deps.now?.() ?? new Date()).toISOString();
  const requestId = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const vv = valhallaVehicle(req.vehicle, req.hazmat); // InputError if a required number is missing
  const set: ApiRouteSet = { requestId, createdAt, routes: [], rounds: [] };
  const all: Checked[] = [];
  const seenShapes = new Set<string>();
  const exclude = new Map<string, ExcludePoint>();

  for (let round = 0; round <= MAX_REROUTE_ROUNDS; round++) {
    let cands: CandidatesV1;
    try {
      cands = await deps.fetchCandidates({ from: req.from, to: req.to, alternates: req.alternates, vehicle: vv, exclude_locations: [...exclude.values()] });
      if (!cands || !Array.isArray(cands.routes)) throw new Error('routing service returned no route list');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (round === 0) return { ...set, error: `${ROUTING_DOWN_MESSAGE} (Routing failed: ${msg})`, rounds: [{ round, candidates: 0, blocked: 0, excluded: 0, error: msg }] };
      set.rounds.push({ round, candidates: 0, blocked: 0, excluded: exclude.size, error: msg });
      break; // e.g. the start or destination is itself on an excluded road
    }
    if (round === 0) set.engine = cands.engine;
    if (round === 0 && cands.routes.length === 0)
      return { ...set, error: NO_ROUTE_MESSAGE, rounds: [{ round, candidates: 0, blocked: 0, excluded: 0, error: 'routing service returned no routes' }] };
    const fresh = cands.routes.filter((r) => !seenShapes.has(r.shape));
    fresh.forEach((r) => seenShapes.add(r.shape));
    // Every candidate is checked, every round: nothing from an earlier round is reused (SPEC routing 9).
    const checked = await Promise.all(fresh.map((r) => checkOne(r, req.vehicle, deps.load, round)));
    all.push(...checked);
    const blocked = checked.filter((c) => c.check.status === 'BLOCKED');
    set.rounds.push({ round, candidates: cands.routes.length, blocked: blocked.length, excluded: exclude.size });
    if (all.some((c) => c.check.status !== 'BLOCKED')) break; // something not blocked: done
    if (round === MAX_REROUTE_ROUNDS) break;
    const before = exclude.size;
    for (const c of blocked) for (const p of blockedPoints(c)) exclude.set(key(p), p);
    if (exclude.size === before || exclude.size > 50) break; // nothing new to avoid, or too many points
  }

  // Not blocked first (best verdict, then quickest), then blocked ones so the driver can see why.
  const rank = { NO_KNOWN_RESTRICTION: 0, UNKNOWN_ITEMS: 1, UNVERIFIED: 2, BLOCKED: 3 } as const;
  const sorted = [...all].sort((a, b) => rank[a.check.status] - rank[b.check.status] || a.cand.time_s - b.cand.time_s);
  set.routes = sorted.slice(0, MAX_ROUTES_SHOWN).map((c, i) => toApiRoute(c, i));

  const rerouted = set.rounds.length > 1;
  if (all.length > 0 && all.every((c) => c.check.status === 'BLOCKED')) {
    const common = commonBlock(all);
    if (common) {
      set.explanation = `Every route to this destination crosses ${common}. No route found within your vehicle's limits.`
        + (set.rounds.at(-1)?.error ? ' Rerouting stopped: the start or destination may be on a blocked road.' : '');
      return set;
    }
    const reasons = [...new Set(all.flatMap((c) => c.check.findings.filter((f) => f.result === 'exceeded').map((f) => f.message)))];
    set.explanation = `No route found without exceeding a known limit${rerouted ? ` after ${set.rounds.length - 1} reroute round(s)` : ''}. `
      + `Blocked by: ${reasons.slice(0, 5).join('; ') || 'a known limit'}${reasons.length > 5 ? ` and ${reasons.length - 5} more` : ''}.`
      + (set.rounds.at(-1)?.error ? ' Rerouting stopped: the start or destination may be on a blocked road.' : '');
  } else if (rerouted) {
    set.explanation = `The first routes found were blocked by a known limit, so the route was searched again around those roads (${set.rounds.length - 1} reroute round(s)). Every route shown was checked again.`;
  }
  return set;
}
