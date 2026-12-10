import * as turf from '@turf/turf';
import type { SimulationState } from '../types/domain';
import { SAVED_FLOOD_SHAPES } from './floodShapes';

// Verified demo flood trigger for Phase 3 Auto-Play Demo.
// Triggers on the first tick at or after 330 s where Truck 2 is actively en route
// on a leg that intersects flood_jakkapudi_link (works at any sim speed 1x..10x).
export const DEMO_FLOOD_SHAPE_ID = 'flood_jakkapudi_link';
export const DEMO_FLOOD_TRIGGER_SIM_SEC = 330;
export const DEMO_FLOOD_TARGET_TRUCK_ID = 'trk_2';

export function shouldTriggerDemoFlood(state: SimulationState): boolean {
  if (state.simTimeSec < DEMO_FLOOD_TRIGGER_SIM_SEC) return false;
  if (state.activeFloods.some((f) => f.shapeId === DEMO_FLOOD_SHAPE_ID)) return false;

  const shape = SAVED_FLOOD_SHAPES.find((s) => s.id === DEMO_FLOOD_SHAPE_ID);
  const truck = state.trucks.find((t) => t.id === DEMO_FLOOD_TARGET_TRUCK_ID);
  if (!shape || !truck || !truck.activeLeg) return false;
  if (truck.status !== 'en_route_supplier' && truck.status !== 'en_route_site') {
    return false;
  }

  return turf.booleanIntersects(
    turf.lineString(truck.activeLeg.geometry),
    turf.polygon([shape.polygon])
  );
}
