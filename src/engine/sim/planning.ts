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
import { formatOrderLabel } from '../../ui/labels';
import { solveHungarian } from '../hungarian';
import { makePairKey } from '../routeLookup';
import {
  evaluateTruckOrderOption,
  finalizeTruckDispatch,
  type AssignedTruckPlan,
  type CandidateTrip,
} from './dispatchGate';
import { appendMultiStopExtras } from './multiStop';
import { findBlockingFloodNameForSite } from './routing';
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
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const { orders, sites, suppliers, snapshot, activeFloods, weatherReadings, emitAgentEvent } =
    params;
  if (activeFloods.length === 0) return;
  const siteById = new Map(sites.map((s) => [s.id, s]));
  for (const ord of orders) {
    const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if ((ord.status === 'created' || ord.status === 'partially_delivered') && unreserved > 0) {
      const site = siteById.get(ord.siteId);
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
        emitAgentEvent(
          'route',
          'Route Safety',
          `${formatOrderLabel(ord.id)} (${ord.siteName}) marked blocked: ${ord.blockedReason}.`
        );
      }
    }
  }
}

function buildHungarianInputs(params: {
  idleTruckIndices: number[];
  openOrderIndices: number[];
  trucks: Truck[];
  orders: ReliefOrder[];
  sites: ReliefSite[];
  suppliers: RegionalSupplier[];
  scarcityCaps: Map<number, number>;
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  rejectedCooldowns: string[];
}) {
  const {
    idleTruckIndices,
    openOrderIndices,
    trucks,
    orders,
    sites,
    suppliers,
    scarcityCaps,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
    rejectedCooldowns,
  } = params;
  const candidateLookup = new Map<string, CandidateTrip>();
  const costMatrix: number[][] = [];
  const truckAllOptions = new Map<number, CandidateTrip[]>();
  const siteById = new Map(sites.map((s) => [s.id, s]));

  for (let r = 0; r < idleTruckIndices.length; r += 1) {
    const truckIdx = idleTruckIndices[r];
    const rowCosts: number[] = [];
    const rowOptions: CandidateTrip[] = [];
    for (let c = 0; c < openOrderIndices.length; c += 1) {
      const orderIdx = openOrderIndices[c];
      const order = orders[orderIdx];
      const site = siteById.get(order.siteId);
      const evalResult = site
        ? evaluateTruckOrderOption(
            trucks[truckIdx],
            order,
            site,
            suppliers,
            nextSimTime,
            snapshot,
            activeFloods,
            weatherReadings,
            scarcityCaps.get(orderIdx) ?? 0,
            rejectedCooldowns
          )
        : null;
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
  return { candidateLookup, costMatrix, truckAllOptions };
}

function reserveMatchedRound1Plans(params: {
  matched: Array<{ row: number; col: number }>;
  candidateLookup: Map<string, CandidateTrip>;
  truckAllOptions: Map<number, CandidateTrip[]>;
  trucks: Truck[];
  orders: ReliefOrder[];
  sites: ReliefSite[];
  scarcityCaps: Map<number, number>;
  nextSimTime: number;
}) {
  const {
    matched,
    candidateLookup,
    truckAllOptions,
    trucks,
    orders,
    sites,
    scarcityCaps,
    nextSimTime,
  } = params;
  const claimedOrderIndices = new Set<number>();
  const assignedTrucks: AssignedTruckPlan[] = [];
  const siteById = new Map(sites.map((s) => [s.id, s]));
  for (const m of matched) {
    const candidate = candidateLookup.get(`${m.row}:${m.col}`);
    if (!candidate) continue;
    const truck = trucks[candidate.truckIndex];
    const order = orders[candidate.orderIndex];
    const site = siteById.get(order.siteId);
    if (!site) continue;
    const sup = candidate.supplier;
    const cap = scarcityCaps.get(candidate.orderIndex) ?? order.quantity;
    const reserveQty = Math.min(
      order.quantity - order.fulfilledQuantity - order.reservedQuantity,
      cap,
      truck.capacity,
      sup.stock[order.item]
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
  return { assignedTrucks, claimedOrderIndices };
}

function collectIdleTruckAndOpenOrderIndices(trucks: Truck[], orders: ReliefOrder[]) {
  const idleTruckIndices: number[] = [];
  trucks.forEach((t, idx) => {
    if (t.status === 'idle' && totalCargo(t.cargo) === 0) idleTruckIndices.push(idx);
  });
  const openOrderIndices: number[] = [];
  orders.forEach((o, idx) => {
    if (o.orderKind === 'supplier_transfer') return;
    const unreserved = o.quantity - o.fulfilledQuantity - o.reservedQuantity;
    const isOpen =
      o.status === 'created' ||
      o.status === 'partially_delivered' ||
      o.status === 'reserved' ||
      o.status === 'picked_up';
    if (isOpen && unreserved > 0) openOrderIndices.push(idx);
  });
  return { idleTruckIndices, openOrderIndices };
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
  const { idleTruckIndices, openOrderIndices } = collectIdleTruckAndOpenOrderIndices(
    trucks,
    orders
  );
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
  const { candidateLookup, costMatrix, truckAllOptions } = buildHungarianInputs({
    idleTruckIndices,
    openOrderIndices,
    trucks,
    orders,
    sites,
    suppliers,
    scarcityCaps,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
    rejectedCooldowns,
  });
  const { assignedTrucks, claimedOrderIndices } = reserveMatchedRound1Plans({
    matched: solveHungarian(costMatrix),
    candidateLookup,
    truckAllOptions,
    trucks,
    orders,
    sites,
    scarcityCaps,
    nextSimTime,
  });
  appendMultiStopExtras({
    assignedTrucks,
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
  });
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
  emitAgentEvent: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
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
      emitAgentEvent: params.emitAgentEvent,
    });
    autonomousDelta += res.autonomousDelta;
    dispatchesDelta += res.dispatchesDelta;
    decisionCounter = res.decisionCounter;
  }
  return { newDecisions, autonomousDelta, dispatchesDelta };
}
