import type {
  AxleGroup, CheckOptions, Edge, Finding, Provenance, Restriction, RestrictionKind, RouteResult, Segment,
  StoreData, StoreLoader, UnderEntry, Vehicle,
} from './types';

// Safety rules (SPEC, non-negotiable) as applied here:
// 1. Missing data is UNKNOWN, never clear. No capacity is inferred, copied from a neighbour or defaulted.
// 2. Wording: "No known restriction found"; never "safe"/"legal". Segment status PASS is internal only.
// 3. A known limit exceeded => BLOCKED, and a blocked route offers no start/override action.
// 4. Store fails, hangs, returns garbage, returns nothing for the whole route, network data for a restricted
//    access vehicle didn't load, or the check throws => UNVERIFIED.
// 5. Every finding tied to a restriction carries that restriction's provenance; a row without full provenance
//    is not trusted (UNKNOWN).
// SPV rows (TMR special purpose vehicles) are never applied to or shown for ordinary trucks.
// Over vs under (SPEC routing 4): mass applies when driving over a way (bridge); height applies from the way
// driven on AND from every structure passed under. A structure's mass limits never apply to the road beneath.
// Conflicts: several values for the same thing on the same way => the stricter is used and every source named.
// Network data (SPEC routing 6) is guidance only: nothing here says a route is approved or authorised.
// Every call loads the store afresh and returns a new checkId: no cached verdicts (SPEC routing 9).

export const DEFAULT_TIMEOUT_MS = 10_000;

export const WORDING = {
  clear: 'No known restriction found',
  blocked: 'Blocked: exceeds known limit',
  unknown: 'Unknown limit',
  unverified: 'Unverified: checks could not run',
  atLimit: 'At the posted limit',
  networkGuidance: 'Network data is guidance only: check your permit, notice and signs',
} as const;

const MASS_KINDS: ReadonlySet<string> = new Set(['maxweight', 'maxaxleload', 'max_axle_group']);
const LIMIT_KINDS: ReadonlySet<string> = new Set(['maxheight', 'maxwidth', 'maxlength', 'maxweight', 'maxaxleload', 'max_axle_group']);
const LABEL: Record<RestrictionKind, string> = {
  maxheight: 'height', maxwidth: 'width', maxlength: 'length',
  maxweight: 'gross mass', maxaxleload: 'single axle mass', max_axle_group: 'axle group mass',
  closure: 'closure', hgv_access: 'truck access', network: 'network',
};
const BASE_KINDS: ReadonlySet<string> = new Set(Object.keys(LABEL));
const GROUP_TYPES: ReadonlySet<string> = new Set(['single', 'tandem', 'tri', 'quad']);
const CONFIDENCE = new Set(['high', 'medium', 'low']);

class StoreTimeout extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new StoreTimeout(`restriction data did not load within ${ms} ms`)), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Vehicle value as entered; anything not a positive number counts as not entered. Never a default. */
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

