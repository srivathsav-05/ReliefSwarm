import { buildAssignedTruckPlans } from '../engine/sim/planning';
import { planSupplierTransfers, type CreatedTransferInfo } from '../engine/sim/transfers';
import type { Agent, AgentMessage, AgentTickContext } from './types';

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
        summary: `Transfer ${trf.orderId}: ${trf.truckName} moving ${trf.quantity} ${trf.item} from ${trf.fromName} (surplus) to ${trf.toName} (shortage).`,
      });
    }
    return proposals;
  },
};
