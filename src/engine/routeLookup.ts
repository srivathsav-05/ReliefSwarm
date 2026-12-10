import * as turf from '@turf/turf';
import type { LngLat, RouteOption, RouteSnapshot } from '../types/domain';

/** Builds a directional cache key for an origin-destination pair. */
export function makePairKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

/** Returns true if the route snapshot contains cached geometry for fromId->toId. */
export function hasCachedRoute(
  snapshot: RouteSnapshot | null,
  fromId: string,
  toId: string
): boolean {
  if (!snapshot) return false;
  const list = snapshot.pairs[makePairKey(fromId, toId)];
  return Array.isArray(list) && list.length > 0;
}

/** Retrieves a cached route option or computes a fallback only when snapshot is null. */
export function getRouteOption(
  snapshot: RouteSnapshot | null,
  fromId: string,
  toId: string,
  fromCoords: { lat: number; lng: number },
  toCoords: { lat: number; lng: number },
  variantIndex = 0
): { option: RouteOption; usedVariantIndex: number; fromCache: boolean } {
  const key = makePairKey(fromId, toId);
  const options = snapshot?.pairs[key];
  if (options && options.length > 0) {
    const safeIndex = variantIndex < options.length ? variantIndex : 0;
    return {
      option: options[safeIndex],
      usedVariantIndex: safeIndex,
      fromCache: true,
    };
  }

  if (snapshot !== null) {
    throw new Error(`Missing cached route for ${key} in loaded RouteSnapshot`);
  }

  // Unit-test fallback only when no RouteSnapshot is provided
  const distKm = turf.distance(
    turf.point([fromCoords.lng, fromCoords.lat]),
    turf.point([toCoords.lng, toCoords.lat]),
    { units: 'kilometers' }
  );
  const roadDistMeters = Math.max(150, Math.round(distKm * 1000 * 1.25));
  const durationSec = Math.max(60, Math.round((roadDistMeters / 1000 / 32) * 3600));
  return {
    option: {
      durationSec,
      distanceMeters: roadDistMeters,
      geometry: [
        [fromCoords.lng, fromCoords.lat],
        [toCoords.lng, toCoords.lat],
      ],
    },
    usedVariantIndex: 0,
    fromCache: false,
  };
}

/** Interpolates a lat/lng position along a polyline geometry for progress in [0, 1]. */
export function interpolateAlongGeometry(
  geometry: LngLat[],
  progress01: number
): { lat: number; lng: number } {
  if (geometry.length === 0) {
    return { lat: 16.5062, lng: 80.648 };
  }
  if (geometry.length === 1 || progress01 <= 0) {
    return { lat: geometry[0][1], lng: geometry[0][0] };
  }
  if (progress01 >= 1) {
    const last = geometry[geometry.length - 1];
    return { lat: last[1], lng: last[0] };
  }

  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < geometry.length - 1; i += 1) {
    const a = geometry[i];
    const b = geometry[i + 1];
    const dLat = b[1] - a[1];
    const dLng = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) * Math.PI) / 360);
    const len = Math.hypot(dLat, dLng);
    segLengths.push(len);
    totalLen += len;
  }

  if (totalLen <= 0) {
    return { lat: geometry[0][1], lng: geometry[0][0] };
  }

  const target = progress01 * totalLen;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i += 1) {
    const seg = segLengths[i];
    if (acc + seg >= target || i === segLengths.length - 1) {
      const localT = seg > 0 ? (target - acc) / seg : 0;
      const clampedT = Math.min(1, Math.max(0, localT));
      const a = geometry[i];
      const b = geometry[i + 1];
      return {
        lat: a[1] + (b[1] - a[1]) * clampedT,
        lng: a[0] + (b[0] - a[0]) * clampedT,
      };
    }
    acc += seg;
  }

  const last = geometry[geometry.length - 1];
  return { lat: last[1], lng: last[0] };
}
