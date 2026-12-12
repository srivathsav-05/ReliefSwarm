import { AUTONOMY_CONFIDENCE_THRESHOLD, COMMANDER_TIMEOUT_WALL_SEC } from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderRequest,
  DecisionAlternative,
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  SimulationState,
  Truck,
} from '../../types/domain';
import { computeConfidence, computeDataFreshness } from '../cost';
import { evaluateRouteHazards } from '../weather';

export interface DetourResolution {
  isBlocked: boolean;
  rerouteOption: RouteOption | null;
  rerouteGeom: LngLat[];
  rerouteDurationSec: number;
  rerouteVariantIndex: number;
  backtrackNote: string;
}

function buildFallbackAlt(
  truck: Truck,
  prevState: SimulationState,
  origRemainingMin: number,
  riskPenaltyMinutes: number,
  reasonTag: string
): DecisionAlternative {
  const leg = truck.activeLeg!;
  const targetSiteId = truck.stops[0]?.siteId ?? leg.targetId;
  const targetSite = prevState.sites.find((s) => s.id === targetSiteId);
  return {
    orderId: truck.stops[0]?.orderId ?? 'enroute',
    siteId: targetSiteId,
    siteName: targetSite?.name ?? leg.toLabel,
    siteTier: targetSite?.tier ?? 'Shelter',
    supplierId: truck.assignedSupplierId ?? 'enroute',
    supplierName: leg.fromLabel,
    item: truck.stops[0]?.item ?? 'Water',
    quantity: truck.stops[0]?.quantity ?? 0,
    etaMinutes: Number(origRemainingMin.toFixed(1)),
    riskPenaltyMinutes,
    siteValue: 0.5,
    cost: Number(origRemainingMin.toFixed(1)),
    reasonTag,
  };
}

