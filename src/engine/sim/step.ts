import { SCENARIO_REQUESTS } from '../../data/vijayawada';
import { DECISIONS_MAX_ENTRIES, FEED_MAX_ENTRIES } from '../../config/weights';
import type {
  AgentFeedEntry,
  GeminiCacheSnapshot,
  ReliefOrder,
  RouteSnapshot,
  ScenarioRequest,
  SimulationState,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../../types/domain';
import { advanceTrucks } from './movement';
import { triggerScheduledRequests } from './orders';
import { markBlockedOrders, planIdleTruckDispatches } from './planning';
import { cloneSite, cloneSupplier, cloneTruck } from './state';
import { updateTelemetry } from './telemetry';

/** Advances the simulation by dtSimSeconds across telemetry, orders, movement, and dispatch planning. */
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
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const sites = prevState.sites.map(cloneSite);
  const trucks = prevState.trucks.map(cloneTruck);
  const orders: ReliefOrder[] = prevState.orders.map((o) => ({ ...o }));
  const triggeredRequestIds = [...prevState.triggeredRequestIds];
  const commanderQueue = [...prevState.commanderQueue];
  const rejectedCooldowns = [...prevState.rejectedCooldowns];
  const newFeed: AgentFeedEntry[] = [];
  let feedCounter = prevState.feed.length;

  const pushFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    feedCounter += 1;
    newFeed.push({
      id: `feed_${feedCounter}_${Math.round(nextSimTime)}`,
      simTimeSec: nextSimTime,
      agent,
      agentLabel,
      message,
    });
  };

  const { weatherReadings, lastWeatherPollSimSec } = updateTelemetry({
    prevState,
    nextSimTime,
    trucks,
    weatherSnapshot,
    liveWeatherReadings,
    pushFeed,
  });

  triggerScheduledRequests({
    scenarioRequests,
    nextSimTime,
    triggeredRequestIds,
    sites,
    suppliers,
    orders,
    snapshot,
    activeFloods: prevState.activeFloods,
    weatherReadings,
    pushFeed,
  });

  const trucksCaughtDelta = advanceTrucks({
    trucks,
    suppliers,
    sites,
    orders,
    dtSimSeconds,
    nextSimTime,
    snapshot,
    activeFloods: prevState.activeFloods,
    weatherReadings,
    pushFeed,
  });

  markBlockedOrders({
    orders,
    sites,
    suppliers,
    snapshot,
    activeFloods: prevState.activeFloods,
    weatherReadings,
    pushFeed,
  });

  const { newDecisions, autonomousDelta, dispatchesDelta } = planIdleTruckDispatches({
    trucks,
    suppliers,
    sites,
    orders,
    nextSimTime,
    lastWeatherPollSimSec,
    snapshot,
    activeFloods: prevState.activeFloods,
    weatherReadings,
    rejectedCooldowns,
    commanderQueue,
    geminiCache,
    decisionCounterStart: prevState.decisions.length,
    pushFeed,
  });

  return {
    ...prevState,
    simTimeSec: nextSimTime,
    suppliers,
    sites,
    trucks,
    orders,
    triggeredRequestIds,
    commanderQueue,
    rejectedCooldowns,
    weatherReadings,
    lastWeatherPollSimSec,
    decisions: [...newDecisions.reverse(), ...prevState.decisions].slice(0, DECISIONS_MAX_ENTRIES),
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, FEED_MAX_ENTRIES),
    lastUpdateSimSec: nextSimTime,
    autonomousDispatches: prevState.autonomousDispatches + autonomousDelta,
    totalDispatches: prevState.totalDispatches + dispatchesDelta,
    trucksCaughtInFlood: prevState.trucksCaughtInFlood + trucksCaughtDelta,
  };
}
