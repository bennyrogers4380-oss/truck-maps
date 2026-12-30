import type * as GeoJSON from 'geojson';
import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import type { CandidateRoute, RouteResultSet, RouteStatus } from '../types';
import { START_CENTER, START_ZOOM, TILES_URL } from '../config';
import { buildStyle, type Theme } from './style';
import { effectiveStatus } from '../routes/RouteList';

let protocolAdded = false;
function ensurePmtiles() {
  if (protocolAdded) return;
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  protocolAdded = true;
}

const STATUS_COLOR: Record<RouteStatus, string> = {
  BLOCKED: '#e5484d',
  UNVERIFIED: '#9aa4ae',
  UNKNOWN_ITEMS: '#f5b301',
  NO_KNOWN_RESTRICTION: '#4ea1ff',
};

interface Props {
  theme: Theme;
  set: RouteResultSet | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function routesGeoJSON(set: RouteResultSet | null): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (set?.routes ?? []).map((r: CandidateRoute) => ({
      type: 'Feature',
      properties: { id: r.id, status: effectiveStatus(set!, r), color: STATUS_COLOR[effectiveStatus(set!, r)] },
      geometry: { type: 'LineString', coordinates: r.geometry },
    })),
  };
}

function findingsGeoJSON(set: RouteResultSet | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const r of set?.routes ?? [])
    (r.check?.findings ?? []).forEach((f, i) => {
      const at = r.findingLocations?.[i];
      if (at && f.result !== 'within')
        features.push({ type: 'Feature', properties: { route: r.id, result: f.result }, geometry: { type: 'Point', coordinates: at } });
    });
  return { type: 'FeatureCollection', features };
}

function addOverlay(map: maplibregl.Map, set: RouteResultSet | null, selectedId: string | null) {
  if (!map.getSource('routes')) {
    map.addSource('routes', { type: 'geojson', data: routesGeoJSON(set) });
    map.addSource('findings', { type: 'geojson', data: findingsGeoJSON(set) });
    map.addLayer({ id: 'routes-casing', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000', 'line-opacity': 0.5, 'line-width': ['case', ['==', ['get', 'id'], selectedId ?? ''], 12, 7] } });
    map.addLayer({ id: 'routes-line', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['==', ['get', 'id'], selectedId ?? ''], 8, 4],
        'line-opacity': ['case', ['==', ['get', 'id'], selectedId ?? ''], 1, 0.55],
      } });
    map.addLayer({ id: 'findings', type: 'circle', source: 'findings',
      paint: { 'circle-radius': 8, 'circle-color': ['match', ['get', 'result'], 'exceeded', '#e5484d', 'unknown', '#f5b301', 'at_limit', '#f5b301', '#9aa4ae'],
        'circle-stroke-color': '#000', 'circle-stroke-width': 2 } });
  }
}

export function MapView({ theme, set, selectedId, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef({ set, selectedId, onSelect });
  latest.current = { set, selectedId, onSelect };

  useEffect(() => {
    if (!el.current) return;
    ensurePmtiles();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el.current,
        style: buildStyle(theme, TILES_URL),
        center: START_CENTER,
        zoom: START_ZOOM,
        attributionControl: TILES_URL ? { compact: true } : false,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      setFailed(true); // e.g. WebGL not available
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('load', () => addOverlay(map, latest.current.set, latest.current.selectedId));
    map.on('styledata', () => { if (map.isStyleLoaded()) addOverlay(map, latest.current.set, latest.current.selectedId); });
    map.on('click', 'routes-line', (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (typeof id === 'string') latest.current.onSelect(id);
    });
    map.on('mouseenter', 'routes-line', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'routes-line', () => (map.getCanvas().style.cursor = ''));
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
    // theme is applied in its own effect; the map is created once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    mapRef.current?.setStyle(buildStyle(theme, TILES_URL));
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const src = map.getSource('routes') as GeoJSONSource | undefined;
      if (!src) return addOverlay(map, set, selectedId);
      src.setData(routesGeoJSON(set));
      (map.getSource('findings') as GeoJSONSource | undefined)?.setData(findingsGeoJSON(set));
      const sel = selectedId ?? '';
      map.setPaintProperty('routes-line', 'line-width', ['case', ['==', ['get', 'id'], sel], 8, 4]);
      map.setPaintProperty('routes-line', 'line-opacity', ['case', ['==', ['get', 'id'], sel], 1, 0.55]);
      map.setPaintProperty('routes-casing', 'line-width', ['case', ['==', ['get', 'id'], sel], 12, 7]);
    };
    if (map.isStyleLoaded()) apply(); else map.once('idle', apply);
  }, [set, selectedId]);

  // Fit the view to the routes when a new result set arrives.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !set?.routes.length) return;
    const b = new maplibregl.LngLatBounds();
    set.routes.forEach((r) => r.geometry.forEach((p) => b.extend(p)));
    map.fitBounds(b as LngLatBoundsLike, { padding: 60, duration: 0, maxZoom: 14 });
  }, [set]);

  // Keep the map sized to its container when the layout changes (rotate, panel open/close).
  useEffect(() => {
    if (!el.current) return;
    const ro = new ResizeObserver(() => mapRef.current?.resize());
    ro.observe(el.current);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="map-wrap">
      <div ref={el} className="map" role="region" aria-label="Map" />
      {!TILES_URL && (
        <div className="map-note" role="note">
          <strong>Map tiles not built yet</strong>
          <span>The South East Queensland map file is still being made. Routes still draw here as lines.</span>
        </div>
      )}
      {failed && (
        <div className="map-note" role="alert">
          <strong>Map could not start</strong>
          <span>This browser could not start the map (WebGL). Route lists still work.</span>
        </div>
      )}
    </div>
  );
}
