// QA and Safety contract for the shared check engine (packages/check).
// The safety tests only talk to the engine through this shape. Worker 152: export these (or map them in
// adapter.ts) and set READY = true there. QA owns this file: change it only by asking QA.

export type Status =
  | 'BLOCKED'               // a known limit is exceeded (SPEC 3)
  | 'UNVERIFIED'            // a check failed or data would not load (SPEC 4)
  | 'UNKNOWN_ITEMS'         // checks ran, but some element has no limit data (SPEC 1)
  | 'NO_KNOWN_RESTRICTION'; // every element checked, all known and within limits (SPEC 2 wording)

export interface Provenance {
  source: string;       // e.g. "OpenStreetMap", "TEST FIXTURE: ..."
  licence: string;      // e.g. "ODbL-1.0"
  retrievedAt: string;  // ISO date
  confidence: 'high' | 'medium' | 'low';
}

export interface Restriction {
  id: string;
  osmWayId?: number;
  kind: 'maxheight' | 'maxweight' | 'maxaxleload' | 'maxwidth' | 'maxlength' | 'closure' | 'network';
  value: number | null;          // metres / tonnes; null = no limit data (UNKNOWN), never "no limit"
  rawValue?: string;             // original tag text, e.g. "13'6\"", "default"
  appliesTo?: 'all' | 'special_purpose_vehicles';
  direction?: 'both' | 'forward' | 'backward';
  provenance: Provenance;
  fixture?: true;
}

export interface Edge {
  osmWayId: number;
  forward: boolean;
  isBridge?: boolean;       // vehicle drives OVER this way (mass applies)
  passesUnder?: number[];   // way IDs of structures this edge passes UNDER (height applies)
}

export interface Vehicle {
  type: 'rigid' | 'semi' | 'b-double';
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  grossMassT: number | null;
  axleGroupMassesT: number[] | null;
  specialPurpose?: boolean;
}

export interface Finding {
  restrictionId: string | null;  // null for engine-level failures
  osmWayId?: number;
  result: 'exceeded' | 'at_limit' | 'unknown' | 'within' | 'check_failed'; // at_limit: equal, or within the user's clearance margin
  message: string;               // user-facing text
  provenance?: Provenance;
}

export interface RouteResult {
  status: Status;
  message: string;               // user-facing summary line
  findings: Finding[];
  actions: string[];             // user actions offered for this route, e.g. ["start", "details"]
}

/** The store may fail: the engine receives a loader so tests can make it throw or time out. */
export type StoreLoader = () => Promise<Restriction[]>;

export interface Engine {
  checkRoute(edges: Edge[], vehicle: Vehicle, load: StoreLoader, opts?: { timeoutMs?: number; clearanceMarginM?: number /* user-set, default 0, no hidden margins */ }): Promise<RouteResult>;
  /** Parse a raw OSM limit tag; null when it can't be read (=> UNKNOWN, never unlimited). */
  parseLimit(kind: Restriction['kind'], raw: string): number | null;
}
