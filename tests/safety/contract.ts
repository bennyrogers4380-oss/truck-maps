// QA and Safety contract for the shared check engine (packages/check).
// The safety tests only talk to the engine through this shape. The engine exports it (or adapter.ts maps it).
// QA owns this file: change it only by asking QA. v2 2026-12-30: full brief (Routing logic 4-9), TEST_PLAN G1-G7.

export type Status =
  | 'BLOCKED'               // a known limit is exceeded (SPEC 3)
  | 'UNVERIFIED'            // a check failed or data would not load (SPEC 4)
  | 'UNKNOWN_ITEMS'         // checks ran, but some element has no limit data (SPEC 1)
  | 'NO_KNOWN_RESTRICTION'; // every element checked, all known and within limits (SPEC 2 wording)

/** Per-segment result (Routing logic 8). Internal word: the UI never shows "PASS" (R2). */
export type SegmentStatus = 'PASS' | 'BLOCKED' | 'UNKNOWN';

export interface Provenance {
  source: string;       // e.g. "OpenStreetMap", "TEST FIXTURE: ..."
  licence: string;      // e.g. "ODbL-1.0"
  retrievedAt: string;  // ISO date
  confidence: 'high' | 'medium' | 'low';
}

export type AxleGroupType = 'single' | 'tandem' | 'tri' | 'quad';

export interface Restriction {
  id: string;
  osmWayId?: number;
  // maxweight = gross, maxaxleload = single axle, max_axle_group = one axle group of groupType (G3, PLAN schema)
  kind: 'maxheight' | 'maxweight' | 'maxaxleload' | 'max_axle_group' | 'maxwidth' | 'maxlength'
      | 'closure' | 'hgv_access' | 'network';
  value: number | null;          // metres / tonnes (SI); null = no limit data (UNKNOWN), never "no limit"
  rawValue?: string;             // original tag text, e.g. "13'6\"", "default"
  groupType?: AxleGroupType;     // required for max_axle_group
  /** 'all', 'special_purpose_vehicles', or a network class such as 'b-double' (network rows: this way is ON it). */
  appliesTo?: string;
  direction?: 'both' | 'forward' | 'backward';
  variant?: 'physical' | 'signed' | 'conditional';
  provenance: Provenance;
  fixture?: true;
}

export interface Edge {
  osmWayId: number;
  forward: boolean;            // driven in the way's drawing direction
  lengthM?: number;            // for first/last km network checks (G6)
  oneway?: boolean | null;     // way is one-way in its drawing direction; null = not tagged (G4)
  isBridge?: boolean;          // vehicle drives OVER this way (mass applies)
  passesUnder?: number[];      // structures this edge passes UNDER (height applies), from the passes_under table
  passesUnderUnknown?: boolean; // a crossing exists but layer data can't settle over/under (G5) => height UNKNOWN
}

export interface AxleGroup { type: AxleGroupType; axles: number; massT: number | null }

export interface Vehicle {
  type: 'rigid' | 'semi' | 'b-double';
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  grossMassT: number | null;
  axleGroups: AxleGroup[] | null;      // as entered, front to back; never defaulted (R1-07)
  specialPurpose?: boolean;
  restrictedAccess?: boolean;          // needs an approved network (G6)
  networkClass?: string;               // e.g. 'b-double'
}

export interface Finding {
  restrictionId: string | null;  // null for engine-level failures
  osmWayId?: number;
  edgeIndex?: number;
  kind?: Restriction['kind'];
  result: 'exceeded' | 'at_limit' | 'unknown' | 'within' | 'check_failed';
  message: string;               // user-facing text
  provenance?: Provenance;
  /** G2: several values for the same thing; the stricter was used. Lists every value and every source. */
  conflict?: { values: number[]; sources: Provenance[] };
}

export interface Segment {
  edgeIndex: number;             // one entry per input edge, in order (G1)
  osmWayId: number;
  status: SegmentStatus;
  reasons: string[];             // required for BLOCKED / UNKNOWN
  sources: Provenance[];         // required for BLOCKED / UNKNOWN tied to a restriction
  offNetwork?: boolean;          // G6: restricted access vehicle, segment not on its approved network
}

export interface RouteResult {
  status: Status;                // derived from segments (+ UNVERIFIED on check failure)
  message: string;               // user-facing summary line
  findings: Finding[];
  segments: Segment[];
  actions: string[];             // user actions offered for this route, e.g. ["start", "details"]
  checkId: string;               // unique per checkRoute call (G7: a reroute is a fresh check)
  checkedAt: string;             // ISO timestamp
}

/** What the store returned. `loadedNetworks`: network classes whose data loaded (missing class => UNKNOWN, G6). */
export interface StoreData { restrictions: Restriction[]; loadedNetworks?: string[] }

/** The store may fail: the engine receives a loader so tests can make it throw or time out. */
export type StoreLoader = () => Promise<Restriction[] | StoreData>;

export interface Engine {
  checkRoute(edges: Edge[], vehicle: Vehicle, load: StoreLoader,
             opts?: { timeoutMs?: number; clearanceMarginM?: number /* user-set, default 0, no hidden margins */ }):
    Promise<RouteResult>;
  /** Parse a raw OSM limit tag; null when it can't be read (=> UNKNOWN, never unlimited). */
  parseLimit(kind: Restriction['kind'], raw: string): number | null;
}
