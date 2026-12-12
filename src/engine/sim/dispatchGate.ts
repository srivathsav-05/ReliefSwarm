import { AUTONOMY_CONFIDENCE_THRESHOLD, COMMANDER_TIMEOUT_WALL_SEC } from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderRequest,
  DecisionAlternative,
  DecisionCard,
  GeminiCacheSnapshot,
  WeatherHazardReading,
} from '../../types/domain';
import { computeConfidence, computeDataFreshness } from '../cost';
import { getCachedOrTemplateWhy } from '../geminiClient';
import { makePairKey } from '../routeLookup';
import {
  evaluateTruckOrderOption,
  type AssignedTruckPlan,
  type CandidateTrip,
} from './candidateEval';

export { evaluateTruckOrderOption, type AssignedTruckPlan, type CandidateTrip };

function buildCommanderAdvisory(params: {
  truckName: string;
  crossesHighRiskZone: boolean;
  gpsDropoutActive: boolean;
  gpsAgeMin: number;
  dataFreshness: number;
  confidenceTotal: number;
  geminiCache: GeminiCacheSnapshot | null;
}): { reason: string; advisoryText: string } {
  const {
    truckName,
    crossesHighRiskZone,
    gpsDropoutActive,
    gpsAgeMin,
    dataFreshness,
    confidenceTotal,
    geminiCache,
  } = params;
  if (gpsDropoutActive) {
    return {
      reason: `GPS dropout on ${truckName} (stale ${gpsAgeMin.toFixed(1)}m)`,
      advisoryText: `${truckName} GPS telemetry has been silent for ${gpsAgeMin.toFixed(1)} min (dataFreshness ${dataFreshness.toFixed(2)}). Confirm dispatch or Reject to hold.`,
    };
  }
  if (crossesHighRiskZone) {
    return {
      reason: 'Route crosses high-risk rainfall zone',
      advisoryText:
        geminiCache?.advisories.high_risk ??
        'Route passes through heavy rainfall or near an active flood. Approve if urgent or Reject to hold truck.',
    };
  }
  return {
    reason: `Low confidence (${confidenceTotal.toFixed(2)} < 0.75)`,
    advisoryText:
      geminiCache?.advisories.low_confidence ??
      `Confidence ${confidenceTotal.toFixed(2)} due to close competing options or partial trip fill. Approve to release ${truckName}.`,
  };
}

function buildRerouteFields(rerouteCandidate: CandidateTrip | null) {
  return {
    rerouteOption: rerouteCandidate?.alt ?? null,
    rerouteGeometry: rerouteCandidate?.toSiteRoute.option.geometry,
    rerouteDurationSec: rerouteCandidate?.toSiteRoute.option.durationSec,
    rerouteVariantIndex: rerouteCandidate?.toSiteRoute.variantIndex,
    rerouteToSupplierGeometry: rerouteCandidate?.toSupplierRoute.option.geometry,
    rerouteToSupplierDurationSec: rerouteCandidate?.toSupplierRoute.option.durationSec,
    rerouteToSupplierVariantIndex: rerouteCandidate?.toSupplierRoute.variantIndex,
  };
}

