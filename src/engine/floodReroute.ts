import * as turf from '@turf/turf';
import { FLOOD_POLYGON_MAX_RADIUS_KM } from '../config/weights';
import type {
  ActiveFlood,
  LngLat,
  RouteOption,
  RouteSnapshot,
  Truck,
  TruckLeg,
} from '../types/domain';
import { evaluateRouteHazards } from './weather';

/** Clamps a user-drawn flood polygon ring to FLOOD_POLYGON_MAX_RADIUS_KM around its centroid. */
export function clampFloodPolygon(rawRing: LngLat[]): { polygon: LngLat[]; clamped: boolean } {
  const closed =
    rawRing.length >= 3 &&
    (rawRing[0][0] !== rawRing[rawRing.length - 1][0] ||
      rawRing[0][1] !== rawRing[rawRing.length - 1][1])
      ? [...rawRing, rawRing[0]]
      : rawRing;

  if (closed.length < 4) {
    return { polygon: closed, clamped: false };
  }

  const poly = turf.polygon([closed]);
  const center = turf.centroid(poly);
  let clamped = false;

  const adjusted: LngLat[] = closed.map((pt) => {
    const dKm = turf.distance(center, turf.point(pt), { units: 'kilometers' });
    if (dKm <= FLOOD_POLYGON_MAX_RADIUS_KM) return pt;
    clamped = true;
    const bearing = turf.bearing(center, turf.point(pt));
    const moved = turf.destination(center, FLOOD_POLYGON_MAX_RADIUS_KM, bearing, {
      units: 'kilometers',
    });
    return moved.geometry.coordinates as LngLat;
  });

  // Ensure exact closed ring
  adjusted[adjusted.length - 1] = adjusted[0];
  return { polygon: adjusted, clamped };
}

export interface OfflineRerouteOutcome {
  status: 'rerouted' | 'blocked';
  option: RouteOption | null;
  variantIndex: number;
  geometry: LngLat[];
  totalDurationSec: number;
  sharesCurrentRoad: boolean;
  backtrackPenaltySec: number;
}

/** Resolves an offline flood detour from cached floodVariants or alternative routes. */
export function resolveOfflineFloodReroute(params: {
  truck: Truck;
  leg: TruckLeg;
  activeFloods: ActiveFlood[];
  snapshot: RouteSnapshot;
}): OfflineRerouteOutcome {
  const { truck, leg, activeFloods, snapshot } = params;
  const candidatePool: Array<{ option: RouteOption; variantIndex: number }> = [];

  // 1. Check stored floodVariants first for any active saved flood shapes
  for (const flood of activeFloods) {
    if (flood.source === 'saved' && flood.shapeId) {
      const variant = snapshot.floodVariants?.[flood.shapeId]?.[leg.routeKey];
      if (variant && variant !== 'blocked') {
        candidatePool.push({ option: variant, variantIndex: 99 });
      }
    }
  }

  // 2. Also inspect all cached alternative routes for this pair
  const cachedOpts = snapshot.pairs[leg.routeKey] ?? [];
  cachedOpts.forEach((opt, idx) => {
    if (idx !== leg.variantIndex) {
      candidatePool.push({ option: opt, variantIndex: idx });
    }
  });

  // Pick first candidate avoiding ALL active floods
  let safePick: { option: RouteOption; variantIndex: number } | null = null;
  for (const cand of candidatePool) {
    const assessment = evaluateRouteHazards(cand.option.geometry, activeFloods, []);
    if (!assessment.intersectsFlood) {
      safePick = cand;
      break;
    }
  }

  if (!safePick) {
    return {
      status: 'blocked',
      option: null,
      variantIndex: leg.variantIndex,
      geometry: leg.geometry,
      totalDurationSec: leg.totalDurationSec,
      sharesCurrentRoad: false,
      backtrackPenaltySec: 0,
    };
  }

  const newGeom = safePick.option.geometry;
  const truckPt = turf.point([truck.lng, truck.lat]);
  const newLine = turf.lineString(newGeom);
  const distToNewRouteKm = turf.pointToLineDistance(truckPt, newLine, { units: 'kilometers' });

  // If truck is already near start or shares the road (within 250 m), splice cleanly from current pos
  if (leg.elapsedSec <= 25 || distToNewRouteKm <= 0.25) {
    let closestIdx = 0;
    let minD = Infinity;
    for (let i = 0; i < newGeom.length; i += 1) {
      const d = turf.distance(truckPt, turf.point(newGeom[i]), { units: 'kilometers' });
      if (d < minD) {
        minD = d;
        closestIdx = i;
      }
    }
    const remainingGeom: LngLat[] = [[truck.lng, truck.lat], ...newGeom.slice(closestIdx)];
    const ratio = Math.max(0.15, (newGeom.length - closestIdx) / Math.max(1, newGeom.length));
    const remainingDuration = Math.max(30, Math.round(safePick.option.durationSec * ratio));
    return {
      status: 'rerouted',
      option: safePick.option,
      variantIndex: safePick.variantIndex,
      geometry: remainingGeom.length >= 2 ? remainingGeom : newGeom,
      totalDurationSec: remainingDuration,
      sharesCurrentRoad: true,
      backtrackPenaltySec: 0,
    };
  }

  // Otherwise send truck back to start of its current leg with a time penalty, then follow safe route
  const startCoord = leg.geometry[0];
  const returnPenaltySec = Math.max(45, Math.round(leg.elapsedSec * 0.55));
  const combinedGeom: LngLat[] = [[truck.lng, truck.lat], startCoord, ...newGeom];
  return {
    status: 'rerouted',
    option: safePick.option,
    variantIndex: safePick.variantIndex,
    geometry: combinedGeom,
    totalDurationSec: safePick.option.durationSec + returnPenaltySec,
    sharesCurrentRoad: false,
    backtrackPenaltySec: returnPenaltySec,
  };
}

