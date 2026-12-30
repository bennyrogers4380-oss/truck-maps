// TEST FIXTURE ONLY: synthetic demo routes for the front-end shell. Not real roads, structures or limits.
// Used only in development builds (apps/web, URL ?demo=1). Never bundled into a production build (SPEC rule 6):
// the apps/web build fails if this file is imported, and scripts/check-build.mjs scans the output for this label.
import type { Provenance, RouteResultSet } from '../../packages/check/src/types';

const FIX: Provenance = {
  source: 'TEST FIXTURE: synthetic, not a real structure',
  licence: 'test-only',
  retrievedAt: '2026-12-30',
  confidence: 'low',
};

// Synthetic lines drawn across the SEQ map area. They do not follow any real road.
const line = (pts: [number, number][]) => pts;

export const DEMO_ROUTE_SET: RouteResultSet = {
  requestId: 'fixture-demo-1',
  createdAt: '2026-12-30T00:00:00Z',
  fixture: true,
  routes: [
    {
      id: 'fx-a',
      label: 'Demo route A (TEST FIXTURE)',
      distanceM: 41200,
      durationS: 2900,
      geometry: line([[152.85, -27.62], [152.93, -27.55], [153.0, -27.5], [153.08, -27.44], [153.15, -27.38]]),
      check: {
        status: 'NO_KNOWN_RESTRICTION',
        message: 'Every item on this route has known limits within your vehicle values.',
        findings: [],
        actions: ['start', 'details'],
      },
    },
    {
      id: 'fx-b',
      label: 'Demo route B (TEST FIXTURE)',
      distanceM: 38900,
      durationS: 3100,
      geometry: line([[152.85, -27.62], [152.9, -27.5], [152.98, -27.42], [153.15, -27.38]]),
      check: {
        status: 'UNKNOWN_ITEMS',
        message: '2 items have no limit data. Check signs at each one.',
        findings: [
          { restrictionId: 'fixture-b1', osmWayId: 900000001, kind: 'maxweight', result: 'unknown', limit: null,
            vehicleValue: 22.5, message: 'Synthetic bridge 1: no mass limit data', provenance: FIX },
          { restrictionId: 'fixture-b2', osmWayId: 900000002, kind: 'maxheight', result: 'unknown', limit: null,
            vehicleValue: 4.3, message: 'Synthetic overpass 2: no height limit data', provenance: FIX },
        ],
        actions: ['start', 'details'],
      },
    },
    {
      id: 'fx-c',
      label: 'Demo route C (TEST FIXTURE)',
      distanceM: 35500,
      durationS: 2600,
      geometry: line([[152.85, -27.62], [152.97, -27.6], [153.06, -27.52], [153.15, -27.38]]),
      check: {
        status: 'BLOCKED',
        message: 'Synthetic underpass 3 is lower than your vehicle.',
        findings: [
          { restrictionId: 'fixture-c1', osmWayId: 900000003, kind: 'maxheight', result: 'exceeded', limit: 4.1,
            vehicleValue: 4.3, message: 'Synthetic underpass 3: height limit 4.1 m', provenance: FIX },
        ],
        actions: ['details'],
      },
    },
    {
      id: 'fx-d',
      label: 'Demo route D (TEST FIXTURE)',
      distanceM: 44800,
      durationS: 3300,
      geometry: line([[152.85, -27.62], [152.88, -27.45], [153.02, -27.36], [153.15, -27.38]]),
      check: {
        status: 'UNVERIFIED',
        message: 'The restriction data did not load, so this route was not checked.',
        findings: [
          { restrictionId: null, result: 'check_failed', message: 'Restriction store unavailable (fixture)' },
        ],
        actions: ['details'],
      },
    },
  ],
};
