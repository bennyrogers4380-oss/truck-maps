import type {
  CheckOptions, Edge, Finding, Provenance, Restriction, RestrictionKind, RouteResult, StoreLoader, Vehicle,
} from './types';

// Safety rules (SPEC, non-negotiable) as applied here:
// 1. Missing data is UNKNOWN, never clear. No capacity is inferred, copied from a neighbour or defaulted.
// 2. Wording: "No known restriction found"; never "safe"/"legal".
// 3. A known limit exceeded => BLOCKED, and a blocked route offers no start/override action.
// 4. Store fails, hangs, returns garbage, returns nothing for the whole route, or the check throws => UNVERIFIED.
// 5. Every finding tied to a restriction carries that restriction's provenance; a row without full provenance
//    is not trusted (UNKNOWN).
// SPV rows (TMR special purpose vehicles) are never applied to or shown for ordinary trucks.
// Over vs under (SPEC routing 4, only what SPEC says so far): mass applies when driving over a bridge,
// height applies when driving under a structure. A way's own maxheight also applies to traffic on it (OSM
// meaning; e.g. truss bridges), and a structure's mass limits never apply to the road beneath.

export const DEFAULT_TIMEOUT_MS = 10_000;

export const WORDING = {
  clear: 'No known restriction found',
  blocked: 'Blocked: exceeds known limit',
  unknown: 'Unknown limit',
  unverified: 'Unverified: checks could not run',
  atLimit: 'At the posted limit',
} as const;

const MASS_KINDS: ReadonlySet<RestrictionKind> = new Set(['maxweight', 'maxaxleload']);
const LABEL: Record<RestrictionKind, string> = {
  maxheight: 'height', maxwidth: 'width', maxlength: 'length',
  maxweight: 'gross mass', maxaxleload: 'axle group mass', closure: 'closure', network: 'network',
};
const CONFIDENCE = new Set(['high', 'medium', 'low']);

class StoreTimeout extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new StoreTimeout(`restriction data did not load within ${ms} ms`)), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Vehicle dimension as entered; anything not a positive number counts as not entered. Never a default. */
const entered = (v: number | null | undefined): number | null => (finite(v) && v > 0 ? v : null);
/** Compare in whole millimetres / kilograms so 4.3 vs 4.29999999 float noise can't flip a verdict. */
const milli = (v: number) => Math.round(v * 1000);

function validProvenance(p: unknown): p is Provenance {
  if (!p || typeof p !== 'object') return false;
  const q = p as Record<string, unknown>;
  return typeof q.source === 'string' && q.source.trim() !== ''
    && typeof q.licence === 'string' && q.licence.trim() !== ''
    && typeof q.retrievedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(q.retrievedAt)
    && typeof q.confidence === 'string' && CONFIDENCE.has(q.confidence);
}

function fmt(kind: RestrictionKind, v: number): string {
  return MASS_KINDS.has(kind) ? `${+v.toFixed(2)} t` : `${v.toFixed(2)} m`;
}

function where(wayId: number | undefined, edge: Edge | undefined): string {
  const name = edge?.name ? `${edge.name}, ` : '';
  return wayId === undefined ? '' : ` (${name}OSM way ${wayId})`;
}

function vehicleValue(kind: RestrictionKind, v: Vehicle): number | null {
  switch (kind) {
    case 'maxheight': return entered(v.heightM);
    case 'maxwidth': return entered(v.widthM);
    case 'maxlength': return entered(v.lengthM);
    case 'maxweight': return entered(v.grossMassT);
    case 'maxaxleload': {
      // Heaviest axle group, compared with the per-axle tag as written. This can only over-block
      // (a tandem group mass vs a single-axle limit), never under-block. Refined when the rest of the brief lands.
      const g = v.axleGroupMassesT;
      if (!Array.isArray(g) || g.length === 0 || g.some(x => entered(x) === null)) return null;
      return Math.max(...g);
    }
    default: return null;
  }
}

function appliesToVehicle(r: Restriction, v: Vehicle): boolean {
  return r.appliesTo === 'special_purpose_vehicles' ? v.specialPurpose === true : true;
}

function appliesInDirection(r: Restriction, e: Edge): boolean {
  if (r.direction === 'forward') return e.forward === true;
  if (r.direction === 'backward') return e.forward === false;
  return true; // 'both', missing, or anything unrecognised: apply (never drop a limit on a guess)
}

const BASE_KINDS: ReadonlySet<string> = new Set(Object.keys(LABEL));

