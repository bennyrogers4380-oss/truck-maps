// Map styles. Tiles only ever come from our own PMTiles file (config TILES_URL), never a public OSM tile server.
// Layer names follow the OpenMapTiles schema that Planetiler writes by default. No text labels yet: labels need a
// glyph (font) server and we will host our own fonts with the tiles later.
import type { StyleSpecification } from 'maplibre-gl';

export type Theme = 'night' | 'day';

const C = {
  night: { bg: '#10161d', water: '#0d2a3d', land: '#141c24', minor: '#3a4652', major: '#7a8794', motorway: '#c79a3a', building: '#1b242e' },
  day: { bg: '#eef0ea', water: '#a9cbe6', land: '#e2e7dc', minor: '#ffffff', major: '#f4d48a', motorway: '#e5a33b', building: '#d8d6cf' },
};

export function buildStyle(theme: Theme, tilesUrl: string): StyleSpecification {
  const c = C[theme];
  const style: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': c.bg } }],
  };
  if (!tilesUrl) return style;
  style.sources.seq = {
    type: 'vector',
    url: `pmtiles://${tilesUrl}`,
    attribution: '© OpenStreetMap contributors (ODbL)',
  };
  style.layers.push(
    { id: 'landuse', type: 'fill', source: 'seq', 'source-layer': 'landcover', paint: { 'fill-color': c.land } },
    { id: 'water', type: 'fill', source: 'seq', 'source-layer': 'water', paint: { 'fill-color': c.water } },
    { id: 'building', type: 'fill', source: 'seq', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building } },
    {
      id: 'road-minor', type: 'line', source: 'seq', 'source-layer': 'transportation',
      filter: ['!', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]],
      paint: { 'line-color': c.minor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 6] },
    },
    {
      id: 'road-major', type: 'line', source: 'seq', 'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['trunk', 'primary', 'secondary']]],
      paint: { 'line-color': c.major, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 16, 10] },
    },
    {
      id: 'road-motorway', type: 'line', source: 'seq', 'source-layer': 'transportation',
      filter: ['==', ['get', 'class'], 'motorway'],
      paint: { 'line-color': c.motorway, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 16, 12] },
    },
  );
  return style;
}