const fmt = (kind: string, v: number) => (MASS_KINDS.has(kind) ? `${+v.toFixed(2)} t` : `${v.toFixed(2)} m`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function newCheckId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `chk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function appliesToVehicle(r: Restriction, v: Vehicle): boolean {
  return r.appliesTo === 'special_purpose_vehicles' ? v.specialPurpose === true : true;
}

function appliesInDirection(r: Restriction, e: Edge): boolean {
  if (r.direction === 'forward') return e.forward === true;
  if (r.direction === 'backward') return e.forward === false;
  return true; // 'both', missing, or anything unrecognised: apply (never drop a limit on a guess)
}

/**
 * Accept OSM-style compound keys (e.g. "maxheight:physical", "maxweight:backward") as rows of the base kind, so
 * every directional and variant value is applied and the lowest decides. A key we can't read stays as it is and
 * is reported as UNKNOWN. Also accepts the store's `axleGroup` spelling for `groupType`.
 */
function normalize(r: Restriction): Restriction {
  const raw = r as Restriction & { axleGroup?: string };
  let row: Restriction = r;
  if (row.groupType === undefined && typeof raw.axleGroup === 'string') row = { ...row, groupType: raw.axleGroup as Restriction['groupType'] };
  const k = String(row.kind);
  if (BASE_KINDS.has(k) || !k.includes(':')) return row;
  const [base, ...parts] = k.split(':');
  if (!BASE_KINDS.has(base)) return row;
  let direction = row.direction;
  const variant: string[] = [];
  for (const p of parts) {
    if (p === 'forward' || p === 'backward') {
      if (direction && direction !== 'both' && direction !== p) return row; // contradictory: unread (UNKNOWN)
      direction = p;
    } else variant.push(p);
  }
  return { ...row, kind: base as RestrictionKind, direction, variant: row.variant ?? (variant.join(':') || undefined) };
}

interface Ctx { edge: Edge; edgeIndex: number; vehicle: Vehicle; marginM: number }

/** Where a finding is: the way driven on, or a structure overhead (which way the limit came from). */
function at(wayId: number | undefined, ctx: Ctx, taggedOn: 'road' | 'structure'): string {
  if (taggedOn === 'structure') return ` (tagged on the structure overhead, OSM way ${wayId})`;
  const name = ctx.edge.name ? `${ctx.edge.name}, ` : '';
  return wayId === undefined ? '' : ` (${name}OSM way ${wayId})`;
}

type Compared = { result: 'exceeded' | 'at_limit' | 'within' | 'unknown'; mine: number | null; detail: string; note?: string };

/** Compare a known limit with the vehicle. Kept separate per SPEC routing 7: gross, single axle, axle group. */
function compare(kind: RestrictionKind, limit: number, r: Restriction, ctx: Ctx): Compared {
  const v = ctx.vehicle;
  const label = LABEL[kind];
  const cmp = (mine: number, what = `vehicle ${label}`, note?: string): Compared => {
    const L = milli(limit), V = milli(mine);
    const detail = `${what} ${fmt(kind, mine)}, posted limit ${fmt(kind, limit)}`;
    if (V > L) return { result: 'exceeded', mine, detail, note };
    if (V === L) return { result: 'at_limit', mine, detail, note };
    if (kind === 'maxheight' && L - V <= milli(ctx.marginM)) {
      return { result: 'at_limit', mine, detail: `${detail}, inside your ${ctx.marginM.toFixed(2)} m clearance margin`, note };
    }
    return { result: 'within', mine, detail, note };
  };
  const notEntered = (what: string): Compared =>
    ({ result: 'unknown', mine: null, detail: `${what} not entered, so the ${fmt(kind, limit)} ${label} limit can't be checked` });

  switch (kind) {
    case 'maxheight': { const m = entered(v.heightM); return m === null ? notEntered('vehicle height') : cmp(m); }
    case 'maxwidth': { const m = entered(v.widthM); return m === null ? notEntered('vehicle width') : cmp(m); }
    case 'maxlength': { const m = entered(v.lengthM); return m === null ? notEntered('vehicle length') : cmp(m); }
    case 'maxweight': { const m = entered(v.grossMassT); return m === null ? notEntered('vehicle gross mass') : cmp(m); }
    case 'maxaxleload': {
      // Single-axle limit (SPEC routing 7). Only group masses are entered, so how a multi-axle group's mass splits
      // over its axles is not known (R1: never inferred). A single axle is compared directly. A multi-axle group is
      // certainly within if its whole mass is at or under the limit, certainly over if its even share is over it
      // (some axle carries at least the even share), and UNKNOWN in between.
      const groups = axleGroups(v);
      if (!groups || groups.some(g => entered(g.massT) === null || !(g.axles >= 1))) return notEntered('axle group masses');
      const L = milli(limit);
      let over: Compared | null = null, unknownG: AxleGroup | null = null, atLimit: Compared | null = null, heaviest: AxleGroup | null = null;
      for (const g of groups) {
        const mass = g.massT as number, n = Math.round(g.axles);
        if (n === 1) {
          const c = cmp(mass, `single axle (${g.type})`);
          if (c.result === 'exceeded' && !over) over = c;
          else if (c.result === 'at_limit' && !atLimit) atLimit = c;
        } else if (milli(mass) <= L) {
          // every axle carries at most the group's whole mass: certainly within
        } else if (milli(mass / n) > L) {
          if (!over) over = { ...cmp(mass / n, `${g.type} group of ${n} axles, ${fmt(kind, mass)}: even share per axle`), result: 'exceeded' };
        } else if (!unknownG) unknownG = g;
        if (!heaviest || mass > (heaviest.massT as number)) heaviest = g;
      }
      if (over) return over;
      if (unknownG) {
        return { result: 'unknown', mine: null, detail: `how the ${unknownG.type} group's ${fmt(kind, unknownG.massT as number)} splits over its ${Math.round(unknownG.axles)} axles isn't known, so the ${fmt(kind, limit)} single axle limit can't be checked` };
      }
      if (atLimit) return atLimit;
      return { result: 'within', mine: heaviest!.massT, detail: `every axle at or under the posted ${fmt(kind, limit)} single axle limit (heaviest group ${heaviest!.type} ${fmt(kind, heaviest!.massT as number)})` };
    }
    case 'max_axle_group': {
      const groups = axleGroups(v);
      if (!groups) return notEntered('axle groups');
      const type = r.groupType;
      const typed = type && GROUP_TYPES.has(type) ? groups.filter(g => g.type === type) : groups;
      if (typed.length === 0) {
        return { result: 'within', mine: null, detail: `no ${type} axle group on this vehicle, so the ${fmt(kind, limit)} ${type} group limit does not apply` };
      }
      if (typed.some(g => entered(g.massT) === null)) return notEntered(`${type ?? 'axle'} group mass`);
      const heaviest = typed.reduce((a, b) => ((b.massT as number) > (a.massT as number) ? b : a));
      const note = type && GROUP_TYPES.has(type) ? undefined
        : '. The limit does not say which group type it is for, so every group is compared with it';
      return cmp(heaviest.massT as number, `vehicle ${heaviest.type} axle group mass`, note);
    }
    default:
      return { result: 'unknown', mine: null, detail: `${label} limit of a kind this check can't read` };
  }
}

