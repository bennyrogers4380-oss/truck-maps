// Types for the Truck Maps check engine, contract v2 (tests/safety/contract.ts, QA-owned).
// These are a superset of QA's contract: every contract input type is assignable to the matching type here, and
// every result here is assignable to the contract's result types. Extra fields are optional.

export type Status =
  | 'BLOCKED'               // a known limit is exceeded (SPEC safety 3). No override.
  | 'UNVERIFIED'            // a check failed or data would not load (SPEC safety 4)
  | 'UNKNOWN_ITEMS'         // checks ran, but some element has no limit data (SPEC safety 1)
  | 'NO_KNOWN_RESTRICTION'; // every element checked, all known and within limits (SPEC safety 2 wording)

/** Per-segment result (SPEC routing 8). Internal word only: the UI never shows "PASS". */
export type SegmentStatus = 'PASS' | 'BLOCKED' | 'UNKNOWN';

export type Confidence = 'high' | 'medium' | 'low';

export interface Provenance {
  source: string;       // e.g. "OpenStreetMap"
  licence: string;      // e.g. "ODbL-1.0"
  retrievedAt: string;  // ISO date, e.g. "2026-12-30"
  confidence: Confidence;
}

export type AxleGroupType = 'single' | 'tandem' | 'tri' | 'quad';

/**
 * maxweight = gross mass, maxaxleload = single axle, max_axle_group = one axle group of `groupType`
 * (SPEC routing 7: kept separate). hgv_access = OSM hgv=* on the way. network = this way is ON the network
 * named in `appliesTo` (e.g. 'b-double').
 */
export type RestrictionKind =
  | 'maxheight' | 'maxweight' | 'maxaxleload' | 'max_axle_group' | 'maxwidth' | 'maxlength'
  | 'closure' | 'hgv_access' | 'network';

export interface Restriction {
  id: string;
  /** The way the limit is ON (driving on it). */
  osmWayId?: number;
  /** OSM way version the value was read from (traceability, TEST_PLAN R6-05). */
  osmWayVersion?: number;
  kind: RestrictionKind;
  /** metres / tonnes. null = no limit data (UNKNOWN), never "no limit". */
  value: number | null;
  /** Original tag text, e.g. "13'6\"", "default". */
  rawValue?: string;
  /** Required for max_axle_group. */
  groupType?: AxleGroupType;
  /** 'all', 'special_purpose_vehicles' (TMR SPV rows: never applied to or shown for ordinary trucks), or a
   *  network class such as 'b-double' for network rows. */
  appliesTo?: string;
  /** Relative to the OSM way's drawing direction. */
  direction?: 'both' | 'forward' | 'backward';
  /** Tag variant, e.g. "physical", "signed", "conditional". Every variant is applied; the lowest decides. */
  variant?: string;
  provenance: Provenance;
  fixture?: true;
  /** Store extras (pipeline/EXPORT.md): carried through for display and debugging, never used to infer. */
  rawTag?: string;
  rawUnit?: string;
  matchMethod?: string;
}

/** One piece of a candidate route (Valhalla trace_attributes, routing/EDGES.md). */
export interface Edge {
  osmWayId: number;
  /** true = travelling in the OSM way's drawing direction. */
  forward: boolean;
  lengthM?: number;
  /** Way is one-way in its drawing direction; null/undefined = not tagged (SPEC routing 3: checked independently). */
  oneway?: boolean | null;
  /** The vehicle drives OVER this way (mass applies, SPEC routing 4). */
  isBridge?: boolean;
  isTunnel?: boolean;
  /** OSM layer tag of this way, if known. Carried for display/debug; not used to infer anything. */
  layer?: number;
  /** Way IDs of structures this edge passes UNDER (height applies). Merged with the store's `under` lists. */
  passesUnder?: number[];
  /** A crossing exists but layer data can't settle over/under => height UNKNOWN. */
  passesUnderUnknown?: boolean;
  name?: string;
}

export interface AxleGroup { type: AxleGroupType; axles: number; massT: number | null }

export interface Vehicle {
  type: 'rigid' | 'semi' | 'b-double';
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  grossMassT: number | null;
  /** As entered, front to back. Never defaulted (R1-07). null = not entered. */
  axleGroups: AxleGroup[] | null;
  axleCount?: number | null;
  trailer?: string | null;
  massScheme?: string | null;
  specialPurpose?: boolean;
  /** Needs an approved heavy vehicle network (SPEC routing 6). */
  restrictedAccess?: boolean;
  /** e.g. 'b-double'. */
  networkClass?: string;
}

export type FindingResult = 'exceeded' | 'at_limit' | 'unknown' | 'within' | 'check_failed';

export interface Finding {
  restrictionId: string | null;  // null for engine-level findings (no row at all, one-way, check failures)
  osmWayId?: number;
  edgeIndex?: number;
  kind?: RestrictionKind;
  result: FindingResult;
  message: string;               // user-facing text
  provenance?: Provenance;
  /** Several values for the same thing; the stricter was used. Every value and every source. */
  conflict?: { values: number[]; sources: Provenance[] };
  /** Posted limit in metres / tonnes, when known. */
  limit?: number | null;
  /** The vehicle's value compared against the limit, when entered. */
  vehicleValue?: number | null;
  /** 'road' = limit tagged on the way driven; 'structure' = tagged on a structure overhead (osmWayId). */
  taggedOn?: 'road' | 'structure';
}

export interface Segment {
  edgeIndex: number;             // one entry per input edge, in order
  osmWayId: number;
  status: SegmentStatus;
  reasons: string[];             // set for BLOCKED / UNKNOWN
  sources: Provenance[];         // set for BLOCKED / UNKNOWN tied to a restriction
  offNetwork?: boolean;          // restricted access vehicle, segment not on its network in the loaded data
}

export interface RouteResult {
  status: Status;
  message: string;               // user-facing summary line
  findings: Finding[];
  segments: Segment[];
  /** User actions offered for this route. A BLOCKED route never offers start/override. */
  actions: string[];
  /** Unique per checkRoute call: a reroute is always a fresh check (SPEC routing 9). */
  checkId: string;
  checkedAt: string;
}

/** A road passing under a structure (store `under` list). */
export interface UnderEntry {
  /** OSM way ID of the structure above, when it is an OSM way. */
  structureWayId?: number;
  /** Non-OSM structure id (TMR, QR), when known. */
  structureRef?: string;
  /** For 'unknown' entries: the way this road crosses (over or under it is not known). */
  otherWayId?: number;
  /** e.g. 'osm_layer_crossing', 'implicit_layer0'. */
  method?: string;
  /** 'unknown' = a crossing exists but over/under could not be settled => height UNKNOWN. */
  status: 'under' | 'unknown';
  provenance?: Provenance;
}

export interface StoreData {
  restrictions: Restriction[];
  /** Network classes whose data loaded. A restricted access vehicle whose class is missing => UNVERIFIED. */
  loadedNetworks?: string[];
  /** Road way ID -> structures above it. */
  under?: Record<number, UnderEntry[]>;
}

/** The store may fail or hang: the engine receives a loader so a failure becomes UNVERIFIED. Called on every check. */
export type StoreLoader = () => Promise<Restriction[] | StoreData>;

export interface CheckOptions {
  /** Default 10000 ms. A store slower than this gives UNVERIFIED. */
  timeoutMs?: number;
  /** User-set height clearance margin in metres. Default 0: there are no hidden margins. */
  clearanceMarginM?: number;
}
