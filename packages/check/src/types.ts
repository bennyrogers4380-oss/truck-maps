/**
 * DRAFT shared types for Truck Maps route results (front-end shell, M1).
 *
 * Owner of the check engine: the packages/check developer (Worker 152). This file is a draft so the front end
 * and the engine agree on one shape; change it freely, but keep the safety meaning of every field.
 * The status names and Finding/Provenance shapes follow QA's contract in tests/safety/contract.ts.
 *
 * Safety rules this shape encodes (SPEC.md):
 * - Missing data is UNKNOWN, never clear: a null limit is "no limit data", not "no limit".
 * - There is no "clear" verdict without every element checked: NO_KNOWN_RESTRICTION only.
 * - A BLOCKED route never offers "start" (the UI also refuses, as a second guard).
 * - If the check could not run or data did not load, the route is UNVERIFIED.
 * - Every finding that cites a restriction carries its provenance.
 */

/** Per-route verdict. These four are the only verdicts the app may show. */
export type RouteStatus =
  | 'BLOCKED' // a known limit is exceeded. No override.
  | 'UNVERIFIED' // a check failed, timed out, or data would not load
  | 'UNKNOWN_ITEMS' // checks ran, but at least one element has no limit data
  | 'NO_KNOWN_RESTRICTION'; // every element checked, all known and within the vehicle's values

/** Where a restriction came from (SPEC rule 5). */
export interface Provenance {
  source: string; // e.g. "OpenStreetMap"; test data starts with "TEST FIXTURE"
  licence: string; // e.g. "ODbL-1.0"
  retrievedAt: string; // ISO date the data was retrieved
  confidence: 'high' | 'medium' | 'low';
}

/** One thing the check found on a route. */
export interface Finding {
  restrictionId: string | null; // null for engine-level failures (e.g. store did not load)
  osmWayId?: number;
  kind?: 'maxheight' | 'maxweight' | 'maxaxleload' | 'maxwidth' | 'maxlength' | 'closure' | 'network';
  result: 'exceeded' | 'unknown' | 'within' | 'check_failed';
  message: string; // user-facing text, e.g. "Bridge: no mass limit data"
  /** Known limit value in metres or tonnes; null when there is no limit data (never "unlimited"). */
  limit?: number | null;
  /** The vehicle value it was compared with, when there was one. */
  vehicleValue?: number | null;
  /** Rough place for the list/map, e.g. [lon, lat]. */
  location?: [number, number];
  provenance?: Provenance;
}

/** The check engine's verdict for one route (same shape as QA's RouteResult). */
export interface RouteCheck {
  status: RouteStatus;
  message: string; // user-facing summary line
  findings: Finding[];
  /** Actions the UI may offer, e.g. ["start", "details"]. Never contains "start" when status is BLOCKED. */
  actions: string[];
  checkedAt?: string; // ISO time of the check; the UI must not show an old verdict as current
}

/** One candidate route from the router, plus its independent check. */
export interface CandidateRoute {
  id: string;
  label: string; // e.g. "Via Gateway Mwy"
  distanceM: number;
  durationS: number;
  /** Route line as [lon, lat] pairs (GeoJSON LineString coordinates). */
  geometry: [number, number][];
  check: RouteCheck;
}

/** What the routing API (or the in-browser check) hands the UI for one request. */
export interface RouteResultSet {
  requestId: string;
  createdAt: string; // ISO time
  routes: CandidateRoute[];
  /**
   * Set when routing or checking failed for the whole request. The UI then shows every route as
   * "Unverified: checks could not run", whatever the per-route status says.
   */
  error?: string;
  /** True only for labelled test fixtures. Production builds must never contain such data. */
  fixture?: true;
}

/** Vehicle profile, SPEC Routing logic item 1. Every number is null when not entered (never a silent default). */
export interface VehicleProfile {
  type: 'rigid' | 'semi' | 'b-double';
  heightM: number | null;
  widthM: number | null;
  lengthM: number | null;
  grossMassT: number | null;
  axleCount: number | null;
  /** Mass per axle group, front to back, in tonnes. null entries are unknown. */
  axleGroupMassesT: (number | null)[];
  trailer: 'none' | 'semi-trailer' | 'dog-trailer' | 'pig-trailer' | 'b-double-set';
  massScheme: 'GML' | 'CML' | 'HML';
}
