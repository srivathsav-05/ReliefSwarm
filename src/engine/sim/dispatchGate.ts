import * as turf from '@turf/turf';
import {
  AUTONOMY_CONFIDENCE_THRESHOLD,
  COMMANDER_TIMEOUT_WALL_SEC,
  LOADING_DURATION_SIM_SEC,
} from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderRequest,
  DecisionAlternative,
  DecisionCard,
  GeminiCacheSnapshot,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  Truck,
  WeatherHazardReading,
} from '../../types/domain';
import {
  computeConfidence,
  computeDataFreshness,
  computeSiteValue,
  computeTripCost,
} from '../cost';
import { getCachedOrTemplateWhy } from '../geminiClient';
import { makePairKey } from '../routeLookup';
import { selectSafeRouteOption } from './routing';
import { findNodeCoords } from './state';

export interface CandidateTrip {
  truckIndex: number;
  orderIndex: number;
  supplier: RegionalSupplier;
  alt: DecisionAlternative;
  deliverableQty: number;
  plannedQty: number;
  toSupplierRoute: { option: RouteOption; variantIndex: number };
  toSiteRoute: { option: RouteOption; variantIndex: number };
  hazardClearance: number;
  crossesHighRiskZone: boolean;
}

/** Evaluates the lowest-cost safe (truck, supplier, order) trip option. */
export function evaluateTruckOrderOption(
  truck: Truck,
  order: ReliefOrder,
  site: ReliefSite,
  suppliers: RegionalSupplier[],
  simTimeSec: number,
  snapshot: RouteSnapshot | null,
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[],
  scarcityCap: number,
  rejectedCooldowns: string[]
): Omit<CandidateTrip, 'truckIndex' | 'orderIndex'> | null {
  if (rejectedCooldowns.includes(`${truck.id}:${order.id}`)) return null;
  const remainingNeed = order.quantity - order.fulfilledQuantity - order.reservedQuantity;
  if (remainingNeed <= 0 || scarcityCap <= 0) return null;

  const sitePt = turf.point([site.lng, site.lat]);
  for (const flood of activeFloods) {
    if (turf.booleanPointInPolygon(sitePt, turf.polygon([flood.polygon]))) return null;
  }

  const plannedQty = Math.min(remainingNeed, truck.capacity);
  const waitingMinutes = Math.max(0, (simTimeSec - order.createdAtSimSec) / 60);
  const siteValue = computeSiteValue(
    site.tier,
    site.vulnerable,
    order.item,
    waitingMinutes,
    site.severity ?? 1.0
  );
  const truckCoords = findNodeCoords(truck.currentLocationId, suppliers, [site], truck);
  let best: Omit<CandidateTrip, 'truckIndex' | 'orderIndex'> | null = null;

  for (const sup of suppliers) {
    const avail = sup.stock[order.item];
    if (avail <= 0) continue;
    const deliverableQty = Math.min(remainingNeed, scarcityCap, truck.capacity, avail);
    if (deliverableQty <= 0) continue;

    const legToSup = selectSafeRouteOption(
      snapshot,
      truck.currentLocationId,
      sup.id,
      truckCoords,
      { lat: sup.lat, lng: sup.lng },
      activeFloods,
      weatherReadings
    );
    if (!legToSup) continue;

    const legToSite = selectSafeRouteOption(
      snapshot,
      sup.id,
      site.id,
      { lat: sup.lat, lng: sup.lng },
      { lat: site.lat, lng: site.lng },
      activeFloods,
      weatherReadings
    );
    if (!legToSite) continue;

    const etaMinutes =
      (legToSup.option.durationSec + LOADING_DURATION_SIM_SEC + legToSite.option.durationSec) / 60;
    const riskPenaltyMinutes = Number(
      (legToSup.hazard.riskPenaltyMinutes + legToSite.hazard.riskPenaltyMinutes).toFixed(1)
    );
    const cost = computeTripCost(etaMinutes, riskPenaltyMinutes, siteValue);
    const hazardClearance = Math.min(
      legToSup.hazard.hazardClearance,
      legToSite.hazard.hazardClearance
    );
    const crossesHighRiskZone =
      legToSup.hazard.crossesHighRiskZone || legToSite.hazard.crossesHighRiskZone;

    const alt: DecisionAlternative = {
      orderId: order.id,
      siteId: site.id,
      siteName: site.name,
      siteTier: site.tier,
      supplierId: sup.id,
      supplierName: sup.name,
      item: order.item,
      quantity: deliverableQty,
      etaMinutes: Number(etaMinutes.toFixed(1)),
      riskPenaltyMinutes,
      siteValue: Number(siteValue.toFixed(3)),
      cost: Number(cost.toFixed(2)),
      reasonTag: crossesHighRiskZone ? `${site.tier} (high-risk weather)` : `${site.tier} priority`,
    };

    if (!best || alt.cost < best.alt.cost) {
      best = {
        supplier: sup,
        alt,
        deliverableQty,
        plannedQty,
        toSupplierRoute: { option: legToSup.option, variantIndex: legToSup.variantIndex },
        toSiteRoute: { option: legToSite.option, variantIndex: legToSite.variantIndex },
        hazardClearance,
        crossesHighRiskZone,
      };
    }
  }
  return best;
}

