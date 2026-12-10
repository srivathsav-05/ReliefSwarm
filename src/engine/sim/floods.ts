import { FEED_MAX_ENTRIES } from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderRequest,
  GeminiCacheSnapshot,
  ReliefOrder,
  RouteOption,
  RouteSnapshot,
  SimulationState,
  Truck,
} from '../../types/domain';
import { resolveOfflineFloodReroute } from '../floodReroute';
import { evaluateRouteHazards } from '../weather';
import {
  enqueueBlockedTruck,
  handleDetourDecision,
  type DetourResolution,
} from './floodEscalation';
import { findBlockingFloodNameForSite } from './routing';
import { cloneTruck } from './state';

/** Clears all active floods, unblocks cut-off orders, and resets rejected cooldowns. */
export function clearActiveFloods(prevState: SimulationState): SimulationState {
  const orders: ReliefOrder[] = prevState.orders.map((o) =>
    o.status !== 'blocked'
      ? { ...o }
      : {
          ...o,
          status: o.fulfilledQuantity > 0 ? 'partially_delivered' : 'created',
          blockedReason: undefined,
        }
  );
  return { ...prevState, activeFloods: [], orders, rejectedCooldowns: [] };
}

function resolveTruckDetour(
  truck: Truck,
  activeFloods: ActiveFlood[],
  snapshot: RouteSnapshot | null,
  onlineOverrides?: Map<string, { status: 'rerouted' | 'blocked'; option: RouteOption | null }>
): DetourResolution {
  const leg = truck.activeLeg!;
  const onlineRes = onlineOverrides?.get(truck.id);
  if (onlineRes) {
    if (onlineRes.status === 'rerouted' && onlineRes.option) {
      return {
        isBlocked: false,
        rerouteOption: onlineRes.option,
        rerouteGeom: onlineRes.option.geometry,
        rerouteDurationSec: onlineRes.option.durationSec,
        rerouteVariantIndex: 88,
        backtrackNote: '',
      };
    }
    return {
      isBlocked: true,
      rerouteOption: null,
      rerouteGeom: leg.geometry,
      rerouteDurationSec: leg.totalDurationSec,
      rerouteVariantIndex: leg.variantIndex,
      backtrackNote: '',
    };
  }
  if (!snapshot) {
    return {
      isBlocked: true,
      rerouteOption: null,
      rerouteGeom: leg.geometry,
      rerouteDurationSec: leg.totalDurationSec,
      rerouteVariantIndex: leg.variantIndex,
      backtrackNote: '',
    };
  }
  const offlineRes = resolveOfflineFloodReroute({ truck, leg, activeFloods, snapshot });
  if (offlineRes.status === 'rerouted' && offlineRes.option) {
    const backtrackNote =
      !offlineRes.sharesCurrentRoad && offlineRes.backtrackPenaltySec > 0
        ? ` (backtrack +${Math.round(offlineRes.backtrackPenaltySec / 60)}m)`
        : '';
    return {
      isBlocked: false,
      rerouteOption: offlineRes.option,
      rerouteGeom: offlineRes.geometry,
      rerouteDurationSec: offlineRes.totalDurationSec,
      rerouteVariantIndex: offlineRes.variantIndex,
      backtrackNote,
    };
  }
  return {
    isBlocked: true,
    rerouteOption: null,
    rerouteGeom: leg.geometry,
    rerouteDurationSec: leg.totalDurationSec,
    rerouteVariantIndex: leg.variantIndex,
    backtrackNote: '',
  };
}

function markCutOffOrdersAfterFlood(
  orders: ReliefOrder[],
  prevState: SimulationState,
  snapshot: RouteSnapshot | null,
  activeFloods: ActiveFlood[],
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void
): void {
  for (const ord of orders) {
    const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if ((ord.status !== 'created' && ord.status !== 'partially_delivered') || unreserved <= 0)
      continue;
    const site = prevState.sites.find((s) => s.id === ord.siteId);
    if (!site) continue;
    const blockingName = findBlockingFloodNameForSite(
      site,
      prevState.suppliers,
      snapshot,
      activeFloods,
      prevState.weatherReadings
    );
    if (blockingName) {
      ord.status = 'blocked';
      ord.blockedReason = `cut off by ${blockingName}`;
      pushFeed(
        'dispatcher',
        'Dispatcher',
        `Order ${ord.id} (${ord.siteName}) marked blocked: ${ord.blockedReason}.`
      );
    }
  }
}

