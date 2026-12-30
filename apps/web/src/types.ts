// App-level route types for the front end. Verdict, finding and provenance types come from the check engine
// (@truck-maps/check), so the UI shows exactly what the engine returns.
import type { Finding, Provenance, RouteResult, Status } from '@truck-maps/check';

export type { Finding, Provenance, RouteResult, Status };
/** One of the four verdicts the app may show. */
export type RouteStatus = Status;

/** One candidate route from the router, plus its independent check by the engine. */
export interface CandidateRoute {
  id: string;
  label: string; // e.g. "Via Gateway Mwy"
  distanceM: number;
  durationS: number;
  /** Route line as [lon, lat] pairs (GeoJSON LineString coordinates). */
  geometry: [number, number][];
  check: RouteResult;
  /** Optional map points for findings, keyed by index into check.findings. */
  findingLocations?: Record<number, [number, number]>;
}

/** What the routing API hands the UI for one request. */
export interface RouteResultSet {
  requestId: string;
  createdAt: string; // ISO time
  routes: CandidateRoute[];
  /** Set when routing or checking failed for the whole request: every route is then shown as Unverified. */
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
  /** Mass per axle group, front to back, in tonnes. null entries are not entered (unknown). */
  axleGroupMassesT: (number | null)[];
  trailer: 'none' | 'semi-trailer' | 'dog-trailer' | 'pig-trailer' | 'b-double-set';
  massScheme: 'GML' | 'CML' | 'HML';
}