export interface AssignedTruckPlan {
  truck: Truck;
  supplier: RegionalSupplier;
  primaryCandidate: {
    orderIndex: number;
    alt: DecisionAlternative;
    plannedQty: number;
    toSupplierRoute: { option: RouteOption; variantIndex: number };
    toSiteRoute: { option: RouteOption; variantIndex: number };
    hazardClearance: number;
    crossesHighRiskZone: boolean;
  };
  allOptions: Array<{ orderIndex: number; alt: DecisionAlternative }>;
  remainingCap: number;
  lastSiteId: string;
  additionalStops: Array<{
    orderId: string;
    siteId: string;
    siteName: string;
    item: DecisionAlternative['item'];
    quantity: number;
    etaMinutes: number;
  }>;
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
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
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
    pushFeed,
  } = params;
  let { decisionCounter } = params;

  const chosenAlt = item.primaryCandidate.alt;
  const unclaimedAlternatives = item.allOptions
    .filter((opt) => !claimedOrderIndices.has(opt.orderIndex))
    .slice(0, 3)
    .map((opt) => opt.alt);
  const rejected =
    unclaimedAlternatives.length > 0
      ? unclaimedAlternatives
      : item.allOptions
          .filter((opt) => opt.alt.orderId !== chosenAlt.orderId)
          .slice(0, 3)
          .map((opt) => opt.alt);

  const secondBestCost = unclaimedAlternatives.length > 0 ? unclaimedAlternatives[0].cost : null;
  const plannedQty = item.primaryCandidate.plannedQty;
  const reservedQty = chosenAlt.quantity;
  const stockCertainty = plannedQty > 0 ? Math.min(1, reservedQty / plannedQty) : 1;

  const dataFreshness = computeDataFreshness(
    nextSimTime,
    lastWeatherPollSimSec,
    item.truck.lastGpsReportSimSec
  );
  const gpsDropoutActive = nextSimTime < item.truck.gpsDropoutUntilSimSec;

  const confidence = computeConfidence({
    bestCost: chosenAlt.cost,
    secondBestCost,
    hazardClearance: item.primaryCandidate.hazardClearance,
    dataFreshness,
    stockCertainty,
  });

  const needsCommander =
    gpsDropoutActive ||
    confidence.total < AUTONOMY_CONFIDENCE_THRESHOLD ||
    item.primaryCandidate.crossesHighRiskZone;

  const toSupRoute = item.primaryCandidate.toSupplierRoute;

  pushFeed(
    'triage',
    'Supply & Triage',
    `${item.truck.name} -> ${chosenAlt.siteName} (${chosenAlt.siteTier}, ${chosenAlt.quantity} ${chosenAlt.item} reserved at ${chosenAlt.supplierName}, siteValue ${chosenAlt.siteValue.toFixed(2)}).`
  );
  pushFeed(
    'route',
    'Route Safety',
    item.primaryCandidate.crossesHighRiskZone
      ? `WARNING: ${item.truck.name} route passes through high-risk rainfall zone (risk penalty +${chosenAlt.riskPenaltyMinutes} min).`
      : activeFloods.length > 0 || weatherReadings.length > 0
        ? `Checked active floods and rainfall: ${item.truck.name} path clear, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
        : `No active hazards. Cached road route, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
  );

  if (!needsCommander) {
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

    decisionCounter += 1;

    const whyText = getCachedOrTemplateWhy({
      truckName: item.truck.name,
      chosen: chosenAlt,
      rejected,
      additionalStopsCount: item.additionalStops.length,
      geminiCache,
    });

    newDecisions.push({
      id: `dec_${decisionCounter}`,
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
      whyText,
    });

    pushFeed(
      'dispatcher',
      'Dispatcher',
      `Dispatched ${item.truck.name} (ETA ${chosenAlt.etaMinutes.toFixed(1)} min, confidence ${confidence.total.toFixed(2)}) -> auto-approved.`
    );
    return { autonomousDelta: 1, dispatchesDelta: 1, decisionCounter };
  }

  item.truck.status = 'holding';
  item.truck.resumeStatus = 'en_route_supplier';

  const rerouteAlt =
    unclaimedAlternatives.find((a) => a.riskPenaltyMinutes < chosenAlt.riskPenaltyMinutes) ?? null;
  const gpsAgeMin = Math.max(0, (nextSimTime - item.truck.lastGpsReportSimSec) / 60);
  const reason = gpsDropoutActive
    ? `GPS dropout on ${item.truck.name} (stale ${gpsAgeMin.toFixed(1)}m)`
    : item.primaryCandidate.crossesHighRiskZone
      ? 'Route crosses high-risk rainfall zone'
      : `Low confidence (${confidence.total.toFixed(2)} < 0.75)`;

  const advisoryText = gpsDropoutActive
    ? `${item.truck.name} GPS telemetry has been silent for ${gpsAgeMin.toFixed(1)} min (dataFreshness ${dataFreshness.toFixed(2)}). Confirm dispatch or Reject to hold.`
    : item.primaryCandidate.crossesHighRiskZone
      ? (geminiCache?.advisories.high_risk ??
        'Route passes through heavy rainfall or near an active flood. Approve if urgent or Reject to hold truck.')
      : (geminiCache?.advisories.low_confidence ??
        `Confidence ${confidence.total.toFixed(2)} due to close competing options or partial trip fill. Approve to release ${item.truck.name}.`);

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
    rerouteOption: rerouteAlt,
    primaryGeometry: item.primaryCandidate.toSiteRoute.option.geometry,
    primaryDurationSec: item.primaryCandidate.toSiteRoute.option.durationSec,
    primaryVariantIndex: item.primaryCandidate.toSiteRoute.variantIndex,
    toSupplierGeometry: toSupRoute.option.geometry,
    toSupplierDurationSec: toSupRoute.option.durationSec,
    toSupplierVariantIndex: toSupRoute.variantIndex,
    additionalStops: item.additionalStops,
    safestAction: item.primaryCandidate.crossesHighRiskZone
      ? rerouteAlt
        ? 'reroute'
        : 'reject'
      : 'approve',
    advisoryText,
  });

  pushFeed(
    'dispatcher',
    'Dispatcher',
    `Held ${item.truck.name} for Human Commander (${reason}, 20 s timer).`
  );
  return { autonomousDelta: 0, dispatchesDelta: 0, decisionCounter };
}