function axleGroups(v: Vehicle): AxleGroup[] | null {
  const g = v.axleGroups;
  return Array.isArray(g) && g.length > 0 && g.every(x => x && typeof x === 'object') ? g : null;
}

/** Key for "the same thing" when looking for conflicting values. */
const thingKey = (r: Restriction) => (r.kind === 'max_axle_group' ? `${r.kind}:${r.groupType ?? '?'}` : r.kind);

/**
 * Evaluate all applicable rows of one way (the way driven on, or a structure overhead) for one edge.
 * Rows without full provenance: UNKNOWN each. Rows of the same thing: the stricter known value decides, a
 * conflict is flagged when the values differ, and an unreadable value alongside still adds an UNKNOWN.
 */
function evaluateWay(rows: Restriction[], wayId: number, ctx: Ctx, taggedOn: 'road' | 'structure'): Finding[] {
  const out: Finding[] = [];
  const base = { osmWayId: wayId, edgeIndex: ctx.edgeIndex, taggedOn };
  const where = at(wayId, ctx, taggedOn);
  const groups = new Map<string, Restriction[]>();

  for (const r of rows) {
    const label = LABEL[r.kind] ?? String(r.kind);
    if (!validProvenance(r.provenance)) {
      out.push({ ...base, restrictionId: r.id ?? null, kind: r.kind, result: 'unknown',
        message: `${WORDING.unknown}: ${label} limit has no complete source record, so it is not used${where}` });
      continue;
    }
    const provenance = r.provenance;
    if (r.kind === 'closure') {
      out.push({ ...base, restrictionId: r.id, kind: r.kind, provenance, result: 'exceeded', message: `${WORDING.blocked}: road closed${where}` });
      continue;
    }
    if (r.kind === 'hgv_access') {
      out.push({ ...base, restrictionId: r.id, kind: r.kind, provenance, ...hgvAccess(r, where) });
      continue;
    }
    if (!LIMIT_KINDS.has(r.kind)) {
      out.push({ ...base, restrictionId: r.id, kind: r.kind, provenance, result: 'unknown',
        message: `${WORDING.unknown}: restriction of a kind this check can't read ("${String(r.kind)}")${where}` });
      continue;
    }
    const key = thingKey(r);
    const list = groups.get(key);
    if (list) list.push(r); else groups.set(key, [r]);
  }

  for (const list of groups.values()) {
    const kind = list[0].kind;
    const label = LABEL[kind];
    const known = list.filter(r => finite(r.value) && r.value > 0);
    for (const r of list.filter(x => !known.includes(x))) {
      const raw = r.rawValue !== undefined ? ` (tag reads "${r.rawValue}")` : '';
      out.push({ ...base, restrictionId: r.id, kind, provenance: r.provenance, limit: null, result: 'unknown',
        message: `${WORDING.unknown}: no readable ${label} limit${raw}${where}` });
    }
    if (known.length === 0) continue;
    const strict = known.reduce((a, b) => ((b.value as number) < (a.value as number) ? b : a));
    const limit = strict.value as number;
    const values = [...new Set(known.map(r => milli(r.value as number)))].map(v => v / 1000);
    const conflict = values.length > 1 ? { values: known.map(r => r.value as number), sources: known.map(r => r.provenance) } : undefined;
    const c = compare(kind, limit, strict, ctx);
    const conflictNote = conflict
      ? `. Sources disagree (${known.map(r => `${fmt(kind, r.value as number)} from ${r.provenance.source}`).join('; ')}): the stricter ${fmt(kind, limit)} is used`
      : '';
    const head = c.result === 'exceeded' ? WORDING.blocked : c.result === 'at_limit' ? WORDING.atLimit
      : c.result === 'unknown' ? WORDING.unknown : 'Within known limit';
    const typeNote = kind === 'max_axle_group' && strict.groupType ? ` [${strict.groupType} group limit]` : '';
    out.push({ ...base, restrictionId: strict.id, kind, provenance: strict.provenance, limit, vehicleValue: c.mine,
      result: c.result, ...(conflict ? { conflict } : {}),
      message: `${head}: ${c.detail}${typeNote}${c.note ?? ''}${conflictNote}${where}` });
  }
  return out;
}

