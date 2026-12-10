import { describe, expect, it } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import weatherSnapshotData from '../../../public/cache/weather_2024-08-31.json';
import { DEMO_FLOOD_SHAPE_ID, shouldTriggerDemoFlood } from '../../data/demoFlood';
import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import type { RouteSnapshot, SimulationState, WeatherSnapshot } from '../../types/domain';
import { computeDataFreshness } from '../cost';
import { runHeadlessBenchmark } from '../benchmark';
import {
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
  triggerGpsDropout,
} from '../simulator';

describe('Phase 3 30-run benchmark & autonomy calibration', () => {
  it('runs 30 seeded variations across Normal Dispatch, Greedy Priority, and ReliefSwarm with >=80% autonomy', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    const report = runHeadlessBenchmark(snapshot, weather, 30);

    expect(report.runCount).toBe(30);
    expect(report.summaries).toHaveLength(3);

    const normal = report.summaries.find((s) => s.policy === 'normal_dispatch')!;
    const greedy = report.summaries.find((s) => s.policy === 'greedy_priority')!;
    const swarm = report.summaries.find((s) => s.policy === 'relief_swarm')!;

    expect(swarm.priorityWeightedDeliveredPct.mean).toBeGreaterThan(
      normal.priorityWeightedDeliveredPct.mean
    );
    expect(swarm.priorityWeightedDeliveredPct.mean).toBeGreaterThan(
      greedy.priorityWeightedDeliveredPct.mean
    );
    expect(swarm.wastedTrips.mean).toBeLessThanOrEqual(normal.wastedTrips.mean);
    expect(swarm.floodDelayMinutes.mean).toBeLessThan(normal.floodDelayMinutes.mean);
    expect(swarm.trucksCaughtInFlood.mean).toBeLessThanOrEqual(normal.trucksCaughtInFlood.mean);
    expect(swarm.hospitalTimeToFirstAidMin.max).toBeGreaterThan(
      swarm.hospitalTimeToFirstAidMin.min
    );
    expect(swarm.autonomyPct).not.toBeNull();
    expect(swarm.autonomyPct!.mean).toBeGreaterThanOrEqual(80);
  });

  it('GPS dropout freezes truck GPS for 10 sim min, reduces dataFreshness, and escalates dispatches', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };

    // Inject GPS dropout on Truck 1 for 10 sim min (600s)
    state = triggerGpsDropout(state, 'trk_1');
    expect(state.trucks.find((t) => t.id === 'trk_1')!.gpsDropoutUntilSimSec).toBe(600);

    // Step 5s -> triggers Wave 1; advance to 180s (3 sim min) so GPS age is 3 min on Truck 1
    // while other trucks keep reporting every 30s
    for (let i = 0; i < 18; i += 1) {
      state = stepSimulation(state, 10, snapshot, weather);
    }

    const trk1 = state.trucks.find((t) => t.id === 'trk_1')!;
    const trk2 = state.trucks.find((t) => t.id === 'trk_2')!;
    expect(trk1.lastGpsReportSimSec).toBe(0);
    expect(trk2.lastGpsReportSimSec).toBeGreaterThan(0);

    const freshness1 = computeDataFreshness(
      state.simTimeSec,
      state.lastWeatherPollSimSec,
      trk1.lastGpsReportSimSec
    );
    const freshness2 = computeDataFreshness(
      state.simTimeSec,
      state.lastWeatherPollSimSec,
      trk2.lastGpsReportSimSec
    );
    expect(freshness1).toBeLessThan(freshness2);

    // Confirm Truck 1 escalated to Human Commander due to GPS dropout
    const gpsEscalation = state.commanderQueue.find(
      (c) => c.truckId === 'trk_1' && c.reason.includes('GPS dropout')
    );
    expect(gpsEscalation).toBeDefined();
    expect(gpsEscalation!.confidence.dataFreshness).toBeLessThan(1);
  });
});

describe('Phase 3 Conditional Auto-Play Demo flood trigger', () => {
  it('triggers DEMO_FLOOD_SHAPE_ID conditionally at both 1x and 10x sim speeds when Truck 2 intersects it', () => {
    const snapshot = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;
    const demoShape = SAVED_FLOOD_SHAPES.find((s) => s.id === DEMO_FLOOD_SHAPE_ID)!;

    for (const dt of [2.5, 25]) {
      let state: SimulationState = { ...createInitialSimulationState(), runState: 'running' };
      let triggered = false;
      let replanned = false;

      const maxSteps = Math.ceil(700 / dt);
      for (let i = 0; i < maxSteps; i += 1) {
        state = stepSimulation(state, dt, snapshot, weather);
        while (state.commanderQueue.length > 0) {
          state = tickCommanderQueue(state, 20);
        }
        if (!triggered && shouldTriggerDemoFlood(state)) {
          triggered = true;
          const prevReplans = state.totalReplans;
          state = applyInjectedFlood(
            state,
            {
              id: `fl_demo_${dt}`,
              name: demoShape.name,
              source: 'saved',
              shapeId: demoShape.id,
              polygon: demoShape.polygon,
              createdAtSimSec: state.simTimeSec,
            },
            snapshot
          );
          replanned = state.totalReplans > prevReplans;
          break;
        }
      }

      expect(triggered).toBe(true);
      expect(replanned).toBe(true);
    }
  });
});