/**
 * Accept OSM-style compound keys from a store (e.g. "maxheight:physical", "maxheight:signed",
 * "maxheight:forward", "maxweight:backward") as rows of the base kind, so every directional and variant value
 * is applied and the lowest decides. A key we can't read stays as it is and is reported as UNKNOWN.
 */
function normalizeKind(r: Restriction): Restriction {
  const k = String(r.kind);
  if (BASE_KINDS.has(k) || !k.includes(':')) return r;
  const [base, ...parts] = k.split(':');
  if (!BASE_KINDS.has(base)) return r;
  let direction = r.direction;
  const variant: string[] = [];
  for (const p of parts) {
    if (p === 'forward' || p === 'backward') {
      if (direction && direction !== 'both' && direction !== p) return r; // contradictory: leave unread (UNKNOWN)
      direction = p;
    } else variant.push(p);
  }
  return { ...r, kind: base as RestrictionKind, direction, variant: r.variant ?? (variant.join(':') || undefined) };
}

/** Evaluate one restriction row against the vehicle. */
function evaluate(r: Restriction, v: Vehicle, marginM: number, wayId: number | undefined, edge: Edge,
  edgeIndex: number): Finding {
  const base = { restrictionId: r.id ?? null, osmWayId: wayId, kind: r.kind, edgeIndex };
  const label = LABEL[r.kind] ?? String(r.kind);
  const at = where(wayId, edge);

  if (!validProvenance(r.provenance)) {
    return { ...base, result: 'unknown',
      message: `${WORDING.unknown}: ${label} limit has no complete source record, so it is not used${at}` };
  }
  const provenance = r.provenance;

  if (r.kind === 'closure') {
    return { ...base, provenance, result: 'exceeded', message: `${WORDING.blocked}: road closed${at}` };
  }
  if (r.kind === 'network') {
    // Network rules wait for the rest of the brief (TEST_PLAN V-07): flagged, never silently allowed.
    return { ...base, provenance, result: 'unknown', message: `${WORDING.unknown}: heavy vehicle network access not checked yet${at}` };
  }

  const limit = finite(r.value) && r.value > 0 ? r.value : null;
  if (limit === null) {
    const raw = r.rawValue !== undefined ? ` (tag reads "${r.rawValue}")` : '';
    return { ...base, provenance, limit: null, result: 'unknown',
      message: `${WORDING.unknown}: no ${label} limit data${raw}${at}` };
  }

  const mine = vehicleValue(r.kind, v);
  if (mine === null) {
    return { ...base, provenance, limit, vehicleValue: null, result: 'unknown',
      message: `${WORDING.unknown}: vehicle ${label} not entered, so the ${fmt(r.kind, limit)} limit can't be checked${at}` };
  }

  const L = milli(limit), V = milli(mine);
  const detail = `vehicle ${label} ${fmt(r.kind, mine)}, posted limit ${fmt(r.kind, limit)}`;
  if (V > L) {
    const note = r.kind === 'maxaxleload'
      ? '. Conservative check: your heaviest axle group mass is compared with the posted axle limit' : '';
    return { ...base, provenance, limit, vehicleValue: mine, result: 'exceeded', message: `${WORDING.blocked}: ${detail}${note}${at}` };
  }
  if (V === L) {
    return { ...base, provenance, limit, vehicleValue: mine, result: 'at_limit', message: `${WORDING.atLimit}: ${detail}${at}` };
  }
  if (r.kind === 'maxheight' && L - V <= milli(marginM)) {
    return { ...base, provenance, limit, vehicleValue: mine, result: 'at_limit',
      message: `${WORDING.atLimit}: ${detail}, inside your ${marginM.toFixed(2)} m clearance margin${at}` };
  }
  return { ...base, provenance, limit, vehicleValue: mine, result: 'within', message: `Within known limit: ${detail}${at}` };
}