function hgvAccess(r: Restriction, where: string): Pick<Finding, 'result' | 'message'> {
  const raw = typeof r.rawValue === 'string' ? r.rawValue.trim().toLowerCase() : undefined;
  if (raw === 'no' || (raw === undefined && r.value === 0)) {
    return { result: 'exceeded', message: `${WORDING.blocked}: no trucks on this road (hgv=no)${where}` };
  }
  if (raw === 'yes' || raw === 'designated' || (raw === undefined && r.value === 1)) {
    return { result: 'within', message: `Trucks allowed on this road by the map data (hgv=${raw ?? 'yes'})${where}` };
  }
  return { result: 'unknown', message: `${WORDING.unknown}: truck access reads "${r.rawValue ?? r.value}" (e.g. local delivery only), not checked${where}` };
}

function segmentOf(edge: Edge, i: number, fs: Finding[], offNetwork: boolean | undefined): Segment {
  const blocked = fs.filter(f => f.result === 'exceeded');
  const unknown = fs.filter(f => f.result === 'unknown' || f.result === 'check_failed');
  const status = blocked.length ? 'BLOCKED' : unknown.length ? 'UNKNOWN' : 'PASS';
  const relevant = status === 'BLOCKED' ? blocked : status === 'UNKNOWN' ? unknown : [];
  const sources: Provenance[] = [];
  for (const f of relevant) {
    for (const p of f.conflict ? f.conflict.sources : f.provenance ? [f.provenance] : []) {
      if (!sources.some(q => q.source === p.source && q.licence === p.licence && q.retrievedAt === p.retrievedAt)) sources.push(p);
    }
  }
  return { edgeIndex: i, osmWayId: edge.osmWayId, status, reasons: relevant.map(f => f.message), sources,
    ...(offNetwork !== undefined ? { offNetwork } : {}) };
}

