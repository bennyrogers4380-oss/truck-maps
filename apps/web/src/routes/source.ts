// Where route results come from. Production: the routing + check API (not connected yet in M1).
// Development only: ?demo=1 loads labelled test fixtures. The import sits behind import.meta.env.DEV, which Vite
// replaces with false in production builds, so the fixture module is never bundled (and the build plugin and
// scripts/check-build.mjs fail the build if it ever is).
import type { RouteResultSet } from '@check/types';
import { ROUTING_API_URL } from '../config';

export const routingConnected = () => ROUTING_API_URL !== '';

export function demoRequested(): boolean {
  return import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
}

export async function loadDemoRoutes(): Promise<RouteResultSet | null> {
  if (import.meta.env.DEV) {
    const m = await import('@fixtures/web/demo-routes');
    return m.DEMO_ROUTE_SET;
  }
  return null;
}
