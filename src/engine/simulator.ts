import * as turf from '@turf/turf';
import {
  AUTONOMY_CONFIDENCE_THRESHOLD,
  GPS_DROPOUT_DURATION_SIM_SEC,
  GPS_REPORT_INTERVAL_SIM_SEC,
  LOADING_DURATION_SIM_SEC,
  WEATHER_POLL_INTERVAL_SIM_SEC,
} from '../config/weights';
import {
  INITIAL_SITES,
  INITIAL_SUPPLIERS,
  INITIAL_TRUCKS,
  SCENARIO_REQUESTS,
} from '../data/vijayawada';
import type {
  ActiveFlood,
  AgentFeedEntry,
  CommanderResolution,
  DecisionAlternative,
  DecisionCard,
  GeminiCacheSnapshot,
  GeminiParsedOrder,
  LngLat,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
  ScenarioRequest,
  SimulationState,
  StockMap,
  Truck,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../types/domain';
import { SUPPLY_ITEMS } from '../types/domain';
import { computeConfidence, computeDataFreshness, computeSiteValue, computeTripCost } from './cost';
import { resolveOfflineFloodReroute } from './floodReroute';
import { getCachedOrTemplateWhy } from './geminiClient';
import { solveHungarian } from './hungarian';
import {
  getRouteOption,
  hasCachedRoute,
  interpolateAlongGeometry,
  makePairKey,
} from './routeLookup';
import {
  evaluateRouteHazards,
  getWeatherReadingsAtSimTime,
  type RouteHazardAssessment,
} from './weather';

function cloneStock(stock: StockMap): StockMap {
  return { ...stock };
}

function cloneSupplier(sup: RegionalSupplier): RegionalSupplier {
  return {
    ...sup,
    stock: cloneStock(sup.stock),
    reserved: cloneStock(sup.reserved),
    initialStock: cloneStock(sup.initialStock),
  };
}

function cloneSite(site: ReliefSite): ReliefSite {
  return {
    ...site,
    needs: cloneStock(site.needs),
    delivered: cloneStock(site.delivered),
  };
}

function cloneTruck(truck: Truck): Truck {
  return {
    ...truck,
    cargo: cloneStock(truck.cargo),
    stops: truck.stops.map((s) => ({ ...s })),
    activeLeg: truck.activeLeg
      ? {
          ...truck.activeLeg,
          geometry: truck.activeLeg.geometry.map((pt) => [pt[0], pt[1]]),
        }
      : null,
  };
}

export function formatSimTime(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createInitialSimulationState(scenario?: ScenarioPack): SimulationState {
  return {
    runState: 'idle',
    simTimeSec: 0,
    speedMultiplier: 1,
    suppliers: (scenario ? scenario.suppliers : INITIAL_SUPPLIERS).map(cloneSupplier),
    sites: (scenario ? scenario.sites : INITIAL_SITES).map(cloneSite),
    trucks: (scenario ? scenario.trucks : INITIAL_TRUCKS).map(cloneTruck),
    orders: [],
    triggeredRequestIds: [],
    decisions: [],
    feed: [],
    activeFloods: [],
    commanderQueue: [],
    rejectedCooldowns: [],
    weatherReadings: [],
    weatherSourceLabel: scenario
      ? scenario.weather.source
      : 'Rainfall: Open-Meteo archive, 31 Aug - 2 Sep 2024',
    lastWeatherPollSimSec: 0,
    lastUpdateSimSec: 0,
    autonomousDispatches: 0,
    totalDispatches: 0,
    totalReplans: 0,
    floodDelayMinutes: 0,
    trucksCaughtInFlood: 0,
  };
}

function totalCargo(cargo: StockMap): number {
  return cargo.Water + cargo.Medkits + cargo.Food + cargo.Blankets;
}

function findNodeCoords(
  nodeId: string,
  suppliers: RegionalSupplier[],
  sites: ReliefSite[],
  truck: Truck
): { lat: number; lng: number } {
  const sup = suppliers.find((s) => s.id === nodeId);
  if (sup) return { lat: sup.lat, lng: sup.lng };
  const site = sites.find((s) => s.id === nodeId);
  if (site) return { lat: site.lat, lng: site.lng };
  return { lat: truck.lat, lng: truck.lng };
}

// Returns the lowest-cost flood-free route option between two nodes.
// Any route that intersects an ACTIVE flood polygon is infeasible (returns null).
function selectSafeRouteOption(
  snapshot: RouteSnapshot | null,
  fromId: string,
  toId: string,
  fromCoords: { lat: number; lng: number },
  toCoords: { lat: number; lng: number },
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
): {
  option: RouteOption;
  variantIndex: number;
  hazard: RouteHazardAssessment;
} | null {
  const key = makePairKey(fromId, toId);
  const candidates: Array<{ option: RouteOption; variantIndex: number }> = [];

  if (snapshot) {
    for (const flood of activeFloods) {
      if (flood.source === 'saved' && flood.shapeId) {
        const fv = snapshot.floodVariants?.[flood.shapeId]?.[key];
        if (fv && fv !== 'blocked') {
          candidates.push({ option: fv, variantIndex: 99 });
        }
      }
    }
    const baseOpts = snapshot.pairs[key] ?? [];
    baseOpts.forEach((opt, idx) => candidates.push({ option: opt, variantIndex: idx }));
  } else {
    const fallback = getRouteOption(null, fromId, toId, fromCoords, toCoords, 0);
    candidates.push({ option: fallback.option, variantIndex: 0 });
  }

  let best: {
    option: RouteOption;
    variantIndex: number;
    hazard: RouteHazardAssessment;
  } | null = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    const h = evaluateRouteHazards(c.option.geometry, activeFloods, weatherReadings);
    // Active flood intersection is strictly infeasible (cost = Infinity)
    if (h.intersectsFlood) continue;

    const score = h.riskPenaltyMinutes + c.option.durationSec / 60;
    if (score < bestScore) {
      bestScore = score;
      best = { option: c.option, variantIndex: c.variantIndex, hazard: h };
    }
  }

  return best;
}

function findBlockingFloodNameForSite(
  site: ReliefSite,
  suppliers: RegionalSupplier[],
  snapshot: RouteSnapshot | null,
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
): string | null {
  if (activeFloods.length === 0) return null;

  // If the site itself is inside an active flood polygon, it is immediately cut off
  const sitePt = turf.point([site.lng, site.lat]);
  for (const flood of activeFloods) {
    if (turf.booleanPointInPolygon(sitePt, turf.polygon([flood.polygon]))) {
      return flood.name;
    }
  }

  for (const sup of suppliers) {
    const safe = selectSafeRouteOption(
      snapshot,
      sup.id,
      site.id,
      { lat: sup.lat, lng: sup.lng },
      { lat: site.lat, lng: site.lng },
      activeFloods,
      weatherReadings
    );
    if (safe) return null; // At least one supplier has a flood-free route to this site
  }

  // Every supplier -> site route crosses an active flood: identify which flood blocks them
  for (const flood of activeFloods) {
    for (const sup of suppliers) {
      const base = snapshot?.pairs[makePairKey(sup.id, site.id)]?.[0];
      if (base) {
        const h = evaluateRouteHazards(base.geometry, [flood], []);
        if (h.intersectsFlood) return flood.name;
      }
    }
  }
  return activeFloods[0]?.name ?? 'active flood';
}

// Scarcity rule:
// If total stock < total open need for an item, fill Hospital critical needs completely first,
// then split remaining stock among other sites in proportion to site priority weight.
function computeScarcityOrderCaps(
  orders: ReliefOrder[],
  openOrderIndices: number[],
  sites: ReliefSite[],
  suppliers: RegionalSupplier[],
  simTimeSec: number
): Map<number, number> {
  const caps = new Map<number, number>();

  for (const item of SUPPLY_ITEMS) {
    const matchingIndices = openOrderIndices.filter((idx) => orders[idx].item === item);
    if (matchingIndices.length === 0) continue;

    const totalAvail = suppliers.reduce((sum, s) => sum + s.stock[item], 0);
    const totalNeed = matchingIndices.reduce((sum, idx) => {
      const o = orders[idx];
      return sum + (o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }, 0);

    if (totalAvail >= totalNeed) {
      for (const idx of matchingIndices) {
        const o = orders[idx];
        caps.set(idx, o.quantity - o.fulfilledQuantity - o.reservedQuantity);
      }
      continue;
    }

    const hospitalIndices = matchingIndices.filter(
      (idx) => orders[idx].siteTier === 'Hospital'
    );
    const otherIndices = matchingIndices.filter((idx) => orders[idx].siteTier !== 'Hospital');

    const hospitalNeed = hospitalIndices.reduce((sum, idx) => {
      const o = orders[idx];
      return sum + (o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }, 0);

    for (const idx of hospitalIndices) {
      const o = orders[idx];
      caps.set(idx, o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }

    const remainderForOthers = Math.max(0, totalAvail - hospitalNeed);
    if (remainderForOthers === 0) {
      for (const idx of otherIndices) {
        caps.set(idx, 0);
      }
      continue;
    }

    const weights = otherIndices.map((idx) => {
      const o = orders[idx];
      const site = sites.find((s) => s.id === o.siteId);
      const waitMin = Math.max(0, (simTimeSec - o.createdAtSimSec) / 60);
      return site ? computeSiteValue(site.tier, site.vulnerable, o.item, waitMin) : 0.2;
    });
    const sumWeights = weights.reduce((a, b) => a + b, 0) || 1;

    otherIndices.forEach((idx, i) => {
      const o = orders[idx];
      const remNeed = o.quantity - o.fulfilledQuantity - o.reservedQuantity;
      const proportional = Math.floor(remainderForOthers * (weights[i] / sumWeights));
      caps.set(idx, Math.min(remNeed, Math.max(proportional, remainderForOthers >= 20 ? 20 : 1)));
    });
  }

  return caps;
}

interface CandidateTrip {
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

function evaluateTruckOrderOption(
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

  // If the destination site itself is inside an active flood polygon, no route can safely deliver
  const sitePt = turf.point([site.lng, site.lat]);
  for (const flood of activeFloods) {
    if (turf.booleanPointInPolygon(sitePt, turf.polygon([flood.polygon]))) {
      return null;
    }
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

export function addAdHocOrder(
  prevState: SimulationState,
  parsed: GeminiParsedOrder
): SimulationState {
  const sites = prevState.sites.map(cloneSite);
  const site = sites.find((s) => s.id === parsed.siteId) ?? sites[0];
  if (!site) return prevState;

  site.needs[parsed.item] += parsed.quantity;
  const orderId = `ord_${String(prevState.orders.length + 1).padStart(2, '0')}`;
  const createdAt = prevState.simTimeSec;

  const newOrder: ReliefOrder = {
    id: orderId,
    siteId: site.id,
    siteName: site.name,
    siteTier: site.tier,
    item: parsed.item,
    quantity: parsed.quantity,
    reservedQuantity: 0,
    fulfilledQuantity: 0,
    status: 'created',
    createdAtSimSec: createdAt,
    reservedAtSimSec: null,
    pickedUpAtSimSec: null,
    deliveredAtSimSec: null,
    assignedTruckId: null,
    assignedSupplierId: null,
  };

  const feedEntry: AgentFeedEntry = {
    id: `feed_intake_${prevState.feed.length + 1}_${Math.round(createdAt)}`,
    simTimeSec: createdAt,
    agent: 'triage',
    agentLabel: 'Supply & Triage',
    message: `Intake (${parsed.source}): ${site.name} (${site.tier}) requests ${parsed.quantity} ${parsed.item} (${parsed.peopleCount} people${parsed.urgent ? ', urgent' : ''}).`,
  };

  return {
    ...prevState,
    sites,
    orders: [...prevState.orders, newOrder],
    feed: [feedEntry, ...prevState.feed].slice(0, 100),
  };
}

export function clearActiveFloods(prevState: SimulationState): SimulationState {
  const orders: ReliefOrder[] = prevState.orders.map((o) => {
    if (o.status !== 'blocked') return { ...o };
    return {
      ...o,
      status: o.fulfilledQuantity > 0 ? 'partially_delivered' : 'created',
      blockedReason: undefined,
    };
  });

  return {
    ...prevState,
    activeFloods: [],
    orders,
    rejectedCooldowns: [],
  };
}

export function triggerGpsDropout(
  prevState: SimulationState,
  truckId?: string
): SimulationState {
  const trucks = prevState.trucks.map(cloneTruck);
  const target =
    (truckId ? trucks.find((t) => t.id === truckId) : undefined) ??
    trucks.find((t) => t.status === 'idle') ??
    trucks[0];
  if (!target) return prevState;

  target.gpsDropoutUntilSimSec = prevState.simTimeSec + GPS_DROPOUT_DURATION_SIM_SEC;

  const entry: AgentFeedEntry = {
    id: `feed_gps_${prevState.feed.length + 1}_${Math.round(prevState.simTimeSec)}`,
    simTimeSec: prevState.simTimeSec,
    agent: 'route',
    agentLabel: 'Route Safety',
    message: `GPS dropout injected on ${target.name} for 10 sim min (telemetry paused until ${formatSimTime(target.gpsDropoutUntilSimSec)}).`,
  };

  return {
    ...prevState,
    trucks,
    feed: [entry, ...prevState.feed].slice(0, 100),
  };
}

export function applyInjectedFlood(
  prevState: SimulationState,
  flood: ActiveFlood,
  snapshot: RouteSnapshot | null,
  onlineOverrides?: Map<string, { status: 'rerouted' | 'blocked'; option: RouteOption | null }>,
  geminiCache: GeminiCacheSnapshot | null = null
): SimulationState {
  const activeFloods = [...prevState.activeFloods, flood];
  const trucks = prevState.trucks.map(cloneTruck);
  const orders: ReliefOrder[] = prevState.orders.map((o) => {
    // Re-evaluate blocked orders whenever flood state changes
    if (o.status === 'blocked') {
      return {
        ...o,
        status: o.fulfilledQuantity > 0 ? 'partially_delivered' : 'created',
        blockedReason: undefined,
      };
    }
    return { ...o };
  });
  const commanderQueue = [...prevState.commanderQueue];
  const newFeed: AgentFeedEntry[] = [];
  let feedCounter = prevState.feed.length;
  let totalReplans = prevState.totalReplans;
  let floodDelayMinutes = prevState.floodDelayMinutes;

  const pushFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    feedCounter += 1;
    newFeed.push({
      id: `feed_flood_${feedCounter}_${Math.round(prevState.simTimeSec)}`,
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

  for (const truck of trucks) {
    if (
      (truck.status !== 'en_route_supplier' && truck.status !== 'en_route_site') ||
      !truck.activeLeg
    ) {
      continue;
    }

    const hazardCheck = evaluateRouteHazards(
      truck.activeLeg.geometry,
      [flood],
      prevState.weatherReadings
    );
    if (!hazardCheck.intersectsFlood) continue;

    const leg = truck.activeLeg;
    const origRemainingMin = Math.max(0.5, (leg.totalDurationSec - leg.elapsedSec) / 60);

    let rerouteOption: RouteOption | null = null;
    let rerouteGeom: LngLat[] = leg.geometry;
    let rerouteDurationSec = leg.totalDurationSec;
    let rerouteVariantIndex = leg.variantIndex;
    let isBlocked = false;
    let backtrackNote = '';

    const onlineRes = onlineOverrides?.get(truck.id);
    if (onlineRes) {
      if (onlineRes.status === 'rerouted' && onlineRes.option) {
        rerouteOption = onlineRes.option;
        rerouteGeom = onlineRes.option.geometry;
        rerouteDurationSec = onlineRes.option.durationSec;
        rerouteVariantIndex = 88;
      } else {
        isBlocked = true;
      }
    } else if (snapshot) {
      const offlineRes = resolveOfflineFloodReroute({
        truck,
        leg,
        activeFloods,
        snapshot,
      });
      if (offlineRes.status === 'rerouted' && offlineRes.option) {
        rerouteOption = offlineRes.option;
        rerouteGeom = offlineRes.geometry;
        rerouteDurationSec = offlineRes.totalDurationSec;
        rerouteVariantIndex = offlineRes.variantIndex;
        if (!offlineRes.sharesCurrentRoad && offlineRes.backtrackPenaltySec > 0) {
          backtrackNote = ` (backtrack +${Math.round(offlineRes.backtrackPenaltySec / 60)}m)`;
        }
      } else {
        isBlocked = true;
      }
    } else {
      isBlocked = true;
    }

    if (isBlocked || !rerouteOption) {
      pushFeed(
        'route',
        'Route Safety',
        `BLOCKED: ${truck.name} leg ${leg.routeKey} hits ${flood.name} with no safe cached detour. Escalating to Human Commander.`
      );
      const holdingFrom = truck.status;
      truck.status = 'holding';
      truck.resumeStatus = holdingFrom;

      const targetSiteId = truck.stops[0]?.siteId ?? leg.targetId;
      const targetSite = prevState.sites.find((s) => s.id === targetSiteId);
      const item = truck.stops[0]?.item ?? 'Water';
      const qty = truck.stops[0]?.quantity ?? 0;

      const blockedAlt: DecisionAlternative = {
        orderId: truck.stops[0]?.orderId ?? 'enroute',
        siteId: targetSiteId,
        siteName: targetSite?.name ?? leg.toLabel,
        siteTier: targetSite?.tier ?? 'Shelter',
        supplierId: truck.assignedSupplierId ?? 'enroute',
        supplierName: leg.fromLabel,
        item,
        quantity: qty,
        etaMinutes: Number(origRemainingMin.toFixed(1)),
        riskPenaltyMinutes: 0,
        siteValue: 0.5,
        cost: Number(origRemainingMin.toFixed(1)),
        reasonTag: `Blocked by ${flood.name}`,
      };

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
        remainingWallSec: 20,
        truckId: truck.id,
        truckName: truck.name,
        reason: `Route ${leg.routeKey} blocked by ${flood.name}`,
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
          `All cached routes for ${leg.routeKey} intersect ${flood.name}. Reject to hold safely without entering the flood zone.`,
      });
      continue;
    }

    const detourHazard = evaluateRouteHazards(
      rerouteGeom,
      activeFloods,
      prevState.weatherReadings
    );
    const deltaMin = Number((rerouteDurationSec / 60 - origRemainingMin).toFixed(1));
    const detourConfidence = computeConfidence({
      bestCost: rerouteDurationSec / 60 + detourHazard.riskPenaltyMinutes,
      secondBestCost: origRemainingMin + 25,
      hazardClearance: detourHazard.hazardClearance,
      dataFreshness: computeDataFreshness(
        prevState.simTimeSec,
        prevState.lastWeatherPollSimSec,
        truck.lastGpsReportSimSec
      ),
      stockCertainty: 1,
    });

    if (!detourHazard.crossesHighRiskZone && detourConfidence.total >= AUTONOMY_CONFIDENCE_THRESHOLD) {
      truck.activeLeg = {
        ...leg,
        variantIndex: rerouteVariantIndex,
        geometry: rerouteGeom,
        totalDurationSec: rerouteDurationSec,
        elapsedSec: 0,
        etaMinutes: Number((rerouteDurationSec / 60).toFixed(1)),
      };
      totalReplans += 1;
      floodDelayMinutes = Number(
        (floodDelayMinutes + Math.max(0, rerouteDurationSec / 60 - origRemainingMin)).toFixed(1)
      );

      pushFeed(
        'route',
        'Route Safety',
        `Rerouted ${truck.name} around ${flood.name}${backtrackNote}: ${deltaMin >= 0 ? '+' : ''}${deltaMin} min.`
      );
      pushFeed(
        'dispatcher',
        'Dispatcher',
        `${truck.name} detour clear of flood (confidence ${detourConfidence.total.toFixed(2)}) -> auto-approved.`
      );
    } else {
      const holdingFrom = truck.status;
      truck.status = 'holding';
      truck.resumeStatus = holdingFrom;

      const targetSiteId = truck.stops[0]?.siteId ?? leg.targetId;
      const targetSite = prevState.sites.find((s) => s.id === targetSiteId);
      const item = truck.stops[0]?.item ?? 'Water';
      const qty = truck.stops[0]?.quantity ?? 0;

      const origAlt: DecisionAlternative = {
        orderId: truck.stops[0]?.orderId ?? 'enroute',
        siteId: targetSiteId,
        siteName: targetSite?.name ?? leg.toLabel,
        siteTier: targetSite?.tier ?? 'Shelter',
        supplierId: truck.assignedSupplierId ?? 'enroute',
        supplierName: leg.fromLabel,
        item,
        quantity: qty,
        etaMinutes: Number(origRemainingMin.toFixed(1)),
        riskPenaltyMinutes: 0,
        siteValue: 0.5,
        cost: Number(origRemainingMin.toFixed(1)),
        reasonTag: 'Crosses flood',
      };
      const detourAlt: DecisionAlternative = {
        ...origAlt,
        etaMinutes: Number((rerouteDurationSec / 60).toFixed(1)),
        riskPenaltyMinutes: detourHazard.riskPenaltyMinutes,
        cost: Number((rerouteDurationSec / 60 + detourHazard.riskPenaltyMinutes).toFixed(1)),
        reasonTag: 'Safe detour',
      };

      pushFeed(
        'route',
        'Route Safety',
        `${truck.name} intersects ${flood.name}. Detour found (${deltaMin >= 0 ? '+' : ''}${deltaMin} min, confidence ${detourConfidence.total.toFixed(2)}) -> holding for Human Commander.`
      );

      commanderQueue.push({
        id: `cmd_reroute_${truck.id}_${Math.round(prevState.simTimeSec)}_${commanderQueue.length + 1}`,
        createdAtSimSec: prevState.simTimeSec,
        remainingWallSec: 20,
        truckId: truck.id,
        truckName: truck.name,
        reason: `${truck.name} detour around ${flood.name} needs confirmation`,
        mode: 'reroute',
        confidence: detourConfidence,
        primaryOption: origAlt,
        rerouteOption: detourAlt,
        rerouteGeometry: rerouteGeom,
        rerouteDurationSec,
        rerouteVariantIndex,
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
  }

  // Check if any open orders are now cut off from all suppliers by the active floods
  for (const ord of orders) {
    const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if (
      (ord.status === 'created' || ord.status === 'partially_delivered') &&
      unreserved > 0
    ) {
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

  return {
    ...prevState,
    activeFloods,
    trucks,
    orders,
    commanderQueue,
    rejectedCooldowns: [], // Flood changed -> reset cooldowns
    totalReplans,
    floodDelayMinutes,
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, 100),
  };
}

export function resolveCommanderRequest(
  prevState: SimulationState,
  requestId: string,
  action: CommanderResolution,
  isTimeout = false
): SimulationState {
  const reqIdx = prevState.commanderQueue.findIndex((c) => c.id === requestId);
  if (reqIdx < 0) return prevState;

  const req = prevState.commanderQueue[reqIdx];
  const commanderQueue = prevState.commanderQueue.filter((c) => c.id !== requestId);
  const trucks = prevState.trucks.map(cloneTruck);
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const orders = prevState.orders.map((o) => ({ ...o }));
  const rejectedCooldowns = [...prevState.rejectedCooldowns];
  const truck = trucks.find((t) => t.id === req.truckId);

  let totalDispatches = prevState.totalDispatches;
  let totalReplans = prevState.totalReplans;
  let floodDelayMinutes = prevState.floodDelayMinutes;
  const newDecisions = [...prevState.decisions];
  const newFeed = [...prevState.feed];

  const addFeed = (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => {
    newFeed.unshift({
      id: `feed_cmd_${newFeed.length + 1}_${Math.round(prevState.simTimeSec)}`,
      simTimeSec: prevState.simTimeSec,
      agent,
      agentLabel,
      message,
    });
  };

  if (isTimeout) {
    addFeed(
      'dispatcher',
      'Dispatcher',
      `Auto-applied after 20 s timeout (${action}) for ${req.truckName}.`
    );
  } else {
    addFeed(
      'dispatcher',
      'Dispatcher',
      `Human Commander selected ${action.toUpperCase()} for ${req.truckName}.`
    );
  }

  if (truck) {
    if (req.mode === 'dispatch') {
      if (action === 'reject') {
        // Put (truck, order) pair on cooldown until next flood or stock change; do NOT count as dispatch
        const sup = suppliers.find((s) => s.id === req.primaryOption.supplierId);
        for (const stop of truck.stops) {
          const cdKey = `${truck.id}:${stop.orderId}`;
          if (!rejectedCooldowns.includes(cdKey)) {
            rejectedCooldowns.push(cdKey);
          }
          if (sup) {
            const releaseQty = Math.min(stop.quantity, sup.reserved[stop.item]);
            sup.reserved[stop.item] -= releaseQty;
            sup.stock[stop.item] += releaseQty;
          }
          const ord = orders.find((o) => o.id === stop.orderId);
          if (ord) {
            ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
            if (ord.status !== 'blocked') {
              ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'created';
            }
            if (ord.reservedQuantity === 0) {
              ord.assignedTruckId = null;
              ord.assignedSupplierId = null;
            }
          }
        }
        truck.stops = [];
        truck.assignedSupplierId = null;
        truck.activeLeg = null;
        truck.status = 'idle';
        truck.resumeStatus = undefined;
      } else {
        const useReroute = action === 'reroute' && req.rerouteOption && req.rerouteGeometry;
        const chosen = useReroute ? req.rerouteOption! : req.primaryOption;
        const toSupGeom = req.toSupplierGeometry ?? req.primaryGeometry;
        const toSupDur = req.toSupplierDurationSec ?? req.primaryDurationSec;
        const sup = suppliers.find((s) => s.id === chosen.supplierId);

        truck.status = 'en_route_supplier';
        truck.resumeStatus = undefined;
        truck.assignedSupplierId = chosen.supplierId;
        truck.activeLeg = {
          kind: 'to_supplier',
          fromLabel: truck.currentLocationId === truck.id ? truck.name : 'Current site',
          toLabel: sup?.name ?? chosen.supplierName,
          targetId: chosen.supplierId,
          routeKey: makePairKey(truck.currentLocationId, chosen.supplierId),
          variantIndex: req.toSupplierVariantIndex ?? 0,
          geometry: toSupGeom,
          totalDurationSec: toSupDur,
          elapsedSec: 0,
          etaMinutes: Number((toSupDur / 60).toFixed(1)),
        };

        // Count dispatch only when the truck actually starts moving
        totalDispatches += 1;

        newDecisions.unshift({
          id: `dec_${newDecisions.length + 1}`,
          simTimeSec: prevState.simTimeSec,
          truckId: truck.id,
          truckName: truck.name,
          chosen,
          additionalStops: req.additionalStops.map((s) => ({
            siteName: s.siteName,
            item: s.item,
            quantity: s.quantity,
            etaMinutes: s.etaMinutes,
          })),
          alternatives: req.rerouteOption && !useReroute ? [req.rerouteOption] : [],
          confidence: req.confidence,
          autonomous: false,
          whyText: isTimeout
            ? `Auto-applied after 20 s timeout (${action}): ${truck.name} to ${chosen.siteName} (${chosen.quantity} ${chosen.item}, ETA ${chosen.etaMinutes.toFixed(1)} min).`
            : `Commander ${action}: ${truck.name} to ${chosen.siteName} (${chosen.quantity} ${chosen.item}, ETA ${chosen.etaMinutes.toFixed(1)} min).`,
        });
      }
    } else {
      // Reroute mode for an already-moving truck
      if (action === 'reroute' && req.rerouteOption && req.rerouteGeometry && truck.activeLeg) {
        const origRemMin = Math.max(
          0,
          (truck.activeLeg.totalDurationSec - truck.activeLeg.elapsedSec) / 60
        );
        const nextDurSec = req.rerouteDurationSec ?? truck.activeLeg.totalDurationSec;
        truck.activeLeg = {
          ...truck.activeLeg,
          geometry: req.rerouteGeometry,
          totalDurationSec: nextDurSec,
          variantIndex: req.rerouteVariantIndex ?? 99,
          elapsedSec: 0,
          etaMinutes: Number((nextDurSec / 60).toFixed(1)),
        };
        truck.status = truck.resumeStatus ?? 'en_route_site';
        truck.resumeStatus = undefined;
        totalReplans += 1;
        floodDelayMinutes = Number(
          (floodDelayMinutes + Math.max(0, nextDurSec / 60 - origRemMin)).toFixed(1)
        );
      } else if (action === 'approve') {
        // Never allow approving an intersecting flood path on reroute if it was blocked
        truck.status = truck.resumeStatus ?? 'en_route_site';
        truck.resumeStatus = undefined;
      } else {
        // Reject blocked leg -> put on cooldown, release reservation if not picked up, park truck idle
        const cdKey = `${truck.id}:${req.primaryOption.orderId}`;
        if (!rejectedCooldowns.includes(cdKey)) {
          rejectedCooldowns.push(cdKey);
        }
        if (truck.resumeStatus === 'en_route_supplier') {
          const sup = suppliers.find((s) => s.id === truck.assignedSupplierId);
          for (const stop of truck.stops) {
            if (sup) {
              const rel = Math.min(stop.quantity, sup.reserved[stop.item]);
              sup.reserved[stop.item] -= rel;
              sup.stock[stop.item] += rel;
            }
            const ord = orders.find((o) => o.id === stop.orderId);
            if (ord) {
              ord.reservedQuantity = Math.max(0, ord.reservedQuantity - stop.quantity);
              if (ord.status !== 'blocked') {
                ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'created';
              }
            }
          }
          truck.stops = [];
          truck.assignedSupplierId = null;
        }
        truck.activeLeg = null;
        truck.status = 'idle';
        truck.resumeStatus = undefined;
      }
    }
  }

  return {
    ...prevState,
    commanderQueue,
    rejectedCooldowns,
    trucks,
    suppliers,
    orders,
    decisions: newDecisions.slice(0, 40),
    feed: newFeed.slice(0, 100),
    totalDispatches,
    totalReplans,
    floodDelayMinutes,
  };
}

export function tickCommanderQueue(
  prevState: SimulationState,
  dtWallSec: number
): SimulationState {
  if (prevState.commanderQueue.length === 0) return prevState;
  const head = prevState.commanderQueue[0];
  const nextRemaining = Math.max(0, head.remainingWallSec - dtWallSec);

  if (nextRemaining <= 0) {
    return resolveCommanderRequest(prevState, head.id, head.safestAction, true);
  }

  const nextQueue = [
    { ...head, remainingWallSec: nextRemaining },
    ...prevState.commanderQueue.slice(1),
  ];
  return {
    ...prevState,
    commanderQueue: nextQueue,
  };
}

export function stepSimulation(
  prevState: SimulationState,
  dtSimSeconds: number,
  snapshot: RouteSnapshot | null,
  weatherSnapshot: WeatherSnapshot | null = null,
  liveWeatherReadings: WeatherHazardReading[] | null = null,
  geminiCache: GeminiCacheSnapshot | null = null,
  scenarioRequests: ScenarioRequest[] = SCENARIO_REQUESTS
): SimulationState {
  if (prevState.runState !== 'running') {
    return prevState;
  }

  const nextSimTime = prevState.simTimeSec + dtSimSeconds;
  const suppliers = prevState.suppliers.map(cloneSupplier);
  const sites = prevState.sites.map(cloneSite);
  const trucks = prevState.trucks.map(cloneTruck);
  const orders: ReliefOrder[] = prevState.orders.map((o) => ({ ...o }));
  const triggeredRequestIds = [...prevState.triggeredRequestIds];
  const commanderQueue = [...prevState.commanderQueue];
  let rejectedCooldowns = [...prevState.rejectedCooldowns];
  const newDecisions: DecisionCard[] = [];
  const newFeed: AgentFeedEntry[] = [];
  let feedCounter = prevState.feed.length;
  let decisionCounter = prevState.decisions.length;
  let autonomousDispatches = prevState.autonomousDispatches;
  let totalDispatches = prevState.totalDispatches;
  let lastWeatherPollSimSec = prevState.lastWeatherPollSimSec;
  let trucksCaughtInFlood = prevState.trucksCaughtInFlood;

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

  // Weather replay is polled every 10 sim minutes (600 sim s)
  const shouldPollWeather =
    prevState.weatherReadings.length === 0 ||
    nextSimTime - lastWeatherPollSimSec >= WEATHER_POLL_INTERVAL_SIM_SEC;

  const weatherReadings = shouldPollWeather
    ? liveWeatherReadings && liveWeatherReadings.length > 0
      ? liveWeatherReadings
      : getWeatherReadingsAtSimTime(weatherSnapshot, nextSimTime)
    : prevState.weatherReadings;

  if (shouldPollWeather && weatherReadings.length > 0) {
    lastWeatherPollSimSec = nextSimTime;
    const maxPt = weatherReadings.reduce((a, b) => (b.precipitationMm > a.precipitationMm ? b : a));
    pushFeed(
      'weather',
      'Weather & Hazard',
      `Rainfall poll (10m interval): peak ${maxPt.precipitationMm.toFixed(1)} mm/h at ${maxPt.pointName} (risk ${maxPt.risk.toFixed(2)}).`
    );
  }

  // Simulated GPS: each truck reports position every 30 sim s unless in GPS dropout
  for (const truck of trucks) {
    if (
      nextSimTime >= truck.gpsDropoutUntilSimSec &&
      nextSimTime - truck.lastGpsReportSimSec >= GPS_REPORT_INTERVAL_SIM_SEC
    ) {
      truck.lastGpsReportSimSec = nextSimTime;
    }
  }

  // 1. Trigger scheduled scenario requests
  for (const req of scenarioRequests) {
    if (req.triggerAtSimSec <= nextSimTime && !triggeredRequestIds.includes(req.id)) {
      triggeredRequestIds.push(req.id);
      const site = sites.find((s) => s.id === req.siteId);
      if (site) {
        site.needs[req.item] += req.quantity;
        const orderId = `ord_${String(orders.length + 1).padStart(2, '0')}`;

        // Immediately check if active floods already cut off this site from all suppliers
        const blockingName = findBlockingFloodNameForSite(
          site,
          suppliers,
          snapshot,
          prevState.activeFloods,
          weatherReadings
        );

        orders.push({
          id: orderId,
          siteId: site.id,
          siteName: site.name,
          siteTier: site.tier,
          item: req.item,
          quantity: req.quantity,
          reservedQuantity: 0,
          fulfilledQuantity: 0,
          status: blockingName ? 'blocked' : 'created',
          createdAtSimSec: nextSimTime,
          reservedAtSimSec: null,
          pickedUpAtSimSec: null,
          deliveredAtSimSec: null,
          assignedTruckId: null,
          assignedSupplierId: null,
          ...(blockingName ? { blockedReason: `cut off by ${blockingName}` } : {}),
        });

        pushFeed(
          'triage',
          'Supply & Triage',
          `New order ${orderId}: ${site.name} (${site.tier}) requests ${req.quantity} ${req.item}.`
        );
        if (blockingName) {
          pushFeed(
            'dispatcher',
            'Dispatcher',
            `Order ${orderId} (${site.name}) marked blocked: cut off by ${blockingName}.`
          );
        }
      }
    }
  }

  // 2. Advance moving / loading trucks
  const isInsideAnyFlood = (lat: number, lng: number): boolean => {
    if (prevState.activeFloods.length === 0) return false;
    const pt = turf.point([lng, lat]);
    return prevState.activeFloods.some((fl) =>
      turf.booleanPointInPolygon(pt, turf.polygon([fl.polygon]))
    );
  };

  for (const truck of trucks) {
    if (truck.status === 'holding') continue;

    if (truck.status === 'en_route_supplier' && truck.activeLeg) {
      const wasInside = isInsideAnyFlood(truck.lat, truck.lng);
      truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
      const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
      const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
      truck.lat = pos.lat;
      truck.lng = pos.lng;
      if (!wasInside && isInsideAnyFlood(truck.lat, truck.lng)) {
        trucksCaughtInFlood += 1;
      }

      if (progress >= 1) {
        const sup = suppliers.find((s) => s.id === truck.activeLeg!.targetId);
        if (sup) {
          truck.lat = sup.lat;
          truck.lng = sup.lng;
          truck.currentLocationId = sup.id;
        }
        truck.status = 'loading';
        truck.loadingRemainingSec = LOADING_DURATION_SIM_SEC;
        truck.activeLeg = null;
      }
    } else if (truck.status === 'loading') {
      truck.loadingRemainingSec -= dtSimSeconds;
      if (truck.loadingRemainingSec <= 0) {
        const sup = suppliers.find((s) => s.id === truck.assignedSupplierId);
        if (sup) {
          for (const stop of truck.stops) {
            const ord = orders.find((o) => o.id === stop.orderId);
            const loadQty = Math.min(stop.quantity, sup.reserved[stop.item]);
            sup.reserved[stop.item] = Math.max(0, sup.reserved[stop.item] - loadQty);
            truck.cargo[stop.item] += loadQty;
            if (ord && ord.status === 'reserved') {
              ord.status = ord.fulfilledQuantity > 0 ? 'partially_delivered' : 'picked_up';
              ord.pickedUpAtSimSec = nextSimTime;
            }
          }
        }

        const firstStop = truck.stops[0];
        if (firstStop && sup) {
          const site = sites.find((s) => s.id === firstStop.siteId);
          const leg = site
            ? selectSafeRouteOption(
                snapshot,
                sup.id,
                site.id,
                { lat: sup.lat, lng: sup.lng },
                { lat: site.lat, lng: site.lng },
                prevState.activeFloods,
                weatherReadings
              )
            : null;
          if (site && leg) {
            truck.status = 'en_route_site';
            truck.activeLeg = {
              kind: 'to_site',
              fromLabel: sup.name,
              toLabel: site.name,
              targetId: site.id,
              routeKey: makePairKey(sup.id, site.id),
              variantIndex: leg.variantIndex,
              geometry: leg.option.geometry,
              totalDurationSec: leg.option.durationSec,
              elapsedSec: 0,
              etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
            };
          } else {
            truck.status = 'idle';
          }
        } else {
          truck.status = 'idle';
        }
      }
    } else if (truck.status === 'en_route_site' && truck.activeLeg) {
      const wasInside = isInsideAnyFlood(truck.lat, truck.lng);
      truck.activeLeg.elapsedSec += dtSimSeconds * truck.speedMultiplier;
      const progress = truck.activeLeg.elapsedSec / truck.activeLeg.totalDurationSec;
      const pos = interpolateAlongGeometry(truck.activeLeg.geometry, progress);
      truck.lat = pos.lat;
      truck.lng = pos.lng;
      if (!wasInside && isInsideAnyFlood(truck.lat, truck.lng)) {
        trucksCaughtInFlood += 1;
      }

      if (progress >= 1) {
        const currentStop = truck.stops.shift();
        const deliveredSite = currentStop
          ? sites.find((s) => s.id === currentStop.siteId)
          : undefined;

        if (currentStop && deliveredSite) {
          truck.lat = deliveredSite.lat;
          truck.lng = deliveredSite.lng;
          truck.currentLocationId = deliveredSite.id;

          const deliveredQty = Math.min(currentStop.quantity, truck.cargo[currentStop.item]);
          truck.cargo[currentStop.item] = Math.max(0, truck.cargo[currentStop.item] - deliveredQty);
          deliveredSite.delivered[currentStop.item] += deliveredQty;
          deliveredSite.needs[currentStop.item] = Math.max(
            0,
            deliveredSite.needs[currentStop.item] - deliveredQty
          );
          truck.deliveriesCompleted += 1;

          const ord = orders.find((o) => o.id === currentStop.orderId);
          if (ord) {
            ord.fulfilledQuantity += deliveredQty;
            ord.reservedQuantity = Math.max(0, ord.reservedQuantity - currentStop.quantity);
            if (ord.fulfilledQuantity >= ord.quantity) {
              ord.status = 'delivered';
              ord.deliveredAtSimSec = nextSimTime;
            } else if (ord.status !== 'blocked') {
              ord.status = 'partially_delivered';
            }
          }

          pushFeed(
            'dispatcher',
            'Dispatcher',
            `${truck.name} delivered ${deliveredQty} ${currentStop.item} to ${deliveredSite.name}.`
          );
        }

        const nextStop = truck.stops[0];
        if (nextStop && deliveredSite) {
          const nextSite = sites.find((s) => s.id === nextStop.siteId);
          const leg = nextSite
            ? selectSafeRouteOption(
                snapshot,
                deliveredSite.id,
                nextSite.id,
                { lat: deliveredSite.lat, lng: deliveredSite.lng },
                { lat: nextSite.lat, lng: nextSite.lng },
                prevState.activeFloods,
                weatherReadings
              )
            : null;
          if (nextSite && leg) {
            truck.status = 'en_route_site';
            truck.activeLeg = {
              kind: 'to_site',
              fromLabel: deliveredSite.name,
              toLabel: nextSite.name,
              targetId: nextSite.id,
              routeKey: makePairKey(deliveredSite.id, nextSite.id),
              variantIndex: leg.variantIndex,
              geometry: leg.option.geometry,
              totalDurationSec: leg.option.durationSec,
              elapsedSec: 0,
              etaMinutes: Number((leg.option.durationSec / 60).toFixed(1)),
            };
          } else {
            truck.status = 'idle';
            truck.assignedSupplierId = null;
            truck.activeLeg = null;
          }
        } else {
          truck.status = 'idle';
          truck.assignedSupplierId = null;
          truck.activeLeg = null;
        }
      }
    }
  }

  // 3. Check for open orders cut off from ALL suppliers by active floods (and exclude blocked orders)
  if (prevState.activeFloods.length > 0) {
    for (const ord of orders) {
      const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
      if (
        (ord.status === 'created' || ord.status === 'partially_delivered') &&
        unreserved > 0
      ) {
        const site = sites.find((s) => s.id === ord.siteId);
        if (!site) continue;
        const blockingName = findBlockingFloodNameForSite(
          site,
          suppliers,
          snapshot,
          prevState.activeFloods,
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

  // 4. Decision Engine: Scarcity Caps + Round 1 Hungarian + Round 2+ Multi-stop + Commander Gate
  const idleTruckIndices: number[] = [];
  trucks.forEach((t, idx) => {
    if (t.status === 'idle' && totalCargo(t.cargo) === 0) {
      idleTruckIndices.push(idx);
    }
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

  if (idleTruckIndices.length > 0 && openOrderIndices.length > 0) {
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
          prevState.activeFloods,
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
    const assignedTrucks: Array<{
      truck: Truck;
      supplier: RegionalSupplier;
      primaryCandidate: CandidateTrip;
      allOptions: CandidateTrip[];
      remainingCap: number;
      lastSiteId: string;
      additionalStops: Array<{
        orderId: string;
        siteId: string;
        siteName: string;
        item: ReliefOrder['item'];
        quantity: number;
        etaMinutes: number;
      }>;
    }> = [];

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
      if (order.reservedAtSimSec === null) {
        order.reservedAtSimSec = nextSimTime;
      }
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

    // Round 2+: Multi-stop chaining from same supplier (skip extras < 20 units)
    for (const item of assignedTrucks) {
      let guard = 0;
      while (item.remainingCap >= 20 && guard < 2) {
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
          if (unreserved < 20) continue;

          const avail = item.supplier.stock[ord.item];
          if (avail < 20) continue;
          if (!hasCachedRoute(snapshot, item.lastSiteId, ord.siteId)) continue;

          const lastSite = sites.find((s) => s.id === item.lastSiteId);
          const nextSite = sites.find((s) => s.id === ord.siteId);
          if (!lastSite || !nextSite) continue;

          const leg = selectSafeRouteOption(
            snapshot,
            lastSite.id,
            nextSite.id,
            { lat: lastSite.lat, lng: lastSite.lng },
            { lat: nextSite.lat, lng: nextSite.lng },
            prevState.activeFloods,
            weatherReadings
          );
          if (!leg) continue;

          const etaMin = leg.option.durationSec / 60;
          const waitMin = Math.max(0, (nextSimTime - ord.createdAtSimSec) / 60);
          const sv = computeSiteValue(nextSite.tier, nextSite.vulnerable, ord.item, waitMin);
          const incrementalCost = computeTripCost(etaMin, leg.hazard.riskPenaltyMinutes, sv);

          if (incrementalCost < 0 && (!bestExtra || incrementalCost < bestExtra.cost)) {
            const qty = Math.min(unreserved, item.remainingCap, avail);
            if (qty >= 20) {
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
        if (bestExtra.order.reservedAtSimSec === null) {
          bestExtra.order.reservedAtSimSec = nextSimTime;
        }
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

      const secondBestCost =
        unclaimedAlternatives.length > 0 ? unclaimedAlternatives[0].cost : null;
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
          : prevState.activeFloods.length > 0 || weatherReadings.length > 0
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

        totalDispatches += 1;
        autonomousDispatches += 1;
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
      } else {
        // Hold ONLY this truck; do NOT increment totalDispatches until approved & moving
        item.truck.status = 'holding';
        item.truck.resumeStatus = 'en_route_supplier';

        const rerouteAlt =
          unclaimedAlternatives.find((a) => a.riskPenaltyMinutes < chosenAlt.riskPenaltyMinutes) ??
          null;
        const gpsAgeMin = Math.max(
          0,
          (nextSimTime - item.truck.lastGpsReportSimSec) / 60
        );
        const reason = gpsDropoutActive
          ? `GPS dropout on ${item.truck.name} (stale ${gpsAgeMin.toFixed(1)}m)`
          : item.primaryCandidate.crossesHighRiskZone
            ? 'Route crosses high-risk rainfall zone'
            : `Low confidence (${confidence.total.toFixed(2)} < 0.75)`;

        const advisoryText = gpsDropoutActive
          ? `${item.truck.name} GPS telemetry has been silent for ${gpsAgeMin.toFixed(1)} min (dataFreshness ${dataFreshness.toFixed(2)}). Confirm dispatch or Reject to hold.`
          : item.primaryCandidate.crossesHighRiskZone
            ? geminiCache?.advisories.high_risk ??
              `Route passes through heavy rainfall or near an active flood. Approve if urgent or Reject to hold truck.`
            : geminiCache?.advisories.low_confidence ??
              `Confidence ${confidence.total.toFixed(2)} due to close competing options or partial trip fill. Approve to release ${item.truck.name}.`;

        commanderQueue.push({
          id: `cmd_disp_${item.truck.id}_${Math.round(nextSimTime)}_${commanderQueue.length + 1}`,
          createdAtSimSec: nextSimTime,
          remainingWallSec: 20,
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
      }
    }
  }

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
    decisions: [...newDecisions.reverse(), ...prevState.decisions].slice(0, 40),
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, 100),
    lastUpdateSimSec: nextSimTime,
    autonomousDispatches,
    totalDispatches,
    trucksCaughtInFlood,
  };
}