function result(status: RouteResult['status'], message: string, findings: Finding[], segments: Segment[]): RouteResult {
  return { status, message, findings, segments, actions: status === 'BLOCKED' ? ['details'] : ['details', 'start'],
    checkId: newCheckId(), checkedAt: new Date().toISOString() };
}

/** Every segment UNKNOWN (never PASS) with the reason; route UNVERIFIED unless something is BLOCKED. */
function unverified(reason: string, edges: unknown, findings: Finding[] = [], keep?: Segment[]): RouteResult {
  const msg = `${WORDING.unverified}: ${reason}`;
  const list = Array.isArray(edges) ? edges : [];
  const segments: Segment[] = keep && keep.every(s => s.status !== 'PASS') ? keep : list.map((e, i) => ({
    edgeIndex: i, osmWayId: finite((e as Edge)?.osmWayId) ? (e as Edge).osmWayId : NaN,
    status: 'UNKNOWN', reasons: [msg], sources: [],
  }));
  return result('UNVERIFIED', `${WORDING.unverified} (${reason})`, [...findings, { restrictionId: null, result: 'check_failed', message: msg }], segments);
}

function readStore(data: unknown): StoreData {
  if (Array.isArray(data)) return { restrictions: data as Restriction[] };
  if (data && typeof data === 'object' && Array.isArray((data as StoreData).restrictions)) {
    const d = data as StoreData;
    if (d.loadedNetworks !== undefined && !Array.isArray(d.loadedNetworks)) throw new Error('restriction store has a malformed network list');
    if (d.under !== undefined && (typeof d.under !== 'object' || d.under === null)) throw new Error('restriction store has a malformed under list');
    return d;
  }
  throw new Error('restriction data was not a list');
}

