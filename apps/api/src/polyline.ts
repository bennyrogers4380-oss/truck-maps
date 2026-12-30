// Decode Valhalla's encoded polyline (precision 6, lat/lon order) into [lat, lon] points.
export function decodePolyline6(s: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 0, result = 0, b: number;
    do {
      if (i >= s.length) throw new Error('bad polyline');
      b = s.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e6, lon / 1e6]);
  }
  return out;
}

/** Point halfway along the polyline points[a..b] (by length), as [lat, lon]. */
export function midpoint(points: [number, number][], a: number, b: number): [number, number] {
  const seg = points.slice(Math.max(0, a), Math.min(points.length - 1, b) + 1);
  if (seg.length === 0) throw new Error('edge has no shape points');
  if (seg.length === 1) return seg[0];
  const d = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], (p[1] - q[1]) * Math.cos((p[0] * Math.PI) / 180));
  const lens = seg.slice(1).map((p, k) => d(seg[k], p));
  let half = lens.reduce((x, y) => x + y, 0) / 2;
  for (let k = 0; k < lens.length; k++) {
    if (half <= lens[k] || k === lens.length - 1) {
      const t = lens[k] === 0 ? 0 : Math.min(1, half / lens[k]);
      return [seg[k][0] + (seg[k + 1][0] - seg[k][0]) * t, seg[k][1] + (seg[k + 1][1] - seg[k][1]) * t];
    }
    half -= lens[k];
  }
  return seg[seg.length - 1];
}
