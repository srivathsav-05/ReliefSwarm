import { MAX_MULTI_STOP_EXTRA, MULTI_STOP_MIN_UNITS } from '../../config/weights';
import type {
  ActiveFlood,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  WeatherHazardReading,
} from '../../types/domain';
import { computeSiteValue, computeTripCost } from '../cost';
import { hasCachedRoute, makePairKey } from '../routeLookup';
import type { AssignedTruckPlan } from './candidateEval';
import { selectSafeRouteOption } from './routing';

function evaluateExtraStopCandidate(params: {
  item: AssignedTruckPlan;
  orderIdx: number;
  ord: ReliefOrder;
  sites: ReliefSite[];
  scarcityCaps: Map<number, number>;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  nextSimTime: number;
}) {
  const {
    item,
    orderIdx,
    ord,
    sites,
    scarcityCaps,
    snapshot,
    activeFloods,
    weatherReadings,
    nextSimTime,
  } = params;
  const cap = scarcityCaps.get(orderIdx) ?? 0;
  const unreserved = Math.min(cap, ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity);
  const avail = item.supplier.stock[ord.item];
  if (
    unreserved < MULTI_STOP_MIN_UNITS ||
    avail < MULTI_STOP_MIN_UNITS ||
    !hasCachedRoute(snapshot, item.lastSiteId, ord.siteId)
  ) {
    return null;
  }
  const lastSite = sites.find((s) => s.id === item.lastSiteId);
  const nextSite = sites.find((s) => s.id === ord.siteId);
  if (!lastSite || !nextSite) return null;
  const leg = selectSafeRouteOption(
    snapshot,
    lastSite.id,
    nextSite.id,
    { lat: lastSite.lat, lng: lastSite.lng },
    { lat: nextSite.lat, lng: nextSite.lng },
    activeFloods,
    weatherReadings
  );
  if (!leg) return null;
  const etaMin = leg.option.durationSec / 60;
  const waitMin = Math.max(0, (nextSimTime - ord.createdAtSimSec) / 60);
  const sv = computeSiteValue(nextSite.tier, nextSite.vulnerable, ord.item, waitMin);
  const cost = computeTripCost(etaMin, leg.hazard.riskPenaltyMinutes, sv);
  const qty = Math.min(unreserved, item.remainingCap, avail);
  if (cost >= 0 || qty < MULTI_STOP_MIN_UNITS) return null;
  return { orderIdx, order: ord, site: nextSite, qty, etaMin: Number(etaMin.toFixed(1)), cost };
}

function findBestExtraStop(params: {
  item: AssignedTruckPlan;
  openOrderIndices: number[];
  claimedOrderIndices: Set<number>;
  orders: ReliefOrder[];
  sites: ReliefSite[];
  scarcityCaps: Map<number, number>;
  rejectedCooldowns: string[];
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  nextSimTime: number;
}) {
  const {
    item,
    openOrderIndices,
    claimedOrderIndices,
    orders,
    sites,
    scarcityCaps,
    rejectedCooldowns,
    snapshot,
    activeFloods,
    weatherReadings,
    nextSimTime,
  } = params;
  let bestExtra: ReturnType<typeof evaluateExtraStopCandidate> = null;
  for (const orderIdx of openOrderIndices) {
    if (claimedOrderIndices.has(orderIdx)) continue;
    const ord = orders[orderIdx];
    if (rejectedCooldowns.includes(`${item.truck.id}:${ord.id}`)) continue;
    const candidate = evaluateExtraStopCandidate({
      item,
      orderIdx,
      ord,
      sites,
      scarcityCaps,
      snapshot,
      activeFloods,
      weatherReadings,
      nextSimTime,
    });
    if (candidate && (!bestExtra || candidate.cost < bestExtra.cost)) {
      bestExtra = candidate;
    }
  }
  return bestExtra;
}

/** Appends profitable follow-on stops (>= MULTI_STOP_MIN_UNITS) to Round 1 truck plans. */
export function appendMultiStopExtras(params: {
  assignedTrucks: AssignedTruckPlan[];
  openOrderIndices: number[];
  claimedOrderIndices: Set<number>;
  orders: ReliefOrder[];
  sites: ReliefSite[];
  scarcityCaps: Map<number, number>;
  rejectedCooldowns: string[];
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  nextSimTime: number;
}): void {
  for (const item of params.assignedTrucks) {
    let guard = 0;
    while (item.remainingCap >= MULTI_STOP_MIN_UNITS && guard < MAX_MULTI_STOP_EXTRA) {
      guard += 1;
      const bestExtra = findBestExtraStop({ ...params, item });
      if (!bestExtra) break;
      item.supplier.stock[bestExtra.order.item] -= bestExtra.qty;
      item.supplier.reserved[bestExtra.order.item] += bestExtra.qty;
      bestExtra.order.reservedQuantity += bestExtra.qty;
      bestExtra.order.status =
        bestExtra.order.fulfilledQuantity > 0 ? 'partially_delivered' : 'reserved';
      bestExtra.order.assignedTruckId = item.truck.id;
      bestExtra.order.assignedSupplierId = item.supplier.id;
      if (bestExtra.order.reservedAtSimSec === null)
        bestExtra.order.reservedAtSimSec = params.nextSimTime;
      params.claimedOrderIndices.add(bestExtra.orderIdx);
      item.truck.stops.push({
        orderId: bestExtra.order.id,
        siteId: bestExtra.site.id,
        item: bestExtra.order.item,
        quantity: bestExtra.qty,
        routeKey: makePairKey(item.lastSiteId, bestExtra.site.id),
        etaMinutes: bestExtra.etaMin,
      });
      item.additionalStops.push({
        orderId: bestExtra.order.id,
        siteId: bestExtra.site.id,
        siteName: bestExtra.site.name,
        item: bestExtra.order.item,
        quantity: bestExtra.qty,
        etaMinutes: bestExtra.etaMin,
      });
      item.remainingCap -= bestExtra.qty;
      item.lastSiteId = bestExtra.site.id;
    }
  }
}