function enqueueCommanderDispatch(params: {
  item: AssignedTruckPlan;
  chosenAlt: DecisionAlternative;
  unclaimedCandidates: CandidateTrip[];
  confidence: ReturnType<typeof computeConfidence>;
  dataFreshness: number;
  gpsDropoutActive: boolean;
  nextSimTime: number;
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const {
    item,
    chosenAlt,
    unclaimedCandidates,
    confidence,
    dataFreshness,
    gpsDropoutActive,
    nextSimTime,
    commanderQueue,
    geminiCache,
    emitAgentEvent,
  } = params;
  item.truck.status = 'holding';
  item.truck.resumeStatus = 'en_route_supplier';

  const rerouteCandidate =
    unclaimedCandidates.find(
      (c) =>
        c.alt.riskPenaltyMinutes < chosenAlt.riskPenaltyMinutes &&
        c.toSiteRoute.option.geometry.length > 0 &&
        c.toSupplierRoute.option.geometry.length > 0
    ) ?? null;
  const gpsAgeMin = Math.max(0, (nextSimTime - item.truck.lastGpsReportSimSec) / 60);
  const { reason, advisoryText } = buildCommanderAdvisory({
    truckName: item.truck.name,
    crossesHighRiskZone: item.primaryCandidate.crossesHighRiskZone,
    gpsDropoutActive,
    gpsAgeMin,
    dataFreshness,
    confidenceTotal: confidence.total,
    geminiCache,
  });
  const toSupRoute = item.primaryCandidate.toSupplierRoute;

  commanderQueue.push({
    id: `cmd_disp_${item.truck.id}_${Math.round(nextSimTime)}_${commanderQueue.length + 1}`,
    createdAtSimSec: nextSimTime,
    remainingWallSec: COMMANDER_TIMEOUT_WALL_SEC,
    truckId: item.truck.id,
    truckName: item.truck.name,
    reason,
    mode: 'dispatch',
    confidence,
    primaryOption: chosenAlt,
    ...buildRerouteFields(rerouteCandidate),
    primaryGeometry: item.primaryCandidate.toSiteRoute.option.geometry,
    primaryDurationSec: item.primaryCandidate.toSiteRoute.option.durationSec,
    primaryVariantIndex: item.primaryCandidate.toSiteRoute.variantIndex,
    toSupplierGeometry: toSupRoute.option.geometry,
    toSupplierDurationSec: toSupRoute.option.durationSec,
    toSupplierVariantIndex: toSupRoute.variantIndex,
    additionalStops: item.additionalStops,
    safestAction: item.primaryCandidate.crossesHighRiskZone
      ? rerouteCandidate
        ? 'reroute'
        : 'reject'
      : 'approve',
    advisoryText,
  });
  emitAgentEvent(
    'dispatcher',
    'Dispatcher',
    `Held ${item.truck.name} for Human Commander (${reason}, 20 s timer).`
  );
}

function applyAutonomousDispatch(params: {
  item: AssignedTruckPlan;
  chosenAlt: DecisionAlternative;
  rejected: DecisionAlternative[];
  confidence: ReturnType<typeof computeConfidence>;
  nextSimTime: number;
  geminiCache: GeminiCacheSnapshot | null;
  decisionCounter: number;
  newDecisions: DecisionCard[];
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): number {
  const {
    item,
    chosenAlt,
    rejected,
    confidence,
    nextSimTime,
    geminiCache,
    newDecisions,
    emitAgentEvent,
  } = params;
  const toSupRoute = item.primaryCandidate.toSupplierRoute;
  item.truck.status = 'en_route_supplier';
  item.truck.activeLeg = {
    kind: 'to_supplier',
    fromLabel: item.truck.currentLocationId === item.truck.id ? item.truck.name : 'Current site',
    toLabel: item.supplier.name,
    targetId: item.supplier.id,
    routeKey: makePairKey(item.truck.currentLocationId, item.supplier.id),
    variantIndex: toSupRoute.variantIndex,
    geometry: toSupRoute.option.geometry,
    totalDurationSec: toSupRoute.option.durationSec,
    elapsedSec: 0,
    etaMinutes: Number((toSupRoute.option.durationSec / 60).toFixed(1)),
  };
  const nextCounter = params.decisionCounter + 1;
  newDecisions.push({
    id: `dec_${nextCounter}`,
    simTimeSec: nextSimTime,
    truckId: item.truck.id,
    truckName: item.truck.name,
    chosen: chosenAlt,
    additionalStops: item.additionalStops.map((s) => ({
      siteName: s.siteName,
      item: s.item,
      quantity: s.quantity,
      etaMinutes: s.etaMinutes,
    })),
    alternatives: rejected,
    confidence,
    autonomous: true,
    whyText: getCachedOrTemplateWhy({
      truckName: item.truck.name,
      chosen: chosenAlt,
      rejected,
      additionalStopsCount: item.additionalStops.length,
      geminiCache,
    }),
  });
  emitAgentEvent(
    'dispatcher',
    'Dispatcher',
    `Dispatched ${item.truck.name} (ETA ${chosenAlt.etaMinutes.toFixed(1)} min, confidence ${confidence.total.toFixed(2)}) -> auto-approved.`
  );
  return nextCounter;
}

function emitTriageAndRouteFeed(
  item: AssignedTruckPlan,
  chosenAlt: DecisionAlternative,
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[],
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void
): void {
  emitAgentEvent(
    'triage',
    'Supply & Triage',
    `${item.truck.name} -> ${chosenAlt.siteName} (${chosenAlt.siteTier}, ${chosenAlt.quantity} ${chosenAlt.item} reserved at ${chosenAlt.supplierName}, siteValue ${chosenAlt.siteValue.toFixed(2)}).`
  );
  emitAgentEvent(
    'route',
    'Route Safety',
    item.primaryCandidate.crossesHighRiskZone
      ? `WARNING: ${item.truck.name} route passes through high-risk rainfall zone (risk penalty +${chosenAlt.riskPenaltyMinutes} min).`
      : activeFloods.length > 0 || weatherReadings.length > 0
        ? `Checked active floods and rainfall: ${item.truck.name} path clear, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
        : `No active hazards. Cached road route, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
  );
}

function evaluateDispatchConfidence(params: {
  item: AssignedTruckPlan;
  chosenAlt: DecisionAlternative;
  unclaimed: DecisionAlternative[];
  nextSimTime: number;
  lastWeatherPollSimSec: number;
}) {
  const { item, chosenAlt, unclaimed, nextSimTime, lastWeatherPollSimSec } = params;
  const plannedQty = item.primaryCandidate.plannedQty;
  const stockCertainty = plannedQty > 0 ? Math.min(1, chosenAlt.quantity / plannedQty) : 1;
  const dataFreshness = computeDataFreshness(
    nextSimTime,
    lastWeatherPollSimSec,
    item.truck.lastGpsReportSimSec
  );
  const gpsDropoutActive = nextSimTime < item.truck.gpsDropoutUntilSimSec;
  const confidence = computeConfidence({
    bestCost: chosenAlt.cost,
    secondBestCost: unclaimed.length > 0 ? unclaimed[0].cost : null,
    hazardClearance: item.primaryCandidate.hazardClearance,
    dataFreshness,
    stockCertainty,
  });
  return { dataFreshness, gpsDropoutActive, confidence };
}

/** Evaluates confidence, emits feed lines, and either dispatches or queues for Human Commander. */
export function finalizeTruckDispatch(params: {
  item: AssignedTruckPlan;
  claimedOrderIndices: Set<number>;
  nextSimTime: number;
  lastWeatherPollSimSec: number;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  decisionCounter: number;
  newDecisions: DecisionCard[];
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): { autonomousDelta: number; dispatchesDelta: number; decisionCounter: number } {
  const {
    item,
    claimedOrderIndices,
    nextSimTime,
    lastWeatherPollSimSec,
    activeFloods,
    weatherReadings,
    commanderQueue,
    geminiCache,
    newDecisions,
    emitAgentEvent,
  } = params;
  const chosenAlt = item.primaryCandidate.alt;
  const unclaimedCandidates = item.allOptions
    .filter((opt) => !claimedOrderIndices.has(opt.orderIndex))
    .slice(0, 3);
  const unclaimed = unclaimedCandidates.map((opt) => opt.alt);
  const rejected =
    unclaimed.length > 0
      ? unclaimed
      : item.allOptions
          .filter((opt) => opt.alt.orderId !== chosenAlt.orderId)
          .slice(0, 3)
          .map((opt) => opt.alt);
  const { dataFreshness, gpsDropoutActive, confidence } = evaluateDispatchConfidence({
    item,
    chosenAlt,
    unclaimed,
    nextSimTime,
    lastWeatherPollSimSec,
  });

  emitTriageAndRouteFeed(item, chosenAlt, activeFloods, weatherReadings, emitAgentEvent);

  if (
    gpsDropoutActive ||
    confidence.total < AUTONOMY_CONFIDENCE_THRESHOLD ||
    item.primaryCandidate.crossesHighRiskZone
  ) {
    enqueueCommanderDispatch({
      item,
      chosenAlt,
      unclaimedCandidates,
      confidence,
      dataFreshness,
      gpsDropoutActive,
      nextSimTime,
      commanderQueue,
      geminiCache,
      emitAgentEvent,
    });
    return { autonomousDelta: 0, dispatchesDelta: 0, decisionCounter: params.decisionCounter };
  }

  const nextCounter = applyAutonomousDispatch({
    item,
    chosenAlt,
    rejected,
    confidence,
    nextSimTime,
    geminiCache,
    decisionCounter: params.decisionCounter,
    newDecisions,
    emitAgentEvent,
  });
  return { autonomousDelta: 1, dispatchesDelta: 1, decisionCounter: nextCounter };
}
