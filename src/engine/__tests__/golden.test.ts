import { describe, expect, it } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import weatherSnapshotData from '../../../public/cache/weather_2024-08-31.json';
import type { RouteSnapshot, SimulationState, WeatherSnapshot } from '../../types/domain';
import { runHeadlessBenchmark } from '../benchmark';
import {
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../simulator';

describe('Golden regression snapshots (pure refactor safety net)', () => {
  const snapshot = routesSnapshotData as unknown as RouteSnapshot;
  const weather = weatherSnapshotData as unknown as WeatherSnapshot;

  it('(a) matches 2-hour scripted Vijayawada scenario snapshot', () => {
    let state: SimulationState = {
      ...createInitialSimulationState(),
      runState: 'running',
    };

    for (let i = 0; i < 720; i += 1) {
      state = stepSimulation(state, 10, snapshot, weather);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    expect({
      orders: state.orders.map((o) => ({
        id: o.id,
        status: o.status,
        fulfilledQuantity: o.fulfilledQuantity,
      })),
      totalDispatches: state.totalDispatches,
      autonomousDispatches: state.autonomousDispatches,
      totalReplans: state.totalReplans,
    }).toMatchSnapshot();
  });

  it('(b) matches 30-run headless benchmark summary snapshot', () => {
    const report = runHeadlessBenchmark(snapshot, weather, 30);
    expect(
      report.summaries.map((s) => ({
        policy: s.policy,
        label: s.label,
        priorityWeightedDeliveredPct: s.priorityWeightedDeliveredPct,
        requestsFulfilledPct: s.requestsFulfilledPct,
        hospitalTimeToFirstAidMin: s.hospitalTimeToFirstAidMin,
        avgDeliveryTimeMin: s.avgDeliveryTimeMin,
        totalReplans: s.totalReplans,
        wastedTrips: s.wastedTrips,
        floodDelayMinutes: s.floodDelayMinutes,
        trucksCaughtInFlood: s.trucksCaughtInFlood,
        autonomyPct: s.autonomyPct,
      }))
    ).toMatchSnapshot();
  });
});
