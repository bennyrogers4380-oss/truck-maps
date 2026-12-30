// Runtime configuration. Values come from Vite env vars at build time (VITE_*), so no code change is needed
// when the tile file or routing API exists. Never point TILES_URL at a public OSM tile server (SPEC).

/** URL of our own SEQ PMTiles file (vector, OpenMapTiles schema from Planetiler). Empty = not built yet. */
export const TILES_URL: string = import.meta.env.VITE_TILES_URL ?? '';

/** Truck routing + check API. Empty = not connected yet. */
export const ROUTING_API_URL: string = import.meta.env.VITE_ROUTING_API_URL ?? '';

/** Start view: South East Queensland. */
export const START_CENTER: [number, number] = [153.02, -27.47];
export const START_ZOOM = 8;
