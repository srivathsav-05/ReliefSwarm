import {
  AUTONOMY_CONFIDENCE_THRESHOLD,
  COMMANDER_TIMEOUT_WALL_SEC,
  FEED_MAX_ENTRIES,
} from '../../config/weights';
import type {
  ActiveFlood,
  AgentFeedEntry,
  DecisionAlternative,
  GeminiCacheSnapshot,
  LngLat,
  ReliefOrder,
  RouteOption,
  RouteSnapshot,
  SimulationState,
} from '../../types/domain';
import { computeConfidence, computeDataFreshness } from '../cost';
import { resolveOfflineFloodReroute } from '../floodReroute';
import { evaluateRouteHazards } from '../weather';
import { findBlockingFloodNameForSite } from './routing';
import { cloneTruck } from './state';

/** Clears all active floods, unblocks cut-off orders, and resets rejected cooldowns. */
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
  const orders: ReliefOrder[] = prevState.orders.map((o) => {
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
        remainingWallSec: COMMANDER_TIMEOUT_WALL_SEC,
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

    const detourHazard = evaluateRouteHazards(rerouteGeom, activeFloods, prevState.weatherReadings);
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

    if (
      !detourHazard.crossesHighRiskZone &&
      detourConfidence.total >= AUTONOMY_CONFIDENCE_THRESHOLD
    ) {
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
        riskPenaltyMinutes: 30,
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
        remainingWallSec: COMMANDER_TIMEOUT_WALL_SEC,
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

  for (const ord of orders) {
    const unreserved = ord.quantity - ord.fulfilledQuantity - ord.reservedQuantity;
    if ((ord.status === 'created' || ord.status === 'partially_delivered') && unreserved > 0) {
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
    rejectedCooldowns: [],
    totalReplans,
    floodDelayMinutes,
    feed: [...newFeed.reverse(), ...prevState.feed].slice(0, FEED_MAX_ENTRIES),
  };
}