function runChecks(edges: Edge[], store: StoreData, vehicle: Vehicle, marginM: number): RouteResult {
  const byWay = new Map<number, Restriction[]>();
  const networkWays = new Map<number, Restriction[]>();
  for (const raw of store.restrictions) {
    if (!raw || typeof raw !== 'object') throw new Error('restriction store returned a malformed row');
    if (!finite(raw.osmWayId)) continue; // unmatched rows are never attached to a way (no snapping)
    const row = normalize(raw);
    const target = row.kind === 'network' ? networkWays : byWay;
    const list = target.get(row.osmWayId as number);
    if (list) list.push(row); else target.set(row.osmWayId as number, [row]);
  }
  const under = store.under ?? {};

  // Network (SPEC routing 6): only for restricted access vehicles. Data is guidance only.
  const restricted = vehicle.restrictedAccess === true;
  const cls = typeof vehicle.networkClass === 'string' && vehicle.networkClass.trim() ? vehicle.networkClass.trim() : null;
  const netLoaded = cls !== null && Array.isArray(store.loadedNetworks) && store.loadedNetworks.includes(cls);
  let networkNotLoaded = false;

  const findings: Finding[] = [];
  const segments: Segment[] = [];
  let lookupHit = false;

  edges.forEach((edge, i) => {
    if (!edge || !finite(edge.osmWayId)) throw new Error(`route edge ${i} has no OSM way ID`);
    const ctx: Ctx = { edge, edgeIndex: i, vehicle, marginM };
    const fs: Finding[] = [];
    const engine = (f: Omit<Finding, 'restrictionId' | 'edgeIndex'>) => fs.push({ restrictionId: null, edgeIndex: i, ...f });

    // One-way, checked independently of the router (SPEC routing 3).
    if (edge.oneway === true && edge.forward === false) {
      engine({ osmWayId: edge.osmWayId, result: 'exceeded', message: `${WORDING.blocked}: driven against a one-way road (OSM way ${edge.osmWayId})` });
    }

    // 1. The way driven on: every kind, in the matching direction; every variant applied, the lowest decides.
    //    A way's own maxheight limits traffic ON it, bridges included (trusses, portals over the deck).
    const own = byWay.get(edge.osmWayId) ?? [];
    if (own.length) lookupHit = true;
    const ownRows = own.filter(r => appliesToVehicle(r, vehicle) && appliesInDirection(r, edge));
    fs.push(...evaluateWay(ownRows, edge.osmWayId, ctx, 'road'));
    const roadHasHeight = ownRows.some(r => r.kind === 'maxheight' && validProvenance(r.provenance) && finite(r.value) && r.value > 0);

    if (edge.isBridge && !ownRows.some(r => r.kind === 'maxweight')) {
      engine({ osmWayId: edge.osmWayId, kind: 'maxweight', limit: null, result: 'unknown', taggedOn: 'road',
        message: `${WORDING.unknown}: bridge with no gross mass limit data${at(edge.osmWayId, ctx, 'road')}` });
    }

    // 2. Structures passed under: height only. From the edge and from the store's `under` list for this road.
    const entries: UnderEntry[] = Array.isArray(under[edge.osmWayId]) ? under[edge.osmWayId] : [];
    if (entries.length) lookupHit = true;
    const structures = new Set<number>();
    for (const sid of Array.isArray(edge.passesUnder) ? edge.passesUnder : []) {
      if (!finite(sid)) throw new Error(`route edge ${i} has a bad passesUnder way ID`);
      structures.add(sid);
    }
    let unsettled = edge.passesUnderUnknown === true;
    const refs: string[] = [];
    for (const u of entries) {
      if (!u || typeof u !== 'object') throw new Error(`restriction store has a malformed under entry for way ${edge.osmWayId}`);
      if (u.status === 'under') {
        if (finite(u.structureWayId)) structures.add(u.structureWayId);
        else refs.push(u.structureRef ?? 'unnamed structure');
      } else unsettled = true; // 'unknown' or anything unrecognised: never a guess about which is on top
    }

    for (const sid of structures) {
      const above = byWay.get(sid) ?? [];
      if (above.length) lookupHit = true;
      // The structure's own maxheight limits traffic ON it (e.g. a truss portal over its deck). It is also applied to
      // the road below as an extra limit (it can block, stricter wins; the finding says which way it came from), but
      // it says nothing about the opening underneath, so it never clears the clearance: only a known maxheight on
      // the road driven does (where OSM and TMR/BCC/QR clearances are tagged, EXPORT.md).
      const heights = above.filter(r => r.kind === 'maxheight' && appliesToVehicle(r, vehicle));
      fs.push(...evaluateWay(heights, sid, ctx, 'structure'));
      if (!roadHasHeight) {
        engine({ osmWayId: sid, kind: 'maxheight', limit: null, result: 'unknown', taggedOn: 'structure',
          message: `${WORDING.unknown}: structure overhead with no clearance data (OSM way ${sid})` });
      }
    }
    for (const ref of refs) {
      if (!roadHasHeight) {
        engine({ osmWayId: edge.osmWayId, kind: 'maxheight', limit: null, result: 'unknown', taggedOn: 'road',
          message: `${WORDING.unknown}: structure overhead (${ref}) with no clearance data${at(edge.osmWayId, ctx, 'road')}` });
      }
    }
    if (unsettled) {
      engine({ osmWayId: edge.osmWayId, kind: 'maxheight', limit: null, result: 'unknown', taggedOn: 'road',
        message: `${WORDING.unknown}: this road crosses a structure and the map data can't tell which is on top, so overhead clearance is not checked${at(edge.osmWayId, ctx, 'road')}` });
    }

    // 3. Network for restricted access vehicles, every segment including the first and last km.
    let offNetwork: boolean | undefined;
    if (restricted) {
      const nrows = networkWays.get(edge.osmWayId) ?? [];
      if (nrows.length) lookupHit = true;
      if (cls === null) {
        engine({ osmWayId: edge.osmWayId, kind: 'network', result: 'unknown',
          message: `${WORDING.unknown}: this vehicle needs a heavy vehicle network but no network class is set in the profile, so network access is not checked. ${WORDING.networkGuidance}` });
      } else if (!netLoaded) {
        networkNotLoaded = true;
        engine({ osmWayId: edge.osmWayId, kind: 'network', result: 'check_failed',
          message: `${WORDING.unverified}: ${cls} network data did not load, so network access is not checked. ${WORDING.networkGuidance}` });
      } else {
        const on = nrows.find(r => r.appliesTo === cls && validProvenance(r.provenance));
        if (on) {
          offNetwork = false;
          fs.push({ restrictionId: on.id, osmWayId: edge.osmWayId, edgeIndex: i, kind: 'network', provenance: on.provenance,
            result: 'within', message: `Listed on the ${cls} network in the loaded map data (OSM way ${edge.osmWayId}). ${WORDING.networkGuidance}` });
        } else {
          offNetwork = true;
          const any = nrows.find(r => validProvenance(r.provenance));
          engine({ osmWayId: edge.osmWayId, kind: 'network', result: 'exceeded', ...(any ? { provenance: any.provenance } : {}),
            message: `Off the approved ${cls} network: needs a permit or local approval (OSM way ${edge.osmWayId}). ${WORDING.networkGuidance}` });
        }
      }
    }

    findings.push(...fs);
    segments.push(segmentOf(edge, i, fs, offNetwork));
  });

  const blocked = segments.filter(s => s.status === 'BLOCKED').length;
  if (blocked) {
    const n = findings.filter(f => f.result === 'exceeded').length;
    return result('BLOCKED', `${WORDING.blocked} (${plural(n, 'item')} on ${plural(blocked, 'segment')})`, findings, segments);
  }
  if (networkNotLoaded) {
    return unverified(`${cls} network data did not load`, edges, findings, segments);
  }
  if (!lookupHit) {
    return unverified('no restriction data found anywhere on this route; the data may not have loaded', edges, findings);
  }
  const unknownSegs = segments.filter(s => s.status === 'UNKNOWN').length;
  if (unknownSegs) {
    const n = findings.filter(f => f.result === 'unknown').length;
    return result('UNKNOWN_ITEMS', `${WORDING.unknown} on ${plural(n, 'item')} (${plural(unknownSegs, 'segment')}): no limit data, not checked`, findings, segments);
  }
  const atLimit = findings.filter(f => f.result === 'at_limit').length;
  const guidance = restricted ? `. ${WORDING.networkGuidance}` : '';
  return result('NO_KNOWN_RESTRICTION',
    `${atLimit ? `${WORDING.clear} (${plural(atLimit, 'item')} at the posted limit)` : WORDING.clear}${guidance}`, findings, segments);
}

