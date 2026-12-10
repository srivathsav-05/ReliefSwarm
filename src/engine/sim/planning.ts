import { MAX_MULTI_STOP_EXTRA, MULTI_STOP_MIN_UNITS } from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderRequest,
  DecisionCard,
  GeminiCacheSnapshot,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  Truck,
  WeatherHazardReading,
} from '../../types/domain';
import { computeSiteValue, computeTripCost } from '../cost';
import { solveHungarian } from '../hungarian';
import { hasCachedRoute, makePairKey } from '../routeLookup';
import {
  evaluateTruckOrderOption,
  finalizeTruckDispatch,
  type AssignedTruckPlan,
  type CandidateTrip,
} from './dispatchGate';
import { findBlockingFloodNameForSite, selectSafeRouteOption } from './routing';
import { computeScarcityOrderCaps } from './scarcity';
import { totalCargo } from './state';

/** Marks any open orders whose sites are cut off from all suppliers as blocked. */
export function markBlockedOrders(params: {
  orders: ReliefOrder[];
  sites: ReliefSite[];
  suppliers: RegionalSupplier[];
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const { orders, sites, suppliers, snapshot, activeFloods, weatherReadings, pushFeed } = params;
  if (activeFloods.length === 0) return;
  for (const ord of orders) {
    const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if ((ord.status === 'created' || ord.status === 'partially_delivered') && unreserved > 0) {
      const site = sites.find((s) => s.id === ord.siteId);
      if (!site) continue;
      const blockingName = findBlockingFloodNameForSite(
        site,
        suppliers,
        snapshot,
        activeFloods,
        weatherReadings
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
}

/** Builds Hungarian Round 1 + multi-stop Round 2+ truck assignment plans without dispatching yet. */
export function buildAssignedTruckPlans(params: {
  trucks: Truck[];
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  rejectedCooldowns: string[];
}): { assignedPlans: AssignedTruckPlan[]; claimedOrderIndices: Set<number> } {
  const {
    trucks,
    suppliers,
    sites,
    orders,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
    rejectedCooldowns,
  } = params;

  const idleTruckIndices: number[] = [];
  trucks.forEach((t, idx) => {
    if (t.status === 'idle' && totalCargo(t.cargo) === 0) idleTruckIndices.push(idx);
  });
  const openOrderIndices: number[] = [];
  orders.forEach((o, idx) => {
    const unreserved = o.quantity - o.fulfilledQuantity - o.reservedQuantity;
    if (
      (o.status === 'created' ||
        o.status === 'partially_delivered' ||
        o.status === 'reserved' ||
        o.status === 'picked_up') &&
      unreserved > 0
    ) {
      openOrderIndices.push(idx);
    }
  });
  if (idleTruckIndices.length === 0 || openOrderIndices.length === 0) {
    return { assignedPlans: [], claimedOrderIndices: new Set<number>() };
  }

  const scarcityCaps = computeScarcityOrderCaps(
    orders,
    openOrderIndices,
    sites,
    suppliers,
    nextSimTime
  );
  const candidateLookup = new Map<string, CandidateTrip>();
  const costMatrix: number[][] = [];
  const truckAllOptions = new Map<number, CandidateTrip[]>();

  for (let r = 0; r < idleTruckIndices.length; r += 1) {
    const truckIdx = idleTruckIndices[r];
    const truck = trucks[truckIdx];
    const rowCosts: number[] = [];
    const rowOptions: CandidateTrip[] = [];
    for (let c = 0; c < openOrderIndices.length; c += 1) {
      const orderIdx = openOrderIndices[c];
      const order = orders[orderIdx];
      const site = sites.find((s) => s.id === order.siteId);
      if (!site) {
        rowCosts.push(Infinity);
        continue;
      }
      const cap = scarcityCaps.get(orderIdx) ?? 0;
      const evalResult = evaluateTruckOrderOption(
        truck,
        order,
        site,
        suppliers,
        nextSimTime,
        snapshot,
        activeFloods,
        weatherReadings,
        cap,
        rejectedCooldowns
      );
      if (!evalResult) {
        rowCosts.push(Infinity);
        continue;
      }
      const candidate: CandidateTrip = {
        truckIndex: truckIdx,
        orderIndex: orderIdx,
        ...evalResult,
      };
      candidateLookup.set(`${r}:${c}`, candidate);
      rowOptions.push(candidate);
      rowCosts.push(evalResult.alt.cost);
    }
    rowOptions.sort((a, b) => a.alt.cost - b.alt.cost);
    truckAllOptions.set(r, rowOptions);
    costMatrix.push(rowCosts);
  }

  const matched = solveHungarian(costMatrix);
  const claimedOrderIndices = new Set<number>();
  const assignedTrucks: AssignedTruckPlan[] = [];

  for (const m of matched) {
    const candidate = candidateLookup.get(`${m.row}:${m.col}`);
    if (!candidate) continue;
    const truck = trucks[candidate.truckIndex];
    const order = orders[candidate.orderIndex];
    const sup = candidate.supplier;
    const avail = sup.stock[order.item];
    const cap = scarcityCaps.get(candidate.orderIndex) ?? order.quantity;
    const reserveQty = Math.min(
      order.quantity - order.fulfilledQuantity - order.reservedQuantity,
      cap,
      truck.capacity,
      avail
    );
    if (reserveQty <= 0) continue;

    sup.stock[order.item] -= reserveQty;
    sup.reserved[order.item] += reserveQty;
    order.reservedQuantity += reserveQty;
    order.status = order.fulfilledQuantity === 0 ? 'reserved' : 'partially_delivered';
    order.assignedTruckId = truck.id;
    order.assignedSupplierId = sup.id;
    if (order.reservedAtSimSec === null) order.reservedAtSimSec = nextSimTime;
    claimedOrderIndices.add(candidate.orderIndex);

    const site = sites.find((s) => s.id === order.siteId)!;
    truck.assignedSupplierId = sup.id;
    truck.stops = [
      {
        orderId: order.id,
        siteId: site.id,
        item: order.item,
        quantity: reserveQty,
        routeKey: makePairKey(sup.id, site.id),
        etaMinutes: Number((candidate.toSiteRoute.option.durationSec / 60).toFixed(1)),
      },
    ];
    assignedTrucks.push({
      truck,
      supplier: sup,
      primaryCandidate: candidate,
      allOptions: truckAllOptions.get(m.row) ?? [],
      remainingCap: truck.capacity - reserveQty,
      lastSiteId: site.id,
      additionalStops: [],
    });
  }

  for (const item of assignedTrucks) {
    let guard = 0;
    while (item.remainingCap >= MULTI_STOP_MIN_UNITS && guard < MAX_MULTI_STOP_EXTRA) {
      guard += 1;
      let bestExtra: {
        orderIdx: number;
        order: ReliefOrder;
        site: ReliefSite;
        qty: number;
        etaMin: number;
        cost: number;
      } | null = null;
      for (const orderIdx of openOrderIndices) {
        if (claimedOrderIndices.has(orderIdx)) continue;
        const ord = orders[orderIdx];
        if (rejectedCooldowns.includes(`${item.truck.id}:${ord.id}`)) continue;
        const cap = scarcityCaps.get(orderIdx) ?? 0;
        const unreserved = Math.min(
          cap,
          ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity
        );
        const avail = item.supplier.stock[ord.item];
        if (
          unreserved < MULTI_STOP_MIN_UNITS ||
          avail < MULTI_STOP_MIN_UNITS ||
          !hasCachedRoute(snapshot, item.lastSiteId, ord.siteId)
        ) {
          continue;
        }
        const lastSite = sites.find((s) => s.id === item.lastSiteId);
        const nextSite = sites.find((s) => s.id === ord.siteId);
        if (!lastSite || !nextSite) continue;
        const leg = selectSafeRouteOption(
          snapshot,
          lastSite.id,
          nextSite.id,
          { lat: lastSite.lat, lng: lastSite.lng },
          { lat: nextSite.lat, lng: nextSite.lng },
          activeFloods,
          weatherReadings
        );
        if (!leg) continue;
        const etaMin = leg.option.durationSec / 60;
        const waitMin = Math.max(0, (nextSimTime - ord.createdAtSimSec) / 60);
        const sv = computeSiteValue(nextSite.tier, nextSite.vulnerable, ord.item, waitMin);
        const incrementalCost = computeTripCost(etaMin, leg.hazard.riskPenaltyMinutes, sv);
        if (incrementalCost < 0 && (!bestExtra || incrementalCost < bestExtra.cost)) {
          const qty = Math.min(unreserved, item.remainingCap, avail);
          if (qty >= MULTI_STOP_MIN_UNITS) {
            bestExtra = {
              orderIdx,
              order: ord,
              site: nextSite,
              qty,
              etaMin: Number(etaMin.toFixed(1)),
              cost: incrementalCost,
            };
          }
        }
      }
      if (!bestExtra) break;

      item.supplier.stock[bestExtra.order.item] -= bestExtra.qty;
      item.supplier.reserved[bestExtra.order.item] += bestExtra.qty;
      bestExtra.order.reservedQuantity += bestExtra.qty;
      bestExtra.order.status =
        bestExtra.order.fulfilledQuantity > 0 ? 'partially_delivered' : 'reserved';
      bestExtra.order.assignedTruckId = item.truck.id;
      bestExtra.order.assignedSupplierId = item.supplier.id;
      if (bestExtra.order.reservedAtSimSec === null) bestExtra.order.reservedAtSimSec = nextSimTime;
      claimedOrderIndices.add(bestExtra.orderIdx);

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

  return { assignedPlans: assignedTrucks, claimedOrderIndices };
}

/** Runs scarcity caps, Hungarian Round 1, multi-stop Round 2+, and Human Commander gating. */
export function planIdleTruckDispatches(params: {
  trucks: Truck[];
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  nextSimTime: number;
  lastWeatherPollSimSec: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  rejectedCooldowns: string[];
  commanderQueue: CommanderRequest[];
  geminiCache: GeminiCacheSnapshot | null;
  decisionCounterStart: number;
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): { newDecisions: DecisionCard[]; autonomousDelta: number; dispatchesDelta: number } {
  const { assignedPlans, claimedOrderIndices } = buildAssignedTruckPlans(params);
  const newDecisions: DecisionCard[] = [];
  let decisionCounter = params.decisionCounterStart;
  let autonomousDelta = 0;
  let dispatchesDelta = 0;

  for (const item of assignedPlans) {
    const res = finalizeTruckDispatch({
      item,
      claimedOrderIndices,
      nextSimTime: params.nextSimTime,
      lastWeatherPollSimSec: params.lastWeatherPollSimSec,
      activeFloods: params.activeFloods,
      weatherReadings: params.weatherReadings,
      commanderQueue: params.commanderQueue,
      geminiCache: params.geminiCache,
      decisionCounter,
      newDecisions,
      pushFeed: params.pushFeed,
    });
    autonomousDelta += res.autonomousDelta;
    dispatchesDelta += res.dispatchesDelta;
    decisionCounter = res.decisionCounter;
  }

  return { newDecisions, autonomousDelta, dispatchesDelta };
}
