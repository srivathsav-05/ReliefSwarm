import { describe, expect, it } from 'vitest';
import nellorePackData from '../../../public/cache/scenarios/nellore-2023-michaung.json';
import { parseOrderDeterministic } from '../intake/text';
import { computeExposedPopulationEstimate } from '../../config/demand';
import type { ScenarioPack, SimulationState } from '../../types/domain';
import { runHeadlessBenchmark } from '../benchmark';
import { createInitialSimulationState, stepSimulation, tickCommanderQueue } from '../simulator';

describe('Phase 4 Real Data Layer & Nellore Replay', () => {
  const scenario = nellorePackData as unknown as ScenarioPack;

  it('contains verified Census 2011 mandal populations, GloFAS discharge, OSM hospitals, and Simulated tags', () => {
    expect(scenario.id).toBe('nellore-2023-michaung');
    expect(scenario.mode).toBe('replay');

    const indukurpet = scenario.sites.find((s) => s.id === 'mnd_indukurpet');
    const kovur = scenario.sites.find((s) => s.id === 'mnd_kovur');
    expect(indukurpet?.population).toBe(58543);
    expect(indukurpet?.populationSource).toBe('Census 2011');
    expect(indukurpet?.exposedPopulation).toBeGreaterThan(0);
    expect(kovur?.population).toBe(76598);
    expect(kovur?.populationSource).toBe('Census 2011');

    const hospital = scenario.sites.find((s) => s.tier === 'Hospital');
    expect(hospital?.populationSource).toBe('Simulated');

    expect(scenario.dischargeTimeline.length).toBeGreaterThan(0);
    expect(scenario.dataSources.some((d) => d.tag === 'real' && d.year === '2011')).toBe(true);
    expect(scenario.dataSources.some((d) => d.tag === 'estimate')).toBe(true);
    expect(scenario.dataSources.some((d) => d.tag === 'Simulated')).toBe(true);
  });

  it('computes exposedPopulation estimate from rainfall and river discharge thresholds', () => {
    const mild = computeExposedPopulationEstimate(50000, 30, 1.0);
    const severe = computeExposedPopulationEstimate(50000, 210, 9.5);
    expect(mild.label).toBe('estimate');
    expect(severe.label).toBe('estimate');
    expect(severe.exposedPopulation).toBeGreaterThan(mild.exposedPopulation);
    expect(severe.severity).toBeGreaterThan(mild.severity);
  });

  it('runs Nellore replay simulation offline and emits explained Decision Cards', () => {
    let state: SimulationState = {
      ...createInitialSimulationState(scenario),
      runState: 'running',
    };
    for (let t = 0; t < 180; t += 1) {
      state = stepSimulation(
        state,
        10,
        scenario.routes,
        scenario.weather,
        null,
        null,
        scenario.requests
      );
      while (state.commanderQueue.length > 0) {
        state = tickCommanderQueue(state, 20);
      }
    }

    expect(state.totalDispatches).toBeGreaterThan(0);
    expect(state.decisions.length).toBeGreaterThan(0);
    expect(state.decisions[0].whyText.length).toBeGreaterThan(10);
  });

  it('runs headless benchmark cleanly on the Nellore replay scenario', () => {
    const report = runHeadlessBenchmark(scenario.routes, scenario.weather, 3, undefined, scenario);
    expect(report.runCount).toBe(3);
    expect(report.summaries).toHaveLength(3);
    const swarm = report.summaries.find((s) => s.policy === 'relief_swarm')!;
    expect(swarm.priorityWeightedDeliveredPct.mean).toBeGreaterThan(0);
  });

  it('matches Nellore site names like Indukurpet in deterministic order intake', () => {
    const parsed = parseOrderDeterministic(
      '100 water bottles needed in indukurpet',
      scenario.sites
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.siteName).toContain('Indukurpet');
    expect(parsed?.item).toBe('Water');
  });
});
