import type {
  ActiveFlood,
  AgentFeedEntry,
  GeminiParsedOrder,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  ScenarioRequest,
  SimulationState,
  WeatherHazardReading,
} from '../../types/domain';
import { findBlockingFloodNameForSite } from './routing';
import { cloneSite } from './state';

/** Adds an ad-hoc relief order from parsed text, voice, or field report input. */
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

/** Triggers any scheduled scenario requests whose trigger time has been reached. */
export function triggerScheduledRequests(params: {
  scenarioRequests: ScenarioRequest[];
  nextSimTime: number;
  triggeredRequestIds: string[];
  sites: ReliefSite[];
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  pushFeed: (agent: AgentFeedEntry['agent'], agentLabel: string, message: string) => void;
}): void {
  const {
    scenarioRequests,
    nextSimTime,
    triggeredRequestIds,
    sites,
    suppliers,
    orders,
    snapshot,
    activeFloods,
    weatherReadings,
    pushFeed,
  } = params;

  for (const req of scenarioRequests) {
    if (req.triggerAtSimSec <= nextSimTime && !triggeredRequestIds.includes(req.id)) {
      triggeredRequestIds.push(req.id);
      const site = sites.find((s) => s.id === req.siteId);
      if (site) {
        site.needs[req.item] += req.quantity;
        const orderId = `ord_${String(orders.length + 1).padStart(2, '0')}`;
        const blockingName = findBlockingFloodNameForSite(
          site,
          suppliers,
          snapshot,
          activeFloods,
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
}
