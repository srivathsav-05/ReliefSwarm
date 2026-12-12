import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import { resolveOnlineFloodReroute } from '../engine/floodReroute';
import {
  applyInjectedFlood,
  clearActiveFloods,
  resolveCommanderRequest,
  triggerGpsDropout,
} from '../engine/simulator';
import type {
  ActiveFlood,
  CommanderResolution,
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
  SimulationState,
} from '../types/domain';

interface UseCommanderParams {
  simState: SimulationState;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  onlineMode: boolean;
  rateLimited: boolean;
  setRateLimited: (v: boolean) => void;
  activeScenarioRef: MutableRefObject<ScenarioPack | null>;
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  geminiCacheRef: MutableRefObject<GeminiCacheSnapshot | null>;
}

async function computeOnlineFloodOverrides(
  simState: SimulationState,
  flood: ActiveFlood,
  setRateLimited: (v: boolean) => void
) {
  const overrides = new Map<
    string,
    { status: 'rerouted' | 'blocked'; option: RouteOption | null }
  >();
  const nextFloods = [...simState.activeFloods, flood];
  for (const truck of simState.trucks) {
    if (
      (truck.status !== 'en_route_supplier' && truck.status !== 'en_route_site') ||
      !truck.activeLeg
    ) {
      continue;
    }
    const destId = truck.activeLeg.targetId;
    const dest =
      simState.suppliers.find((s) => s.id === destId) ??
      simState.sites.find((s) => s.id === destId);
    if (!dest) continue;
    const res = await resolveOnlineFloodReroute({
      truck,
      destCoords: { lat: dest.lat, lng: dest.lng },
      activeFloods: nextFloods,
      onRateLimit: () => setRateLimited(true),
    });
    if (res.status !== 'rate_limited') {
      overrides.set(truck.id, { status: res.status, option: res.option });
    }
  }
  return overrides;
}

/** GPS dropout notice that is shown only while that truck's dropout is active in the current
 * simulation, so it clears itself on scenario/mode switch, reset, Auto-Play restart and expiry. */
function useGpsNotice(simState: SimulationState) {
  const [notice, setGpsNotice] = useState<{ truckId: string; text: string } | null>(null);
  const gpsNotice =
    notice &&
    simState.trucks.some(
      (t) => t.id === notice.truckId && t.gpsDropoutUntilSimSec > simState.simTimeSec
    )
      ? notice.text
      : null;
  return { gpsNotice, setGpsNotice };
}

/** Manages flood injection/clearing, GPS dropout chaos testing, and Human Commander resolution. */
export function useCommander({
  simState,
  setSimState,
  onlineMode,
  rateLimited,
  setRateLimited,
  activeScenarioRef,
  snapshotRef,
  geminiCacheRef,
}: UseCommanderParams) {
  const { gpsNotice, setGpsNotice } = useGpsNotice(simState);
  const triggerFloodWithOptionalOnlineRouting = async (flood: ActiveFlood) => {
    const overrides =
      onlineMode && !rateLimited
        ? await computeOnlineFloodOverrides(simState, flood, setRateLimited)
        : undefined;
    setSimState((prev) =>
      applyInjectedFlood(
        prev,
        flood,
        snapshotRef.current,
        overrides && overrides.size > 0 ? overrides : undefined,
        geminiCacheRef.current
      )
    );
  };

  const handleInjectSavedFlood = (shapeId: string) => {
    const pool = activeScenarioRef.current?.floodShapes ?? SAVED_FLOOD_SHAPES;
    const shape = pool.find((s) => s.id === shapeId);
    if (!shape) return;
    void triggerFloodWithOptionalOnlineRouting({
      id: `fl_${shape.id}_${Date.now()}`,
      name: shape.name,
      source: 'saved',
      shapeId: shape.id,
      polygon: shape.polygon,
      createdAtSimSec: simState.simTimeSec,
    });
  };

  const handleInjectDrawnFlood = (polygon: LngLat[]) => {
    void triggerFloodWithOptionalOnlineRouting({
      id: `fl_drawn_${Date.now()}`,
      name: `Custom Flood Zone (${simState.activeFloods.length + 1})`,
      source: 'drawn',
      polygon,
      createdAtSimSec: simState.simTimeSec,
    });
  };

  const handleClearFloods = () => setSimState((prev) => clearActiveFloods(prev));
  const handleGpsDropout = () => {
    const target = simState.trucks.find((t) => t.status === 'idle') ?? simState.trucks[0] ?? null;
    if (target) {
      setGpsNotice({
        truckId: target.id,
        text: `GPS dropout injected on ${target.name} (10 sim min): telemetry paused, dispatches will escalate.`,
      });
    }
    setSimState((prev) => triggerGpsDropout(prev, target?.id));
  };
  const clearGpsNotice = () => setGpsNotice(null);
  const handleCommanderResolve = (requestId: string, action: CommanderResolution) => {
    setSimState((prev) => resolveCommanderRequest(prev, requestId, action, false));
  };

  return {
    gpsNotice,
    clearGpsNotice,
    triggerFloodWithOptionalOnlineRouting,
    handleInjectSavedFlood,
    handleInjectDrawnFlood,
    handleClearFloods,
    handleGpsDropout,
    handleCommanderResolve,
  };
}
