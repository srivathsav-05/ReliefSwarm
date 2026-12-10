import * as turf from '@turf/turf';
import type {
  ActiveFlood,
  RegionalSupplier,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  WeatherHazardReading,
} from '../../types/domain';
import { getRouteOption, makePairKey } from '../routeLookup';
import { evaluateRouteHazards, type RouteHazardAssessment } from '../weather';

/** Selects the lowest-cost flood-free route option between two nodes (active floods are infeasible). */
export function selectSafeRouteOption(
  snapshot: RouteSnapshot | null,
  fromId: string,
  toId: string,
  fromCoords: { lat: number; lng: number },
  toCoords: { lat: number; lng: number },
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
): {
  option: RouteOption;
  variantIndex: number;
  hazard: RouteHazardAssessment;
} | null {
  const key = makePairKey(fromId, toId);
  const candidates: Array<{ option: RouteOption; variantIndex: number }> = [];

  if (snapshot) {
    for (const flood of activeFloods) {
      if (flood.source === 'saved' && flood.shapeId) {
        const fv = snapshot.floodVariants?.[flood.shapeId]?.[key];
        if (fv && fv !== 'blocked') {
          candidates.push({ option: fv, variantIndex: 99 });
        }
      }
    }
    const baseOpts = snapshot.pairs[key] ?? [];
    baseOpts.forEach((opt, idx) => candidates.push({ option: opt, variantIndex: idx }));
  } else {
    const fallback = getRouteOption(null, fromId, toId, fromCoords, toCoords, 0);
    candidates.push({ option: fallback.option, variantIndex: 0 });
  }

  let best: {
    option: RouteOption;
    variantIndex: number;
    hazard: RouteHazardAssessment;
  } | null = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    const h = evaluateRouteHazards(c.option.geometry, activeFloods, weatherReadings);
    // Active flood intersection is strictly infeasible (cost = Infinity)
    if (h.intersectsFlood) continue;

    const score = h.riskPenaltyMinutes + c.option.durationSec / 60;
    if (score < bestScore) {
      bestScore = score;
      best = { option: c.option, variantIndex: c.variantIndex, hazard: h };
    }
  }

  return best;
}

/** Returns the blocking flood name if a site is inside or cut off from all suppliers. */
export function findBlockingFloodNameForSite(
  site: ReliefSite,
  suppliers: RegionalSupplier[],
  snapshot: RouteSnapshot | null,
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
): string | null {
  if (activeFloods.length === 0) return null;

  const sitePt = turf.point([site.lng, site.lat]);
  for (const flood of activeFloods) {
    if (turf.booleanPointInPolygon(sitePt, turf.polygon([flood.polygon]))) {
      return flood.name;
    }
  }

  for (const sup of suppliers) {
    const safe = selectSafeRouteOption(
      snapshot,
      sup.id,
      site.id,
      { lat: sup.lat, lng: sup.lng },
      { lat: site.lat, lng: site.lng },
      activeFloods,
      weatherReadings
    );
    if (safe) return null;
  }

  for (const flood of activeFloods) {
    for (const sup of suppliers) {
      const base = snapshot?.pairs[makePairKey(sup.id, site.id)]?.[0];
      if (base) {
        const h = evaluateRouteHazards(base.geometry, [flood], []);
        if (h.intersectsFlood) return flood.name;
      }
    }
  }
  return activeFloods[0]?.name ?? 'active flood';
}

/** Checks whether a lat/lng coordinate lies inside any active flood polygon. */
export function isPointInAnyFlood(lat: number, lng: number, activeFloods: ActiveFlood[]): boolean {
  if (activeFloods.length === 0) return false;
  const pt = turf.point([lng, lat]);
  return activeFloods.some((fl) => turf.booleanPointInPolygon(pt, turf.polygon([fl.polygon])));
}
