import { markBlockedOrders } from '../engine/sim/planning';
import type { Agent, AgentMessage, AgentTickContext, SupplyProposalMessage } from './types';

/** Route Safety Agent: checks flood/rain hazards on proposed legs and issues approve or veto assessments. */
export const routeSafetyAgent: Agent = {
  role: 'route',
  label: 'Route Safety',

  observe(): void {
    // Route Safety evaluates proposals received via the message bus in act().
  },

  act(ctx: AgentTickContext, inbox: readonly AgentMessage[]): AgentMessage[] {
    const out: AgentMessage[] = [];

    markBlockedOrders({
      orders: ctx.orders,
      sites: ctx.sites,
      suppliers: ctx.suppliers,
      snapshot: ctx.snapshot,
      activeFloods: ctx.activeFloods,
      weatherReadings: ctx.weatherReadings,
      emitAgentEvent: (agent, agentLabel, message) => {
        out.push({
          id: `blk_${out.length + 1}_${Math.round(ctx.nextSimTime)}`,
          kind: 'OperationalNotice',
          from: agent,
          fromLabel: agentLabel,
          simTimeSec: ctx.nextSimTime,
          summary: message,
        });
      },
    });

    const proposals = inbox.filter((m): m is SupplyProposalMessage => m.kind === 'SupplyProposal');
    for (const prop of proposals) {
      const plan = ctx.assignedPlans.find(
        (p) => p.truck.id === prop.truckId && p.primaryCandidate.alt.orderId === prop.orderId
      );
      if (!plan) continue;
      const chosenAlt = plan.primaryCandidate.alt;
      if (plan.primaryCandidate.crossesHighRiskZone) {
        out.push({
          id: `rt_veto_${prop.truckId}_${Math.round(ctx.nextSimTime)}`,
          kind: 'RouteAssessment',
          from: 'route',
          fromLabel: 'Route Safety',
          simTimeSec: ctx.nextSimTime,
          truckId: prop.truckId,
          orderId: prop.orderId,
          verdict: 'veto',
          reason: `Route passes through high-risk rainfall or flood proximity zone (+${chosenAlt.riskPenaltyMinutes} min)`,
          threadKey: prop.threadKey,
          summary: `VETO: ${prop.truckName} route passes through high-risk rainfall zone (risk penalty +${chosenAlt.riskPenaltyMinutes} min).`,
        });
      } else {
        const clearMsg =
          ctx.activeFloods.length > 0 || ctx.weatherReadings.length > 0
            ? `Checked active floods and rainfall: ${prop.truckName} path clear, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`
            : `No active hazards. Cached road route, ETA ${chosenAlt.etaMinutes.toFixed(1)} min.`;
        out.push({
          id: `rt_ok_${prop.truckId}_${Math.round(ctx.nextSimTime)}`,
          kind: 'RouteAssessment',
          from: 'route',
          fromLabel: 'Route Safety',
          simTimeSec: ctx.nextSimTime,
          truckId: prop.truckId,
          orderId: prop.orderId,
          verdict: 'approve',
          reason: 'Path clear',
          threadKey: prop.threadKey,
          summary: clearMsg,
        });
      }
    }

    return out;
  },
};
