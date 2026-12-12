import {
  evaluateTruckOrderOption,
  type AssignedTruckPlan,
  type CandidateTrip,
} from '../engine/sim/candidateEval';
import { buildAssignedTruckPlans } from '../engine/sim/planning';
import { planSupplierTransfers, type CreatedTransferInfo } from '../engine/sim/transfers';
import { formatOrderLabel } from '../ui/labels';
import type { Agent, AgentMessage, AgentTickContext } from './types';

/** Evaluates a safe fallback supplier for a vetoed proposal when requested by the Dispatcher. */
export function requestFallbackSupplierPlan(
  ctx: AgentTickContext,
  vetoedPlan: AssignedTruckPlan
): CandidateTrip | null {
  const prevAlt = vetoedPlan.primaryCandidate.alt;
  const order = ctx.orders.find((o) => o.id === prevAlt.orderId);
  const site = ctx.sites.find((s) => s.id === order?.siteId);
  if (!order || !site) return null;

  const altSuppliers = ctx.suppliers.filter(
    (s) => s.id !== prevAlt.supplierId && s.stock[order.item] > 0
  );
  if (altSuppliers.length === 0) return null;

  const unreservedOrder = {
    ...order,
    reservedQuantity: Math.max(0, order.reservedQuantity - prevAlt.quantity),
  };
  const evalResult = evaluateTruckOrderOption(
    vetoedPlan.truck,
    unreservedOrder,
    site,
    altSuppliers,
    ctx.nextSimTime,
    ctx.snapshot,
    ctx.activeFloods,
    ctx.weatherReadings,
    prevAlt.quantity,
    ctx.rejectedCooldowns
  );
  if (!evalResult || evalResult.crossesHighRiskZone) return null;

  return {
    truckIndex: Math.max(
      0,
      ctx.trucks.findIndex((t) => t.id === vetoedPlan.truck.id)
    ),
    orderIndex: vetoedPlan.primaryCandidate.orderIndex,
    ...evalResult,
  };
}

/** Supply & Triage Agent: scores relief urgency, runs Hungarian assignment + multi-stop, and emits SupplyProposal messages. */
export const supplyTriageAgent: Agent = {
  role: 'triage',
  label: 'Supply & Triage',

  observe(ctx: AgentTickContext): void {
    const { assignedPlans, claimedOrderIndices } = buildAssignedTruckPlans({
      trucks: ctx.trucks,
      suppliers: ctx.suppliers,
      sites: ctx.sites,
      orders: ctx.orders,
      nextSimTime: ctx.nextSimTime,
      snapshot: ctx.snapshot,
      activeFloods: ctx.activeFloods,
      weatherReadings: ctx.weatherReadings,
      rejectedCooldowns: ctx.rejectedCooldowns,
    });
    ctx.assignedPlans = assignedPlans;
    ctx.claimedOrderIndices = claimedOrderIndices;
    const assignedTruckIds = new Set(assignedPlans.map((p) => p.truck.id));
    (ctx as { _createdTransfers?: CreatedTransferInfo[] })._createdTransfers =
      planSupplierTransfers({
        trucks: ctx.trucks,
        suppliers: ctx.suppliers,
        orders: ctx.orders,
        assignedTruckIds,
        nextSimTime: ctx.nextSimTime,
        snapshot: ctx.snapshot,
        activeFloods: ctx.activeFloods,
        weatherReadings: ctx.weatherReadings,
      });
  },

  act(ctx: AgentTickContext): AgentMessage[] {
    const proposals: AgentMessage[] = ctx.assignedPlans.map((plan, idx) => {
      const chosenAlt = plan.primaryCandidate.alt;
      const threadKey = `${plan.truck.id}_${chosenAlt.orderId}_${Math.round(ctx.nextSimTime)}`;
      return {
        id: `prop_${idx + 1}_${Math.round(ctx.nextSimTime)}`,
        kind: 'SupplyProposal',
        from: 'triage',
        fromLabel: 'Supply & Triage',
        simTimeSec: ctx.nextSimTime,
        truckId: plan.truck.id,
        truckName: plan.truck.name,
        orderId: chosenAlt.orderId,
        siteName: chosenAlt.siteName,
        siteTier: chosenAlt.siteTier,
        supplierId: chosenAlt.supplierId,
        supplierName: chosenAlt.supplierName,
        item: chosenAlt.item,
        quantity: chosenAlt.quantity,
        siteValue: chosenAlt.siteValue,
        threadKey,
        summary: `${plan.truck.name} -> ${chosenAlt.siteName} (${chosenAlt.siteTier}, ${chosenAlt.quantity} ${chosenAlt.item} reserved at ${chosenAlt.supplierName}, siteValue ${chosenAlt.siteValue.toFixed(2)}).`,
      };
    });
    const transfers =
      (ctx as { _createdTransfers?: CreatedTransferInfo[] })._createdTransfers ?? [];
    for (const trf of transfers) {
      proposals.push({
        id: `trf_msg_${trf.orderId}_${Math.round(ctx.nextSimTime)}`,
        kind: 'OperationalNotice',
        from: 'triage',
        fromLabel: 'Supply & Triage',
        simTimeSec: ctx.nextSimTime,
        summary: `${formatOrderLabel(trf.orderId)}: ${trf.truckName} moving ${trf.quantity} ${trf.item} from ${trf.fromName} (surplus) to ${trf.toName} (shortage).`,
      });
    }
    return proposals;
  },
};
