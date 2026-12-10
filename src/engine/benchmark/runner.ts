import { SAVED_FLOOD_SHAPES } from '../../data/floodShapes';
import { SCENARIO_REQUESTS } from '../../data/vijayawada';
import type {
  ActiveFlood,
  RouteSnapshot,
  ScenarioPack,
  ScenarioRequest,
  SimulationState,
  WeatherSnapshot,
} from '../../types/domain';
import {
  applyInjectedFlood,
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../simulator';
import { runBaselineVariation } from './baselines';
import { buildPolicySummary, computeRunMetrics } from './metrics';
import type { BenchmarkReport, SingleRunResult } from './types';
import { buildVariation, findIntersectingMovingTruck, type GeneratedVariation } from './variations';

function injectDueVariationRequests(
  state: SimulationState,
  newlyDue: ScenarioRequest[],
  t: number,
  baseRequests: ScenarioRequest[]
): SimulationState {
  if (newlyDue.length === 0) return state;
  const nextOrders = [...state.orders];
  const nextSites = state.sites.map((s) => ({
    ...s,
    needs: { ...s.needs },
    delivered: { ...s.delivered },
  }));
  for (const req of newlyDue) {
    const site = nextSites.find((s) => s.id === req.siteId);
    if (!site) continue;
    site.needs[req.item] += req.quantity;
    nextOrders.push({
      id: `ord_${String(nextOrders.length + 1).padStart(2, '0')}`,
      siteId: site.id,
      siteName: site.name,
      siteTier: site.tier,
      item: req.item,
      quantity: req.quantity,
      reservedQuantity: 0,
      fulfilledQuantity: 0,
      status: 'created',
      createdAtSimSec: t,
      reservedAtSimSec: null,
      pickedUpAtSimSec: null,
      deliveredAtSimSec: null,
      assignedTruckId: null,
      assignedSupplierId: null,
    });
  }
  return {
    ...state,
    sites: nextSites,
    orders: nextOrders,
    triggeredRequestIds: baseRequests.map((r) => r.id),
  };
}

function runReliefSwarmVariation(
  variation: GeneratedVariation,
  snapshot: RouteSnapshot,
  weather: WeatherSnapshot | null,
  scenario?: ScenarioPack
): SingleRunResult {
  const baseRequests = scenario ? scenario.requests : SCENARIO_REQUESTS;
  const floodShapes = scenario ? scenario.floodShapes : SAVED_FLOOD_SHAPES;
  let state: SimulationState = {
    ...createInitialSimulationState(scenario),
    runState: 'running',
    triggeredRequestIds: baseRequests.map((r) => r.id),
  };
  const triggered = new Set<string>();
  let floodInjected = false;
  let shapeIdx = variation.startShapeIndex;
  let windowStartSec = variation.floodTimeSec;

  for (let t = 10; t <= 5400; t += 10) {
    const newlyDue = variation.requests.filter(
      (r) => r.triggerAtSimSec <= t && !triggered.has(r.id)
    );
    newlyDue.forEach((r) => triggered.add(r.id));
    state = injectDueVariationRequests(state, newlyDue, t, baseRequests);
    state = stepSimulation(state, 10, snapshot, weather, null, null, baseRequests);
    while (state.commanderQueue.length > 0) state = tickCommanderQueue(state, 20);

    if (!floodInjected && t >= variation.floodTimeSec && floodShapes.length > 0) {
      const candidateShape = floodShapes[shapeIdx % floodShapes.length];
      if (findIntersectingMovingTruck(state.trucks, candidateShape)) {
        floodInjected = true;
        const flood: ActiveFlood = {
          id: `bench_fl_${candidateShape.id}_${t}`,
          name: candidateShape.name,
          source: 'saved',
          shapeId: candidateShape.id,
          polygon: candidateShape.polygon,
          createdAtSimSec: t,
        };
        state = applyInjectedFlood(state, flood, snapshot);
        while (state.commanderQueue.length > 0) state = tickCommanderQueue(state, 20);
      } else if (t - windowStartSec >= 600) {
        shapeIdx = (shapeIdx + 1) % floodShapes.length;
        windowStartSec = t;
      }
    }
  }

  return computeRunMetrics(
    state.orders,
    state.totalReplans,
    0,
    state.floodDelayMinutes,
    state.trucksCaughtInFlood,
    state.autonomousDispatches,
    state.totalDispatches
  );
}

/** Runs the 30-variation headless benchmark comparing Normal, Greedy, and ReliefSwarm. */
export function runHeadlessBenchmark(
  snapshot: RouteSnapshot,
  weather: WeatherSnapshot | null,
  runCount = 30,
  onProgress?: (completed: number, total: number) => void,
  scenario?: ScenarioPack
): BenchmarkReport {
  const baseRequests = scenario ? scenario.requests : SCENARIO_REQUESTS;
  const floodShapes = scenario ? scenario.floodShapes : SAVED_FLOOD_SHAPES;
  const headlineVariation = buildVariation(0, baseRequests, floodShapes);
  const headline = {
    normal: runBaselineVariation('normal_dispatch', headlineVariation, snapshot, scenario),
    greedy: runBaselineVariation('greedy_priority', headlineVariation, snapshot, scenario),
    reliefSwarm: runReliefSwarmVariation(headlineVariation, snapshot, weather, scenario),
  };

  const normalRuns: SingleRunResult[] = [];
  const greedyRuns: SingleRunResult[] = [];
  const swarmRuns: SingleRunResult[] = [];

  for (let seed = 1; seed <= runCount; seed += 1) {
    const variation = buildVariation(seed, baseRequests, floodShapes);
    normalRuns.push(runBaselineVariation('normal_dispatch', variation, snapshot, scenario));
    greedyRuns.push(runBaselineVariation('greedy_priority', variation, snapshot, scenario));
    swarmRuns.push(runReliefSwarmVariation(variation, snapshot, weather, scenario));
    onProgress?.(seed, runCount);
  }

  return {
    runCount,
    generatedAt: new Date().toISOString(),
    headline,
    summaries: [
      buildPolicySummary('normal_dispatch', 'Baseline A: Normal Dispatch', normalRuns, false),
      buildPolicySummary('greedy_priority', 'Baseline B: Greedy Priority', greedyRuns, false),
      buildPolicySummary('relief_swarm', 'ReliefSwarm (Multi-Agent)', swarmRuns, true),
    ],
  };
}
