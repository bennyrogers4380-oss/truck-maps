// POST /route core: Valhalla candidates -> independent check of EVERY candidate -> reroute around BLOCKED ways.
// Safety (SPEC): Valhalla is never the check. Any failure gives UNVERIFIED, never a clear route. A BLOCKED route
// is returned with its reasons and no start action; there is no override.
import { checkRoute, WORDING, type Edge, type RouteResult, type StoreLoader, type Vehicle } from '@truck-maps/check';
import { decodePolyline6, midpoint } from './polyline';
import { valhallaVehicle, type RouteRequest, type ValhallaVehicle } from './vehicle';

/** routing/EDGES.md (truck-maps.candidates.v1), only the fields used here. */
export interface CandidateEdge {
  way_id: number | null; begin_shape_index: number; end_shape_index: number; length_km: number | null;
  bridge: boolean; tunnel: boolean; layer: number | string | null; direction: 'forward' | 'backward' | null;
  names?: string[];
}
export interface CandidateRouteV1 { index: number; length_km: number; time_s: number; shape: string; edges: CandidateEdge[] }
export interface CandidatesV1 { format: string; routes: CandidateRouteV1[]; engine?: { tiles?: string[] | null } }

export interface CandidateQuery {
  from: [number, number]; to: [number, number]; alternates: number; vehicle: ValhallaVehicle;
  exclude_locations: [number, number][];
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

/** Valhalla edge -> engine Edge. A missing way id or direction can't be checked: the caller makes it UNVERIFIED. */
export function toEngineEdges(edges: CandidateEdge[]): { edges: Edge[]; problem?: string } {
  const out: Edge[] = [];
  for (const [i, e] of edges.entries()) {
    if (typeof e.way_id !== 'number' || !Number.isFinite(e.way_id)) return { edges: out, problem: `road segment ${i} has no OSM way id` };
    if (e.direction !== 'forward' && e.direction !== 'backward') return { edges: out, problem: `road segment ${i} has no travel direction` };
    const edge: Edge = { osmWayId: e.way_id, forward: e.direction === 'forward', isBridge: e.bridge === true, isTunnel: e.tunnel === true };
    if (typeof e.length_km === 'number') edge.lengthM = Math.round(e.length_km * 1000 * 10) / 10;
    if (typeof e.layer === 'number') edge.layer = e.layer;
    if (e.names?.length) edge.name = e.names[0];
    out.push(edge); // oneway left undefined: Valhalla doesn't give the raw tag (= not tagged as far as we know)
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
  const { edges, problem } = toEngineEdges(cand.edges ?? []);
  if (problem) return { cand, points, check: unverifiedResult(problem), round };
  let check: RouteResult;
  try {
    check = await checkRoute(edges, vehicle, load);
  } catch (e) {
    check = unverifiedResult(`check failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { cand, points, check, round };
}

/** Midpoints ([lat, lon]) of every BLOCKED segment, used as Valhalla exclude_locations next round. */
function blockedPoints(c: Checked): [number, number][] {
  const out: [number, number][] = [];
  for (const s of c.check.segments ?? []) {
    if (s.status !== 'BLOCKED') continue;
    const e = c.cand.edges[s.edgeIndex];
    if (!e) continue;
    try { out.push(midpoint(c.points, e.begin_shape_index, e.end_shape_index)); } catch { /* no shape */ }
  }
  return out;
}

const key = (p: [number, number]) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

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

export interface PlanDeps { fetchCandidates: FetchCandidates; load: StoreLoader; now?: () => Date }

export async function planRoutes(req: RouteRequest, deps: PlanDeps): Promise<ApiRouteSet> {
  const createdAt = (deps.now?.() ?? new Date()).toISOString();
  const requestId = `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const vv = valhallaVehicle(req.vehicle, req.hazmat); // InputError if a required number is missing
  const set: ApiRouteSet = { requestId, createdAt, routes: [], rounds: [] };
  const all: Checked[] = [];
  const seenShapes = new Set<string>();
  const exclude = new Map<string, [number, number]>();

  for (let round = 0; round <= MAX_REROUTE_ROUNDS; round++) {
    let cands: CandidatesV1;
    try {
      cands = await deps.fetchCandidates({ from: req.from, to: req.to, alternates: req.alternates, vehicle: vv, exclude_locations: [...exclude.values()] });
      if (!cands || !Array.isArray(cands.routes)) throw new Error('routing service returned no route list');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (round === 0) return { ...set, error: `Routing failed: ${msg}`, rounds: [{ round, candidates: 0, blocked: 0, excluded: 0, error: msg }] };
      set.rounds.push({ round, candidates: 0, blocked: 0, excluded: exclude.size, error: msg });
      break; // e.g. the start or destination is itself on an excluded road
    }
    if (round === 0) set.engine = cands.engine;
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
    const reasons = [...new Set(all.flatMap((c) => c.check.findings.filter((f) => f.result === 'exceeded').map((f) => f.message)))];
    set.explanation = `No route found without exceeding a known limit${rerouted ? ` after ${set.rounds.length - 1} reroute round(s)` : ''}. `
      + `Blocked by: ${reasons.slice(0, 5).join('; ') || 'a known limit'}${reasons.length > 5 ? ` and ${reasons.length - 5} more` : ''}.`
      + (set.rounds.at(-1)?.error ? ' Rerouting stopped: the start or destination may be on a blocked road.' : '');
  } else if (rerouted) {
    set.explanation = `The first routes found were blocked by a known limit, so the route was searched again around those roads (${set.rounds.length - 1} reroute round(s)). Every route shown was checked again.`;
  }
  return set;
}
