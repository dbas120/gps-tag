import type { LatLng } from './types';

const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b in degrees clockwise from north. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function destination(from: LatLng, distance: number, bearing: number): LatLng {
  const δ = distance / R;
  const θ = toRad(bearing);
  const φ1 = toRad(from.lat);
  const λ1 = toRad(from.lng);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lng: ((toDeg(λ2) + 540) % 360) - 180 };
}

/** Closed GeoJSON ring ([lng, lat] pairs) approximating a geodesic circle. */
export function circleRing(center: LatLng, radiusM: number, steps = 96): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const p = destination(center, radiusM, (i * 360) / steps);
    ring.push([p.lng, p.lat]);
  }
  ring.push(ring[0]);
  return ring;
}

/** Polygon covering the visible world with the circle cut out — used to shade out-of-bounds. */
export function outsideMask(center: LatLng, radiusM: number): GeoJSONPolygon {
  // A large box rather than the whole world: world-spanning polygons can be dropped when tiled.
  // GeoJSON winding: outer ring counter-clockwise, hole clockwise (circleRing already is).
  const [[w, s], [e, n]] = circleBounds(center, Math.max(radiusM * 20, 20_000));
  const outer: [number, number][] = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
  return { type: 'Polygon', coordinates: [outer, circleRing(center, radiusM)] };
}

export function circlePolygon(center: LatLng, radiusM: number): GeoJSONPolygon {
  return { type: 'Polygon', coordinates: [circleRing(center, radiusM)] };
}

export interface GeoJSONPolygon {
  type: 'Polygon';
  coordinates: [number, number][][];
}

/** [[west, south], [east, north]] bounding box of a circle. */
export function circleBounds(center: LatLng, radiusM: number): [[number, number], [number, number]] {
  const n = destination(center, radiusM, 0);
  const e = destination(center, radiusM, 90);
  const s = destination(center, radiusM, 180);
  const w = destination(center, radiusM, 270);
  return [
    [w.lng, s.lat],
    [e.lng, n.lat],
  ];
}

export function formatDistance(m: number, units: 'metric' | 'imperial' = 'metric'): string {
  if (units === 'imperial') {
    const ft = m * 3.28084;
    return ft < 1000 ? `${Math.round(ft / 10) * 10} ft` : `${(m / 1609.344).toFixed(ft < 5280 * 10 ? 1 : 0)} mi`;
  }
  if (m < 1000) return `${Math.max(0, Math.round(m))} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

export function compassPoint(bearing: number): string {
  const pts = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return pts[Math.round(bearing / 45) % 8];
}
