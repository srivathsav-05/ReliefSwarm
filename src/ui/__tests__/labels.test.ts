import { describe, expect, it } from 'vitest';
import routesSnapshotData from '../../../public/cache/routes.json';
import weatherSnapshotData from '../../../public/cache/weather_2024-08-31.json';
import {
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../../engine/simulator';
import type { RouteSnapshot, SimulationState, WeatherSnapshot } from '../../types/domain';
import { formatOrderLabel } from '../labels';

describe('human-readable labels & feed scan', () => {
  it('formats internal order and transfer IDs into human-readable labels', () => {
    expect(formatOrderLabel('ord_05')).toBe('Order #5');
    expect(formatOrderLabel('ord_12')).toBe('Order #12');
    expect(formatOrderLabel('trf_02')).toBe('Transfer #2');
  });

  it('never emits raw internal IDs (ord_*, sup_*, truck_*, site_*) in feed messages', () => {
    const routes = routesSnapshotData as unknown as RouteSnapshot;
    const weather = weatherSnapshotData as unknown as WeatherSnapshot;

    let state: SimulationState = {
      ...createInitialSimulationState(),
      runState: 'running',
    };
    for (let t = 0; t < 3600; t += 10) {
      if (t === 330) {
        state = applyInjectedFlood(
          state,
          {
            id: 'fl_test',
            name: 'Benz Circle Underpass',
            source: 'saved',
            shapeId: 'flood_benz_underpass',
            polygon: [
              [80.648, 16.494],
              [80.658, 16.494],
              [80.658, 16.503],
              [80.648, 16.503],
              [80.648, 16.494],
            ],
            createdAtSimSec: t,
          },
          routes
        );
      }
      state = stepSimulation(state, 10, routes, weather);
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 25);
      }
    }

    expect(state.feed.length).toBeGreaterThan(0);
    for (const entry of state.feed) {
      expect(entry.message).not.toMatch(/\b(ord|sup|truck|site)_\w+/);
      expect(entry.agentLabel).not.toMatch(/\b(ord|sup|truck|site)_\w+/);
    }
  });
});