function unverified(reason: string, findings: Finding[] = []): RouteResult {
  return {
    status: 'UNVERIFIED',
    message: `${WORDING.unverified} (${reason})`,
    findings: [...findings, { restrictionId: null, result: 'check_failed', message: `${WORDING.unverified}: ${reason}` }],
    actions: ['details', 'start'],
  };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function runChecks(edges: Edge[], rows: Restriction[], vehicle: Vehicle, marginM: number): RouteResult {
  const byWay = new Map<number, Restriction[]>();
  for (const r of rows) {
    if (!r || typeof r !== 'object') throw new Error('restriction store returned a malformed row');
    if (!finite(r.osmWayId)) continue;
    const row = normalizeKind(r);
    const list = byWay.get(r.osmWayId);
    if (list) list.push(row); else byWay.set(r.osmWayId, [row]);
  }

  const findings: Finding[] = [];
  let lookupHit = false;

  edges.forEach((edge, i) => {
    if (!edge || !finite(edge.osmWayId)) throw new Error(`route edge ${i} has no OSM way ID`);

    // 1. The way the vehicle drives on: every kind, in the matching direction. Every variant row
    //    (maxheight:physical, :signed, ...) is applied, so the lowest value decides.
    const own = byWay.get(edge.osmWayId) ?? [];
    if (own.length) lookupHit = true;
    // A way's own maxheight limits traffic ON that way, bridges included (trusses, portals over the deck).
    const ownApplicable = own.filter(r => appliesToVehicle(r, vehicle) && appliesInDirection(r, edge));
    for (const r of ownApplicable) findings.push(evaluate(r, vehicle, marginM, edge.osmWayId, edge, i));

    if (edge.isBridge && !ownApplicable.some(r => r.kind === 'maxweight')) {
      findings.push({ restrictionId: null, osmWayId: edge.osmWayId, kind: 'maxweight', limit: null, edgeIndex: i,
        result: 'unknown', message: `${WORDING.unknown}: bridge with no mass limit data${where(edge.osmWayId, edge)}` });
    }

    // 2. Structures the vehicle passes under: height only. Until SPEC routing 4 says how under-clearance is
    //    stored, the structure's own maxheight rows (every direction and variant) are applied to the road below.
    //    The lowest decides. This can only over-block.
    for (const sid of Array.isArray(edge.passesUnder) ? edge.passesUnder : []) {
      if (!finite(sid)) throw new Error(`route edge ${i} has a bad passesUnder way ID`);
      const above = byWay.get(sid) ?? [];
      if (above.length) lookupHit = true;
      const heights = above.filter(r => String(r.kind).startsWith('maxheight') && appliesToVehicle(r, vehicle));
      for (const r of heights) findings.push(evaluate(r, vehicle, marginM, sid, edge, i));
      if (heights.length === 0) {
        findings.push({ restrictionId: null, osmWayId: sid, kind: 'maxheight', limit: null, edgeIndex: i,
          result: 'unknown', message: `${WORDING.unknown}: structure overhead with no clearance data${where(sid, undefined)}` });
      }
    }
  });

  const exceeded = findings.filter(f => f.result === 'exceeded');
  if (exceeded.length) {
    return { status: 'BLOCKED', message: `${WORDING.blocked} (${plural(exceeded.length, 'item')})`, findings, actions: ['details'] };
  }
  if (!lookupHit) {
    return unverified('no restriction data found anywhere on this route; the data may not have loaded', findings);
  }
  const unknown = findings.filter(f => f.result === 'unknown');
  if (unknown.length) {
    return { status: 'UNKNOWN_ITEMS', message: `${WORDING.unknown} on ${plural(unknown.length, 'item')}: no limit data, not checked`,
      findings, actions: ['details', 'start'] };
  }
  const atLimit = findings.filter(f => f.result === 'at_limit').length;
  return {
    status: 'NO_KNOWN_RESTRICTION',
    message: atLimit ? `${WORDING.clear} (${plural(atLimit, 'item')} at the posted limit)` : WORDING.clear,
    findings, actions: ['details', 'start'],
  };
}

/**
 * Check one candidate route. Never throws: anything that goes wrong comes back as UNVERIFIED.
 * Precedence: BLOCKED > UNVERIFIED > UNKNOWN_ITEMS > NO_KNOWN_RESTRICTION.
 */
export async function checkRoute(edges: Edge[], vehicle: Vehicle, load: StoreLoader, opts: CheckOptions = {}): Promise<RouteResult> {
  try {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const marginM = opts.clearanceMarginM ?? 0;
    if (!finite(timeoutMs) || timeoutMs <= 0) return unverified('bad timeout setting');
    if (!finite(marginM) || marginM < 0) return unverified('bad clearance margin setting');
    if (!vehicle || typeof vehicle !== 'object') return unverified('no vehicle profile');
    if (!Array.isArray(edges) || edges.length === 0) return unverified('route has no road segments to check');

    let rows: unknown;
    try {
      rows = await withTimeout(Promise.resolve().then(load), timeoutMs);
    } catch (e) {
      return unverified(e instanceof StoreTimeout ? errText(e) : `restriction data would not load: ${errText(e)}`);
    }
    if (!Array.isArray(rows)) return unverified('restriction data was not a list');
    return runChecks(edges, rows as Restriction[], vehicle, marginM);
  } catch (e) {
    return unverified(`check failed: ${errText(e)}`);
  }
}