/** Requests a live flood-avoiding detour from the /api/ors proxy with rate-limit handling. */
export async function resolveOnlineFloodReroute(params: {
  truck: Truck;
  destCoords: { lat: number; lng: number };
  activeFloods: ActiveFlood[];
  onRateLimit: () => void;
}): Promise<{
  status: 'rerouted' | 'blocked' | 'rate_limited';
  option: RouteOption | null;
}> {
  const { truck, destCoords, activeFloods, onRateLimit } = params;
  const polygons = activeFloods.map((f) => [f.polygon]);
  const avoidPolygons: GeoJSON.MultiPolygon = {
    type: 'MultiPolygon',
    coordinates: polygons,
  };

  const requestOrs = async (
    coordinates: LngLat[]
  ): Promise<{ rateLimited?: boolean; route?: RouteOption }> => {
    const res = await fetch('/api/ors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinates, avoidPolygons }),
    });
    if (res.status === 429) {
      onRateLimit();
      return { rateLimited: true };
    }
    if (!res.ok) return {};
    const data = (await res.json()) as { routes?: RouteOption[] };
    return { route: data.routes?.[0] };
  };

  try {
    const first = await requestOrs([
      [truck.lng, truck.lat],
      [destCoords.lng, destCoords.lat],
    ]);
    if (first.rateLimited) return { status: 'rate_limited', option: null };

    if (first.route) {
      const check = evaluateRouteHazards(first.route.geometry, activeFloods, []);
      if (!check.intersectsFlood) {
        return { status: 'rerouted', option: first.route };
      }
    }

    // ORS occasionally ignores avoid_polygons: add detour waypoint around flood bbox and retry
    if (activeFloods.length > 0) {
      const fc = turf.featureCollection(activeFloods.map((f) => turf.polygon([f.polygon])));
      const [minX, minY, maxX, maxY] = turf.bbox(fc);
      const pad = 0.008;
      const detourCandidates: LngLat[] = [
        [maxX + pad, (minY + maxY) / 2],
        [minX - pad, (minY + maxY) / 2],
        [(minX + maxX) / 2, maxY + pad],
        [(minX + maxX) / 2, minY - pad],
      ];

      for (const wp of detourCandidates) {
        const retry = await requestOrs([
          [truck.lng, truck.lat],
          wp,
          [destCoords.lng, destCoords.lat],
        ]);
        if (retry.rateLimited) return { status: 'rate_limited', option: null };
        if (retry.route) {
          const check = evaluateRouteHazards(retry.route.geometry, activeFloods, []);
          if (!check.intersectsFlood) {
            return { status: 'rerouted', option: retry.route };
          }
        }
      }
    }
  } catch {
    // Fall through to blocked
  }

  return { status: 'blocked', option: null };
}
