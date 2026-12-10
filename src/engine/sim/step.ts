import { InTickMessageBus } from '../../agents/bus';
import { dispatcherAgent } from '../../agents/dispatcherAgent';
import { routeSafetyAgent } from '../../agents/routeSafetyAgent';
import { supplyTriageAgent } from '../../agents/supplyTriageAgent';
import type { Agent, AgentTickContext } from '../../agents/types';
import { weatherHazardAgent } from '../../agents/weatherHazardAgent';
import { DECISIONS_MAX_ENTRIES, FEED_MAX_ENTRIES } from '../../config/weights';
import { SCENARIO_REQUESTS } from '../../data/vijayawada';
import type {
  GeminiCacheSnapshot,
  RouteSnapshot,
  ScenarioRequest,
  SimulationState,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../../types/domain';
import { cloneSite, cloneSupplier, cloneTruck } from './state';

const TICK_AGENTS: readonly Agent[] = [
  weatherHazardAgent,
  supplyTriageAgent,
  routeSafetyAgent,
  dispatcherAgent,
];

/** Advances the simulation by running the 4 autonomous agents in order through the in-tick message bus. */
export function stepSimulation(
  prevState: SimulationState,
  dtSimSeconds: number,
  snapshot: RouteSnapshot | null,
  weatherSnapshot: WeatherSnapshot | null = null,
  liveWeatherReadings: WeatherHazardReading[] | null = null,
  geminiCache: GeminiCacheSnapshot | null = null,
  scenarioRequests: ScenarioRequest[] = SCENARIO_REQUESTS
): SimulationState {
  if (prevState.runState !== 'running') return prevState;

  const nextSimTime = prevState.simTimeSec + dtSimSeconds;
  const bus = new InTickMessageBus();

  const ctx: AgentTickContext = {
    prevState,
    dtSimSeconds,
    nextSimTime,
    snapshot,
    weatherSnapshot,
    liveWeatherReadings,
    geminiCache,
    scenarioRequests,
    suppliers: prevState.suppliers.map(cloneSupplier),
    sites: prevState.sites.map(cloneSite),
    trucks: prevState.trucks.map(cloneTruck),
    orders: prevState.orders.map((o) => ({ ...o })),
    triggeredRequestIds: [...prevState.triggeredRequestIds],
    commanderQueue: [...prevState.commanderQueue],
    rejectedCooldowns: [...prevState.rejectedCooldowns],
    activeFloods: prevState.activeFloods,
    weatherReadings: prevState.weatherReadings,
    lastWeatherPollSimSec: prevState.lastWeatherPollSimSec,
    assignedPlans: [],
    claimedOrderIndices: new Set<number>(),
    allOptionsByTruck: new Map(),
    newDecisions: [],
    decisionCounter: prevState.decisions.length,
    autonomousDelta: 0,
    dispatchesDelta: 0,
    trucksCaughtDelta: 0,
    latestHazardMessage: null,
  };

  for (const agent of TICK_AGENTS) {
    agent.observe(ctx);
    const produced = agent.act(ctx, bus.getInbox(agent.role));
    bus.publishAll(produced);
  }

  const newFeed = bus.toFeedEntries(prevState.feed.length);

  return {
    ...prevState,
    simTimeSec: nextSimTime,
    suppliers: ctx.suppliers,
    sites: ctx.sites,
    trucks: ctx.trucks,
    orders: ctx.orders,
    triggeredRequestIds: ctx.triggeredRequestIds,
    commanderQueue: ctx.commanderQueue,
    rejectedCooldowns: ctx.rejectedCooldowns,
    weatherReadings: ctx.weatherReadings,
    lastWeatherPollSimSec: ctx.lastWeatherPollSimSec,
    decisions: [...ctx.newDecisions.reverse(), ...prevState.decisions].slice(
      0,
      DECISIONS_MAX_ENTRIES
    ),
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, FEED_MAX_ENTRIES),
    lastUpdateSimSec: nextSimTime,
    autonomousDispatches: prevState.autonomousDispatches + ctx.autonomousDelta,
    totalDispatches: prevState.totalDispatches + ctx.dispatchesDelta,
    trucksCaughtInFlood: prevState.trucksCaughtInFlood + ctx.trucksCaughtDelta,
  };
}
