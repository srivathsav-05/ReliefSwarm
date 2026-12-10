import * as turf from '@turf/turf';
import { LOADING_DURATION_SIM_SEC } from '../../config/weights';
import type {
  ActiveFlood,
  DecisionAlternative,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  Truck,
  WeatherHazardReading,
} from '../../types/domain';
import { computeSiteValue, computeTripCost } from '../cost';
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

function selectLegPair(params: {
  snapshot: RouteSnapshot | null;
  truck: Truck;
  sup: RegionalSupplier;
  site: ReliefSite;
  truckCoords: { lat: number; lng: number };
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
}) {
  const { snapshot, truck, sup, site, truckCoords, activeFloods, weatherReadings } = params;
  const legToSup = selectSafeRouteOption(
    snapshot,
    truck.currentLocationId,
    sup.id,
    truckCoords,
    { lat: sup.lat, lng: sup.lng },
    activeFloods,
    weatherReadings
  );
  if (!legToSup) return null;
  const legToSite = selectSafeRouteOption(
    snapshot,
    sup.id,
    site.id,
    { lat: sup.lat, lng: sup.lng },
    { lat: site.lat, lng: site.lng },
    activeFloods,
    weatherReadings
  );
  return legToSite ? { legToSup, legToSite } : null;
}

function evaluateSupplierPairOption(params: {
  truck: Truck;
  order: ReliefOrder;
  site: ReliefSite;
  sup: RegionalSupplier;
  truckCoords: { lat: number; lng: number };
  remainingNeed: number;
  plannedQty: number;
  scarcityCap: number;
  siteValue: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
}): Omit<CandidateTrip, 'truckIndex' | 'orderIndex'> | null {
  const {
    truck,
    order,
    site,
    sup,
    truckCoords,
    remainingNeed,
    plannedQty,
    scarcityCap,
    siteValue,
    snapshot,
    activeFloods,
    weatherReadings,
  } = params;
  const avail = sup.stock[order.item];
  const deliverableQty = Math.min(remainingNeed, scarcityCap, truck.capacity, avail);
  if (avail <= 0 || deliverableQty <= 0) return null;
  const legs = selectLegPair({
    snapshot,
    truck,
    sup,
    site,
    truckCoords,
    activeFloods,
    weatherReadings,
  });
  if (!legs) return null;
  const { legToSup, legToSite } = legs;

  const etaMinutes =
    (legToSup.option.durationSec + LOADING_DURATION_SIM_SEC + legToSite.option.durationSec) / 60;
  const riskPenaltyMinutes = Number(
    (legToSup.hazard.riskPenaltyMinutes + legToSite.hazard.riskPenaltyMinutes).toFixed(1)
  );
  const cost = computeTripCost(etaMinutes, riskPenaltyMinutes, siteValue);
  const crossesHighRiskZone =
    legToSup.hazard.crossesHighRiskZone || legToSite.hazard.crossesHighRiskZone;

  return {
    supplier: sup,
    alt: {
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
    },
    deliverableQty,
    plannedQty,
    toSupplierRoute: { option: legToSup.option, variantIndex: legToSup.variantIndex },
    toSiteRoute: { option: legToSite.option, variantIndex: legToSite.variantIndex },
    hazardClearance: Math.min(legToSup.hazard.hazardClearance, legToSite.hazard.hazardClearance),
    crossesHighRiskZone,
  };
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
  if (activeFloods.some((f) => turf.booleanPointInPolygon(sitePt, turf.polygon([f.polygon])))) {
    return null;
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
    const cand = evaluateSupplierPairOption({
      truck,
      order,
      site,
      sup,
      truckCoords,
      remainingNeed,
      plannedQty,
      scarcityCap,
      siteValue,
      snapshot,
      activeFloods,
      weatherReadings,
    });
    if (cand && (!best || cand.alt.cost < best.alt.cost)) best = cand;
  }
  return best;
}
