import * as turf from '@turf/turf';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import { SCENARIO_REQUESTS } from '../../data/vijayawada';
import type { FloodShape, ScenarioRequest, Truck } from '../../types/domain';

export interface GeneratedVariation {
  requests: ScenarioRequest[];
  startShapeIndex: number;
  floodTimeSec: number;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Builds a seeded variation of request timings, quantities, and flood injection schedule. */
export function buildVariation(
  seed: number,
  baseRequests: ScenarioRequest[] = SCENARIO_REQUESTS,
  floodShapes: FloodShape[] = SAVED_FLOOD_SHAPES
): GeneratedVariation {
  if (seed === 0) {
    return {
      requests: baseRequests.map((r) => ({ ...r })),
      startShapeIndex: Math.min(4, Math.max(0, floodShapes.length - 1)),
      floodTimeSec: 330,
    };
  }
  const rng = createRng(seed * 9973 + 17);
  const requests: ScenarioRequest[] = baseRequests.map((req, idx) => {
    const timeJitter = idx < 7 ? Math.round(rng() * 150) : Math.round((rng() - 0.5) * 120);
    const qtyScale = 0.8 + rng() * 0.4;
    return {
      ...req,
      triggerAtSimSec: Math.max(5, req.triggerAtSimSec + timeJitter),
      quantity: Math.max(25, Math.round(req.quantity * qtyScale)),
    };
  });
  const startShapeIndex = seed % Math.max(1, floodShapes.length);
  const floodTimeSec = 180 + (seed % 5) * 60;
  return { requests, startShapeIndex, floodTimeSec };
}

/** Returns true when at least one moving truck leg intersects the candidate flood polygon. */
export function findIntersectingMovingTruck(trucks: Truck[], shape: FloodShape): boolean {
  const poly = turf.polygon([shape.polygon]);
  return trucks.some(
    (tr) =>
      (tr.status === 'en_route_supplier' || tr.status === 'en_route_site') &&
      tr.activeLeg &&
      turf.booleanIntersects(turf.lineString(tr.activeLeg.geometry), poly)
  );
}
