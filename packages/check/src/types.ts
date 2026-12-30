// Types for the Truck Maps check engine. These are a superset of QA's contract (tests/safety/contract.ts):
// every contract type is assignable to the matching type here, and every result here is assignable to the
// contract's result types. Extra fields are optional so callers built to the contract keep working.

export type Status =
  | 'BLOCKED'               // a known limit is exceeded (SPEC safety 3). No override.
  | 'UNVERIFIED'            // a check failed or data would not load (SPEC safety 4)
  | 'UNKNOWN_ITEMS'         // checks ran, but some element has no limit data (SPEC safety 1)
  | 'NO_KNOWN_RESTRICTION'; // every element checked, all known and within limits (SPEC safety 2 wording)

export type Confidence = 'high' | 'medium' | 'low';

export interface Provenance {
  source: string;       // e.g. "OpenStreetMap"
  licence: string;      // e.g. "ODbL-1.0"
  retrievedAt: string;  // ISO date, e.g. "2026-12-30"
  confidence: Confidence;
}

export type RestrictionKind =
  | 'maxheight' | 'maxweight' | 'maxaxleload' | 'maxwidth' | 'maxlength' | 'closure' | 'network';

export interface Restriction {
  id: string;
  osmWayId?: number;
  /** OSM way version the value was read from (traceability, TEST_PLAN R6-05). */
  osmWayVersion?: number;
  kind: RestrictionKind;
  /** metres / tonnes. null = no limit data (UNKNOWN), never "no limit". */
  value: number | null;
  /** Original tag text, e.g. "13'6\"", "default". */
  rawValue?: string;
  /** TMR special-purpose-vehicle rows are never applied to (or shown for) ordinary trucks. */
  appliesTo?: 'all' | 'special_purpose_vehicles';
  /** Relative to the OSM way's drawing direction. */
  direction?: 'both' | 'forward' | 'backward';
  /** Tag variant, e.g. "physical" or "signed" for maxheight:physical / maxheight:signed. Every variant is
   *  applied; the lowest value decides. */
  variant?: string;
  provenance: Provenance;
  fixture?: true;
}

/**
 * One piece of a candidate route. Minimal fields match QA's contract; the rest are optional and come from
 * Valhalla trace_attributes (see routing/EDGES.md once it lands on main).
 */
export interface Edge {
  osmWayId: number;
  /** true = travelling in the OSM way's drawing direction. */
  forward: boolean;
  /** The vehicle drives OVER this way (mass applies, SPEC routing 4). */
  isBridge?: boolean;
  isTunnel?: boolean;
  /** OSM layer tag of this way, if known. Carried for display/debug; not used to infer anything. */
  layer?: number;
  /** Way IDs of structures this edge passes UNDER (height applies, SPEC routing 4). */
  passesUnder?: number[];
  name?: string;
  lengthM?: number;
}

export interface Vehicle {
  type: 'rigid' | 'semi' | 'b-double';
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  grossMassT: number | null;
  axleGroupMassesT: number[] | null;
  axleCount?: number | null;
  trailer?: string | null;
  massScheme?: string | null;
  specialPurpose?: boolean;
}

export type FindingResult = 'exceeded' | 'at_limit' | 'unknown' | 'within' | 'check_failed';

export interface Finding {
  restrictionId: string | null;  // null for engine-level findings (no row at all, check failures)
  osmWayId?: number;
  result: FindingResult;
  message: string;               // user-facing text
  provenance?: Provenance;
  kind?: RestrictionKind;
  /** Posted limit in metres / tonnes, when known. */
  limit?: number | null;
  /** The vehicle's value compared against the limit, when entered. */
  vehicleValue?: number | null;
  /** Index into the edges array this finding came from. */
  edgeIndex?: number;
}

export interface RouteResult {
  status: Status;
  message: string;               // user-facing summary line
  findings: Finding[];
  /** User actions offered for this route. A BLOCKED route never offers start/override. */
  actions: string[];
}

/** The store may fail or hang: the engine receives a loader so a failure becomes UNVERIFIED. */
export type StoreLoader = () => Promise<Restriction[]>;

export interface CheckOptions {
  /** Default 10000 ms. A store slower than this gives UNVERIFIED. */
  timeoutMs?: number;
  /** User-set height clearance margin in metres. Default 0: there are no hidden margins. */
  clearanceMarginM?: number;
}