function rerouteAffectedTrucks(params: {
  trucks: Truck[];
  prevState: SimulationState;
  flood: ActiveFlood;
  activeFloods: ActiveFlood[];
  snapshot: RouteSnapshot | null;
  onlineOverrides?: Map<string, { status: 'rerouted' | 'blocked'; option: RouteOption | null }>;
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): { replanDelta: number; delayDeltaMin: number } {
  const {
    trucks,
    prevState,
    flood,
    activeFloods,
    snapshot,
    onlineOverrides,
    commanderQueue,
    geminiCache,
    pushFeed,
  } = params;
  let replanDelta = 0;
  let delayDeltaMin = 0;
  for (const truck of trucks) {
    if (
      (truck.status !== 'en_route_supplier' && truck.status !== 'en_route_site') ||
      !truck.activeLeg
    )
      continue;
    if (
      !evaluateRouteHazards(truck.activeLeg.geometry, [flood], prevState.weatherReadings)
        .intersectsFlood
    )
      continue;
    const origRemainingMin = Math.max(
      0.5,
      (truck.activeLeg.totalDurationSec - truck.activeLeg.elapsedSec) / 60
    );
    const detour = resolveTruckDetour(truck, activeFloods, snapshot, onlineOverrides);
    if (detour.isBlocked || !detour.rerouteOption) {
      enqueueBlockedTruck({
        truck,
        prevState,
        flood,
        origRemainingMin,
        commanderQueue,
        geminiCache,
        pushFeed,
      });
      continue;
    }
    const delta = handleDetourDecision({
      truck,
      detour,
      prevState,
      flood,
      activeFloods,
      origRemainingMin,
      commanderQueue,
      geminiCache,
      pushFeed,
    });
    replanDelta += delta.replanDelta;
    delayDeltaMin += delta.delayDeltaMin;
  }
  return { replanDelta, delayDeltaMin };
}

/** Injects an active flood polygon, reroutes or escalates affected trucks, and marks cut-off orders blocked. */
export function applyInjectedFlood(
  prevState: SimulationState,
  flood: ActiveFlood,
  snapshot: RouteSnapshot | null,
  onlineOverrides?: Map<string, { status: 'rerouted' | 'blocked'; option: RouteOption | null }>,
  geminiCache: GeminiCacheSnapshot | null = null
): SimulationState {
  const activeFloods = [...prevState.activeFloods, flood];
  const trucks = prevState.trucks.map(cloneTruck);
  const orders: ReliefOrder[] = prevState.orders.map((o) =>
    o.status === 'blocked'
      ? {
          ...o,
          status: o.fulfilledQuantity > 0 ? 'partially_delivered' : 'created',
          blockedReason: undefined,
        }
      : { ...o }
  );
  const commanderQueue = [...prevState.commanderQueue];
  const newFeed: AgentFeedEntry[] = [];
  const pushFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    newFeed.push({
      id: `feed_flood_${prevState.feed.length + newFeed.length + 1}_${Math.round(prevState.simTimeSec)}`,
      simTimeSec: prevState.simTimeSec,
      agent,
      agentLabel,
      message,
    });
  };
  pushFeed(
    'weather',
    'Weather & Hazard',
    `Flood polygon active: ${flood.name} (${flood.source}). Scanning all truck routes.`
  );
  const delta = rerouteAffectedTrucks({
    trucks,
    prevState,
    flood,
    activeFloods,
    snapshot,
    onlineOverrides,
    commanderQueue,
    geminiCache,
    pushFeed,
  });
  markCutOffOrdersAfterFlood(orders, prevState, snapshot, activeFloods, pushFeed);
  return {
    ...prevState,
    activeFloods,
    trucks,
    orders,
    commanderQueue,
    totalReplans: prevState.totalReplans + delta.replanDelta,
    floodDelayMinutes: Number((prevState.floodDelayMinutes + delta.delayDeltaMin).toFixed(1)),
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, FEED_MAX_ENTRIES),
  };
}
