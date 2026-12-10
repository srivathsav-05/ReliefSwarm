import { useEffect, useRef, useState } from 'react';
import { DEMO_FLOOD_SHAPE_ID, shouldTriggerDemoFlood } from '../data/demoFlood';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import { applyInjectedFlood } from '../engine/simulator';
import type { GeminiCacheSnapshot, RouteSnapshot, SimulationState } from '../types/domain';

export function useAutoPlay() {
  const [autoPlayActive, setAutoPlayActive] = useState(false);
  const [autoPlayStage, setAutoPlayStage] = useState<string | null>(null);
  const autoPlayRef = useRef(false);
  useEffect(() => {
    autoPlayRef.current = autoPlayActive;
  }, [autoPlayActive]);

  const stopAutoPlay = () => {
    autoPlayRef.current = false;
    setAutoPlayActive(false);
    setAutoPlayStage(null);
  };

  const advanceAutoPlayOnTick = (
    next: SimulationState,
    snapshot: RouteSnapshot,
    geminiCache: GeminiCacheSnapshot | null,
    onComplete: () => void
  ): SimulationState => {
    let updated = next;
    if (autoPlayRef.current && shouldTriggerDemoFlood(updated)) {
      const shape = SAVED_FLOOD_SHAPES.find((s) => s.id === DEMO_FLOOD_SHAPE_ID);
      if (shape) {
        updated = applyInjectedFlood(
          updated,
          {
            id: `fl_demo_${shape.id}_${Math.round(updated.simTimeSec)}`,
            name: shape.name,
            source: 'saved',
            shapeId: shape.id,
            polygon: shape.polygon,
            createdAtSimSec: updated.simTimeSec,
          },
          snapshot,
          undefined,
          geminiCache
        );
        setAutoPlayStage(
          `Auto-Play: ${shape.name} hit Truck 2 -> Rerouted -> Finishing deliveries & benchmark`
        );
      }
    }

    if (
      autoPlayRef.current &&
      updated.activeFloods.some((f) => f.shapeId === DEMO_FLOOD_SHAPE_ID) &&
      updated.simTimeSec >= 900
    ) {
      autoPlayRef.current = false;
      setAutoPlayActive(false);
      setAutoPlayStage('Auto-Play complete: 30-run Benchmark ready');
      window.setTimeout(onComplete, 50);
    }

    return updated;
  };

  return {
    autoPlayActive,
    setAutoPlayActive,
    autoPlayStage,
    setAutoPlayStage,
    stopAutoPlay,
    advanceAutoPlayOnTick,
  };
}