/**
 * Check one candidate route. Never throws: anything that goes wrong comes back as UNVERIFIED.
 * Loads the store on every call (a reroute is always a fresh check). Precedence: BLOCKED > UNVERIFIED >
 * UNKNOWN_ITEMS > NO_KNOWN_RESTRICTION.
 */
export async function checkRoute(edges: Edge[], vehicle: Vehicle, load: StoreLoader, opts: CheckOptions = {}): Promise<RouteResult> {
  try {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const marginM = opts.clearanceMarginM ?? 0;
    if (!finite(timeoutMs) || timeoutMs <= 0) return unverified('bad timeout setting', edges);
    if (!finite(marginM) || marginM < 0) return unverified('bad clearance margin setting', edges);
    if (!vehicle || typeof vehicle !== 'object') return unverified('no vehicle profile', edges);
    if (!Array.isArray(edges) || edges.length === 0) return unverified('route has no road segments to check', edges);

    let data: unknown;
    try {
      data = await withTimeout(Promise.resolve().then(load), timeoutMs);
    } catch (e) {
      return unverified(e instanceof StoreTimeout ? errText(e) : `restriction data would not load: ${errText(e)}`, edges);
    }
    return runChecks(edges, readStore(data), vehicle, marginM);
  } catch (e) {
    return unverified(`check failed: ${errText(e)}`, edges);
  }
}