/** Enqueues a truck whose active leg hits a flood with no safe detour. */
export function enqueueBlockedTruck(params: {
  truck: Truck;
  prevState: SimulationState;
  flood: ActiveFlood;
  origRemainingMin: number;
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const { truck, prevState, flood, origRemainingMin, commanderQueue, geminiCache, emitAgentEvent } =
    params;
  const leg = truck.activeLeg!;
  const routeLabel = `${leg.fromLabel} -> ${leg.toLabel}`;
  emitAgentEvent(
    'route',
    'Route Safety',
    `BLOCKED: ${truck.name} leg ${routeLabel} hits ${flood.name} with no safe cached detour. Escalating to Human Commander.`
  );
  if (truck.status !== 'holding') truck.resumeStatus = truck.status;
  truck.status = 'holding';
  const blockedAlt = buildFallbackAlt(
    truck,
    prevState,
    origRemainingMin,
    0,
    `Blocked by ${flood.name}`
  );
  const conf = computeConfidence({
    bestCost: blockedAlt.cost,
    secondBestCost: null,
    hazardClearance: 0,
    dataFreshness: computeDataFreshness(
      prevState.simTimeSec,
      prevState.lastWeatherPollSimSec,
      truck.lastGpsReportSimSec
    ),
    stockCertainty: 1,
  });
  commanderQueue.push({
    id: `cmd_reroute_${truck.id}_${Math.round(prevState.simTimeSec)}_${commanderQueue.length + 1}`,
    createdAtSimSec: prevState.simTimeSec,
    remainingWallSec: COMMANDER_TIMEOUT_WALL_SEC,
    truckId: truck.id,
    truckName: truck.name,
    reason: `Route ${routeLabel} blocked by ${flood.name}`,
    mode: 'reroute',
    confidence: conf,
    primaryOption: blockedAlt,
    rerouteOption: null,
    primaryGeometry: leg.geometry,
    primaryDurationSec: leg.totalDurationSec,
    primaryVariantIndex: leg.variantIndex,
    additionalStops: [],
    safestAction: 'reject',
    advisoryText:
      geminiCache?.advisories.high_risk ??
      `All cached routes for ${routeLabel} intersect ${flood.name}. Reject to hold safely without entering the flood zone.`,
  });
}

function escalateDetourToCommander(params: {
  truck: Truck;
  detour: DetourResolution;
  prevState: SimulationState;
  flood: ActiveFlood;
  origRemainingMin: number;
  deltaMin: number;
  riskPenaltyMinutes: number;
  detourConfidence: ReturnType<typeof computeConfidence>;
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const {
    truck,
    detour,
    prevState,
    flood,
    origRemainingMin,
    deltaMin,
    riskPenaltyMinutes,
    detourConfidence,
    commanderQueue,
    geminiCache,
    emitAgentEvent,
  } = params;
  const leg = truck.activeLeg!;
  if (truck.status !== 'holding') truck.resumeStatus = truck.status;
  truck.status = 'holding';
  const origAlt = buildFallbackAlt(truck, prevState, origRemainingMin, 30, 'Crosses flood');
  const detourAlt: DecisionAlternative = {
    ...origAlt,
    etaMinutes: Number((detour.rerouteDurationSec / 60).toFixed(1)),
    riskPenaltyMinutes,
    cost: Number((detour.rerouteDurationSec / 60 + riskPenaltyMinutes).toFixed(1)),
    reasonTag: 'Safe detour',
  };
  emitAgentEvent(
    'route',
    'Route Safety',
    `${truck.name} intersects ${flood.name}. Detour found (${deltaMin >= 0 ? '+' : ''}${deltaMin} min, confidence ${detourConfidence.total.toFixed(2)}) -> holding for Human Commander.`
  );
  commanderQueue.push({
    id: `cmd_reroute_${truck.id}_${Math.round(prevState.simTimeSec)}_${commanderQueue.length + 1}`,
    createdAtSimSec: prevState.simTimeSec,
    remainingWallSec: COMMANDER_TIMEOUT_WALL_SEC,
    truckId: truck.id,
    truckName: truck.name,
    reason: `${truck.name} detour around ${flood.name} needs confirmation`,
    mode: 'reroute',
    confidence: detourConfidence,
    primaryOption: origAlt,
    rerouteOption: detourAlt,
    rerouteGeometry: detour.rerouteGeom,
    rerouteDurationSec: detour.rerouteDurationSec,
    rerouteVariantIndex: detour.rerouteVariantIndex,
    primaryGeometry: leg.geometry,
    primaryDurationSec: leg.totalDurationSec,
    primaryVariantIndex: leg.variantIndex,
    additionalStops: [],
    safestAction: 'reroute',
    advisoryText:
      geminiCache?.advisories.high_risk ??
      `Detour avoids ${flood.name} with +${Math.max(0, deltaMin).toFixed(1)} min ETA delta. Choose Reroute for lowest hazard exposure.`,
  });
}

function evaluateDetourOption(
  detour: DetourResolution,
  activeFloods: ActiveFlood[],
  prevState: SimulationState,
  truck: Truck,
  origRemainingMin: number
) {
  const detourHazard = evaluateRouteHazards(
    detour.rerouteGeom,
    activeFloods,
    prevState.weatherReadings
  );
  const deltaMin = Number((detour.rerouteDurationSec / 60 - origRemainingMin).toFixed(1));
  const detourConfidence = computeConfidence({
    bestCost: detour.rerouteDurationSec / 60 + detourHazard.riskPenaltyMinutes,
    secondBestCost: origRemainingMin + 25,
    hazardClearance: detourHazard.hazardClearance,
    dataFreshness: computeDataFreshness(
      prevState.simTimeSec,
      prevState.lastWeatherPollSimSec,
      truck.lastGpsReportSimSec
    ),
    stockCertainty: 1,
  });
  return { detourHazard, deltaMin, detourConfidence };
}

/** Auto-applies a high-confidence detour or escalates it to Human Commander. */
export function handleDetourDecision(params: {
  truck: Truck;
  detour: DetourResolution;
  prevState: SimulationState;
  flood: ActiveFlood;
  activeFloods: ActiveFlood[];
  origRemainingMin: number;
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): { replanDelta: number; delayDeltaMin: number } {
  const {
    truck,
    detour,
    prevState,
    flood,
    activeFloods,
    origRemainingMin,
    commanderQueue,
    geminiCache,
    emitAgentEvent,
  } = params;
  const leg = truck.activeLeg!;
  const { detourHazard, deltaMin, detourConfidence } = evaluateDetourOption(
    detour,
    activeFloods,
    prevState,
    truck,
    origRemainingMin
  );

  if (
    !detourHazard.crossesHighRiskZone &&
    detourConfidence.total >= AUTONOMY_CONFIDENCE_THRESHOLD
  ) {
    truck.activeLeg = {
      ...leg,
      variantIndex: detour.rerouteVariantIndex,
      geometry: detour.rerouteGeom,
      totalDurationSec: detour.rerouteDurationSec,
      elapsedSec: 0,
      etaMinutes: Number((detour.rerouteDurationSec / 60).toFixed(1)),
    };
    emitAgentEvent(
      'route',
      'Route Safety',
      `Rerouted ${truck.name} around ${flood.name}${detour.backtrackNote}: ${deltaMin >= 0 ? '+' : ''}${deltaMin} min.`
    );
    emitAgentEvent(
      'dispatcher',
      'Dispatcher',
      `${truck.name} detour clear of flood (confidence ${detourConfidence.total.toFixed(2)}) -> auto-approved.`
    );
    return {
      replanDelta: 1,
      delayDeltaMin: Math.max(0, detour.rerouteDurationSec / 60 - origRemainingMin),
    };
  }

  escalateDetourToCommander({
    truck,
    detour,
    prevState,
    flood,
    origRemainingMin,
    deltaMin,
    riskPenaltyMinutes: detourHazard.riskPenaltyMinutes,
    detourConfidence,
    commanderQueue,
    geminiCache,
    emitAgentEvent,
  });
  return { replanDelta: 0, delayDeltaMin: 0 };
}
